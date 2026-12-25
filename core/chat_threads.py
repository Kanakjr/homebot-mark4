"""Chat history API: lets the dashboard read, list, clear and delete conversations.

The agent already persists every chat turn in ``chat_messages`` (one row per
message, grouped by ``session_id``). These routes expose that so a conversation
started on one device shows up on every other.

Session ids come from several places, and only some may be mutated from the web:

  * dashboard chats   - numeric ids from ``Date.now()`` (13 digits)   -> read/clear/delete
  * global assistant  - the reserved id ``900001``                   -> read/clear/delete
  * everything else   - ``telegram-*``, ``voice``, ``skill_*``, ...   -> read-only here
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from core import busy_backup
from core.chat_ids import ASSISTANT_SESSION_ID, SessionKind, is_web_mutable, make_chat_title, session_kind
from core.db import get_db_pool

logger = logging.getLogger("homebot.chat_threads")

router = APIRouter(tags=["chat"])

MAX_HISTORY = 500


def _iso(dt: Any) -> Optional[str]:
    return dt.isoformat() if dt is not None else None


# --- storage ----------------------------------------------------------------


async def list_threads(kind: str = "dashboard", limit: int = 100) -> List[Dict[str, Any]]:
    """Conversations, newest activity first, with message count and a preview of the last message."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT s.id, s.title, s.created_at, s.updated_at,
                       COALESCE(m.cnt, 0) AS message_count,
                       COALESCE(m.last_content, '') AS last_message
                FROM chat_sessions s
                LEFT JOIN LATERAL (
                    SELECT COUNT(*) OVER () AS cnt, content AS last_content
                    FROM chat_messages WHERE session_id = s.id
                    ORDER BY created_at DESC, id DESC LIMIT 1
                ) m ON TRUE
                ORDER BY s.updated_at DESC
                LIMIT 1000;
                """
            )
            rows = await cur.fetchall()

    out: List[Dict[str, Any]] = []
    for r in rows:
        k = session_kind(r["id"])
        if kind != "all" and k != kind:
            continue
        if k != "other" and not r["message_count"]:
            continue  # an empty shell: nothing worth listing
        preview = " ".join((r["last_message"] or "").split())
        out.append(
            {
                "id": r["id"],
                "kind": k,
                "title": r["title"] or "New chat",
                "message_count": int(r["message_count"]),
                "last_message": preview[:80],
                "created_at": _iso(r["created_at"]),
                "updated_at": _iso(r["updated_at"]),
            }
        )
        if len(out) >= limit:
            break
    return out


async def read_history(session_id: str, limit: int = 100) -> List[Dict[str, Any]]:
    """The most recent ``limit`` messages of a session, oldest first."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id, role, content, created_at FROM (
                    SELECT id, role, content, created_at
                    FROM chat_messages WHERE session_id = %s
                    ORDER BY created_at DESC, id DESC LIMIT %s
                ) recent
                ORDER BY created_at ASC, id ASC;
                """,
                (session_id, limit),
            )
            rows = await cur.fetchall()
    return [
        {"id": int(r["id"]), "role": r["role"], "content": r["content"], "created_at": _iso(r["created_at"])}
        for r in rows
        if r["role"] in ("user", "assistant")  # tool/system rows are plumbing, not conversation
    ]


async def clear_session(session_id: str) -> int:
    """Delete a session's messages but keep the conversation. Returns messages removed."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM chat_messages WHERE session_id = %s;", (session_id,))
            removed = cur.rowcount
            await cur.execute("UPDATE chat_sessions SET updated_at = NOW() WHERE id = %s;", (session_id,))
    return removed


async def delete_session(session_id: str) -> bool:
    """Delete a session and (by cascade) its messages. True if it existed."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM chat_sessions WHERE id = %s;", (session_id,))
            return cur.rowcount > 0


MAX_IMPORT_SESSIONS = 200
MAX_IMPORT_MESSAGES = 500
MAX_IMPORT_CHARS = 20_000


class ImportMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=MAX_IMPORT_CHARS)
    timestamp: Optional[int] = None  # milliseconds since epoch, as the browser stored it


class ImportSession(BaseModel):
    id: str
    messages: List[ImportMessage] = Field(max_length=MAX_IMPORT_MESSAGES)


class ImportRequest(BaseModel):
    sessions: List[ImportSession] = Field(max_length=MAX_IMPORT_SESSIONS)


def _ts(ms: Optional[int], fallback: datetime) -> datetime:
    if not ms or ms < 1_000_000_000_000 or ms > 4_000_000_000_000:  # not a plausible ms timestamp
        return fallback
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc)


async def import_sessions(sessions: List[ImportSession]) -> Dict[str, int]:
    """Upload conversations a browser kept locally. Idempotent: a session already on the server is left alone.

    Only dashboard/assistant-style ids are accepted, so this can never overwrite a Telegram or skill history.
    """
    imported = skipped = rejected = 0
    now = datetime.now(timezone.utc)
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            for s in sessions:
                msgs = [m for m in s.messages if m.content.strip()]
                if not is_web_mutable(s.id) or not msgs:
                    rejected += 1
                    continue
                await cur.execute("SELECT 1 FROM chat_sessions WHERE id = %s;", (s.id,))
                if await cur.fetchone():
                    skipped += 1
                    continue
                stamps = [_ts(m.timestamp, now) for m in msgs]
                first_user = next((m.content for m in msgs if m.role == "user"), "")
                await cur.execute(
                    "INSERT INTO chat_sessions (id, title, created_at, updated_at) VALUES (%s, %s, %s, %s);",
                    (s.id, make_chat_title(first_user) or None, min(stamps), max(stamps)),
                )
                for m, ts in zip(msgs, stamps):
                    await cur.execute(
                        "INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (%s, %s, %s, %s);",
                        (s.id, m.role, m.content, ts),
                    )
                imported += 1
    return {"imported": imported, "skipped": skipped, "rejected": rejected}


# --- routes -----------------------------------------------------------------


@router.get("/api/chat/threads")
async def api_list_threads(kind: Literal["dashboard", "assistant", "all"] = "dashboard", limit: int = Query(100, ge=1, le=500)):
    return {"threads": await list_threads(kind, limit)}


@router.get("/api/chat/{chat_id}/history")
async def api_history(chat_id: str, limit: int = Query(100, ge=1, le=MAX_HISTORY)):
    return {"session_id": chat_id, "messages": await read_history(chat_id, limit)}


@router.delete("/api/chat/{chat_id}/history")
async def api_clear_history(chat_id: str):
    if not is_web_mutable(chat_id):
        raise HTTPException(status_code=403, detail="This conversation can't be changed from the dashboard")
    busy_backup.forget(chat_id)
    return {"session_id": chat_id, "removed": await clear_session(chat_id)}


@router.delete("/api/chat/{chat_id}")
async def api_delete_thread(chat_id: str):
    if not is_web_mutable(chat_id):
        raise HTTPException(status_code=403, detail="This conversation can't be deleted from the dashboard")
    busy_backup.forget(chat_id)
    existed = await delete_session(chat_id)
    return {"session_id": chat_id, "deleted": existed}


@router.post("/api/chat/import")
async def api_import(req: ImportRequest):
    """One-time upload of a browser's locally stored conversations (idempotent)."""
    return await import_sessions(req.sessions)
