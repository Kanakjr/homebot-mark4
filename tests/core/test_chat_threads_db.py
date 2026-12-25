"""Chat history storage against the real Postgres (skipped when the driver or DB is unavailable).

Run under pytest, or directly in the project venv:
    .venv/bin/python tests/core/test_chat_threads_db.py

Isolation: only ids that cannot be real (year-2033 timestamps / a ``zz-test`` prefix) are used,
the assistant id ``900001`` is never touched, and everything created is removed afterwards.
"""

from __future__ import annotations

import asyncio
import os
import sys

try:
    import pytest
except ImportError:  # direct run in the venv without pytest
    pytest = None

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

if pytest is not None:
    pytest.importorskip("psycopg")

from core import chat_threads as ct  # noqa: E402
from core.db import close_db_pool, get_db_pool, save_chat_turn  # noqa: E402

A, B = "1999999999001", "1999999999002"      # dashboard-style
OTHER = "zz-test-sync-other"                  # a non-dashboard session
EMPTY = "1999999999003"                       # a session with no messages
ALL = (A, B, OTHER, EMPTY)


async def _cleanup():
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM chat_sessions WHERE id = ANY(%s);", (list(ALL),))


def _scenario(fn):
    """Run an async scenario on a fresh loop with guaranteed cleanup."""
    def wrapper():
        async def go():
            try:
                await _cleanup()
                await fn()
            finally:
                await _cleanup()
                await close_db_pool()
        try:
            asyncio.run(go())
        except OSError as e:  # database not reachable
            if pytest is not None:
                pytest.skip(f"database unavailable: {e}")
            raise
    wrapper.__name__ = fn.__name__
    return wrapper


@_scenario
async def test_first_user_message_titles_the_session_and_later_turns_do_not_rename():
    await save_chat_turn(A, "assistant", "hello from the bot")      # assistant first: no title yet
    await save_chat_turn(A, "user", "  turn on   the table lamp please ")
    await save_chat_turn(A, "user", "a second question that must not rename it")
    threads = {t["id"]: t for t in await ct.list_threads("dashboard")}
    assert threads[A]["title"] == "turn on the table lamp please"


@_scenario
async def test_list_threads_counts_previews_filters_and_orders():
    await save_chat_turn(A, "user", "first")
    await save_chat_turn(A, "assistant", "reply to first")
    await save_chat_turn(B, "user", "newer chat question")
    await save_chat_turn(OTHER, "user", "from telegram")
    pool = await get_db_pool()
    async with pool.connection() as conn:                            # an empty shell session
        async with conn.cursor() as cur:
            await cur.execute("INSERT INTO chat_sessions (id) VALUES (%s) ON CONFLICT DO NOTHING;", (EMPTY,))

    dash = await ct.list_threads("dashboard")
    ids = [t["id"] for t in dash]
    assert OTHER not in ids and EMPTY not in ids, "non-dashboard and empty sessions are hidden from the dashboard list"
    assert ids.index(B) < ids.index(A), "most recently active first"
    ta = next(t for t in dash if t["id"] == A)
    assert ta["message_count"] == 2 and ta["last_message"] == "reply to first" and ta["kind"] == "dashboard"
    assert ta["updated_at"] and ta["created_at"]

    everything = {t["id"] for t in await ct.list_threads("all")}
    assert {A, B, OTHER} <= everything


@_scenario
async def test_history_is_oldest_first_limited_to_the_most_recent_and_conversation_only():
    for i in range(6):
        await save_chat_turn(A, "user" if i % 2 == 0 else "assistant", f"m{i}")
    pool = await get_db_pool()
    async with pool.connection() as conn:                            # plumbing rows must not be returned
        async with conn.cursor() as cur:
            await cur.execute("INSERT INTO chat_messages (session_id, role, content) VALUES (%s, 'tool', 'x');", (A,))
    full = await ct.read_history(A, 100)
    assert [m["content"] for m in full] == [f"m{i}" for i in range(6)]
    assert all(m["role"] in ("user", "assistant") for m in full)
    last3 = await ct.read_history(A, 4)                              # 4 newest rows incl. the tool row -> 3 conversation rows
    assert [m["content"] for m in last3] == ["m3", "m4", "m5"]
    assert full[0]["created_at"] is not None


@_scenario
async def test_clear_keeps_the_conversation_delete_removes_it():
    await save_chat_turn(A, "user", "keep my title")
    await save_chat_turn(A, "assistant", "ok")
    assert await ct.clear_session(A) == 2
    assert await ct.read_history(A) == []
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT title FROM chat_sessions WHERE id = %s;", (A,))
            row = await cur.fetchone()
    assert row and row["title"] == "keep my title", "clearing messages keeps the session and its title"

    await save_chat_turn(A, "user", "again")
    assert await ct.delete_session(A) is True
    assert await ct.read_history(A) == []
    assert await ct.delete_session(A) is False, "deleting a missing session reports False"


@_scenario
async def test_import_is_idempotent_keeps_timestamps_and_refuses_protected_ids():
    t0 = 1_700_000_000_000  # Nov 2023, ms
    payload = [
        ct.ImportSession(id=A, messages=[
            ct.ImportMessage(role="user", content="old local question", timestamp=t0),
            ct.ImportMessage(role="assistant", content="old local answer", timestamp=t0 + 5000),
            ct.ImportMessage(role="assistant", content="   ", timestamp=t0 + 6000),   # blank: dropped
        ]),
        ct.ImportSession(id=OTHER, messages=[ct.ImportMessage(role="user", content="must not import")]),  # protected id
        ct.ImportSession(id=B, messages=[]),                                                        # nothing to import
    ]
    assert await ct.import_sessions(payload) == {"imported": 1, "skipped": 0, "rejected": 2}

    hist = await ct.read_history(A)
    assert [m["content"] for m in hist] == ["old local question", "old local answer"]
    assert hist[0]["created_at"].startswith("2023-11-14"), hist[0]["created_at"]   # original time, not "now"
    threads = {x["id"]: x for x in await ct.list_threads("dashboard")}
    assert threads[A]["title"] == "old local question" and threads[A]["message_count"] == 2
    assert OTHER not in threads and B not in threads

    # a second upload (another device, or a retry) must not duplicate or overwrite
    again = [ct.ImportSession(id=A, messages=[ct.ImportMessage(role="user", content="DIFFERENT", timestamp=t0)])]
    assert await ct.import_sessions(again) == {"imported": 0, "skipped": 1, "rejected": 0}
    assert [m["content"] for m in await ct.read_history(A)] == ["old local question", "old local answer"]


@_scenario
async def test_import_ignores_implausible_timestamps():
    await ct.import_sessions([ct.ImportSession(id=A, messages=[ct.ImportMessage(role="user", content="x", timestamp=5)])])
    hist = await ct.read_history(A)
    assert hist and hist[0]["created_at"] is not None and hist[0]["created_at"][:4] >= "2026"


if __name__ == "__main__":
    failed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print(f"PASS  {name}")
            except Exception as e:  # noqa: BLE001
                failed += 1
                print(f"FAIL  {name}: {type(e).__name__}: {e}")
    sys.exit(1 if failed else 0)
