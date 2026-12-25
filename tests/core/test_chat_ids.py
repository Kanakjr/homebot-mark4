"""Pure chat id/title rules and the chat history routes (storage stubbed)."""

from __future__ import annotations

import sys
import types

import pytest

from core.chat_ids import is_web_mutable, make_chat_title, session_kind

# core.chat_threads imports the database layer at module scope; stub it so these tests
# run anywhere (the real storage is covered by test_chat_threads_db.py).
_fake_db = types.ModuleType("core.db")
_fake_db.get_db_pool = lambda: (_ for _ in ()).throw(AssertionError("storage must be stubbed in route tests"))
try:
    import core.db  # noqa: E402,F401  (the real one, when its libraries are here: a stub would leak into other tests)
except ImportError:
    sys.modules["core.db"] = _fake_db

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from core import chat_threads  # noqa: E402


@pytest.mark.parametrize("sid,kind", [
    ("1794569000000", "dashboard"),
    ("1794569000123", "dashboard"),
    ("900001", "assistant"),
    ("telegram-123456789", "other"),
    ("default", "other"),
    ("voice", "other"),
    ("skill_goodnight", "other"),
    ("oldbot_console", "other"),
    ("12345", "other"),                 # too short to be a browser timestamp
    ("1794569000000x", "other"),
    ("179456900000000000000", "other"),  # too long
    ("", "other"),
])
def test_session_kind(sid, kind):
    assert session_kind(sid) == kind


@pytest.mark.parametrize("sid,ok", [("1794569000000", True), ("900001", True), ("telegram-1", False), ("default", False), ("skill_x", False)])
def test_only_dashboard_and_assistant_are_web_mutable(sid, ok):
    assert is_web_mutable(sid) is ok


def test_make_chat_title():
    assert make_chat_title("  turn   on\nthe lamp  ") == "turn on the lamp"
    long = make_chat_title("word " * 40)
    assert len(long) <= 60 and long.endswith("…")
    assert make_chat_title("") == ""


@pytest.fixture
def client(monkeypatch):
    app = FastAPI()
    app.include_router(chat_threads.router)
    calls = {}

    async def fake_list(kind="dashboard", limit=100):
        calls["list"] = (kind, limit)
        return [{"id": "1794569000000", "title": "hi", "message_count": 2}]

    async def fake_history(sid, limit=100):
        calls["history"] = (sid, limit)
        return [{"id": 1, "role": "user", "content": "hi", "created_at": None}]

    async def fake_clear(sid):
        calls["clear"] = sid
        return 3

    async def fake_delete(sid):
        calls["delete"] = sid
        return True

    monkeypatch.setattr(chat_threads, "list_threads", fake_list)
    monkeypatch.setattr(chat_threads, "read_history", fake_history)
    monkeypatch.setattr(chat_threads, "clear_session", fake_clear)
    monkeypatch.setattr(chat_threads, "delete_session", fake_delete)
    c = TestClient(app)
    c.calls = calls
    return c


def test_threads_defaults_and_kind_filter(client):
    assert client.get("/api/chat/threads").status_code == 200
    assert client.calls["list"] == ("dashboard", 100)
    client.get("/api/chat/threads?kind=all&limit=7")
    assert client.calls["list"] == ("all", 7)
    assert client.get("/api/chat/threads?kind=bogus").status_code == 422
    assert client.get("/api/chat/threads?limit=0").status_code == 422


def test_threads_route_is_not_shadowed_by_the_history_route(client):
    assert "threads" in client.get("/api/chat/threads").json()


def test_history_returns_messages_and_validates_limit(client):
    r = client.get("/api/chat/1794569000000/history?limit=50")
    assert r.status_code == 200 and r.json()["messages"][0]["content"] == "hi"
    assert client.calls["history"] == ("1794569000000", 50)
    assert client.get("/api/chat/x/history?limit=100000").status_code == 422
    # reading is allowed for any session (existing behaviour), e.g. a Telegram chat
    assert client.get("/api/chat/telegram-1/history").status_code == 200


@pytest.mark.parametrize("sid", ["telegram-123456789", "default", "voice", "skill_goodnight", "oldbot_console"])
def test_cannot_clear_or_delete_protected_sessions(client, sid):
    assert client.delete(f"/api/chat/{sid}/history").status_code == 403
    assert client.delete(f"/api/chat/{sid}").status_code == 403
    assert "clear" not in client.calls and "delete" not in client.calls


def test_can_clear_and_delete_dashboard_and_assistant_sessions(client):
    assert client.delete("/api/chat/1794569000000/history").json() == {"session_id": "1794569000000", "removed": 3}
    assert client.delete("/api/chat/900001").json() == {"session_id": "900001", "deleted": True}
    assert client.calls["clear"] == "1794569000000" and client.calls["delete"] == "900001"


def test_import_route_validates_payload(client, monkeypatch):
    seen = {}

    async def fake_import(sessions):
        seen["n"] = len(sessions)
        return {"imported": len(sessions), "skipped": 0, "rejected": 0}

    monkeypatch.setattr(chat_threads, "import_sessions", fake_import)
    ok = {"sessions": [{"id": "1794569000000", "messages": [{"role": "user", "content": "hi", "timestamp": 1794569000000}]}]}
    assert client.post("/api/chat/import", json=ok).json() == {"imported": 1, "skipped": 0, "rejected": 0}
    bad_role = {"sessions": [{"id": "1", "messages": [{"role": "system", "content": "x"}]}]}
    assert client.post("/api/chat/import", json=bad_role).status_code == 422
    too_long = {"sessions": [{"id": "1", "messages": [{"role": "user", "content": "x" * 20001}]}]}
    assert client.post("/api/chat/import", json=too_long).status_code == 422
    too_many = {"sessions": [{"id": str(i), "messages": []} for i in range(201)]}
    assert client.post("/api/chat/import", json=too_many).status_code == 422
    assert client.post("/api/chat/import", json={}).status_code == 422
