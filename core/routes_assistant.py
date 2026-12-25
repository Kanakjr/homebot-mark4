"""What a voice assistant needs from HomeBot: shared memory and the toolbox.

Voice turns live in their own chat session. They are not mixed into a Telegram session, because tool
confirmations are keyed by session and a "yes" in one place must never approve an action in the other.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from fastapi import APIRouter
from pydantic import BaseModel

from core import toolbox
from core.db import get_all_memory_facts, get_db_pool, save_chat_turn
from core.toolbox.memory import facts as visible_facts

router = APIRouter(prefix="/api/assistant", tags=["assistant"])

VOICE_SESSION = "voice-shared"
_PHOTO = re.compile(r"\b(selfie|photo|picture|pic|pose|outfit)s?\b", re.IGNORECASE)

async def recent_turns(prefix: str, limit: int = 10, hours: int = 72) -> List[Dict[str, str]]:
    """The latest messages of the sessions whose id starts with `prefix`, oldest first."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT role, content, created_at FROM chat_messages WHERE session_id LIKE %s "
                "AND created_at > NOW() - make_interval(hours => %s) ORDER BY created_at DESC LIMIT %s",
                (prefix + "%", hours, limit * 3))
            rows = await cur.fetchall()
    turns = []
    for row in rows:
        role, content, at = (row["role"], row["content"], row["created_at"]) if isinstance(row, dict) else row
        if content and role in ("user", "assistant") and not _PHOTO.search(content):
            turns.append({"role": role, "content": content[:300], "at": at.isoformat() if at else ""})
    return turns[:limit][::-1]


@router.get("/context")
async def context() -> Dict[str, Any]:
    shown = await visible_facts()
    keys = {f["key"] for f in shown}
    return {"facts": shown, "hidden_keys": [f["key"] for f in await get_all_memory_facts() if f["key"] not in keys],
            "telegram": await recent_turns("telegram-"), "voice": await recent_turns(VOICE_SESSION)}


class Turns(BaseModel):
    turns: List[Dict[str, str]]
    usage: Optional[Dict[str, Any]] = None      # {"model", "seconds", "tokens": {"in_text", ...}}, for the cost page


@router.post("/log")
async def log_turns(body: Turns) -> Dict[str, int]:
    if body.usage and isinstance(body.usage.get("tokens"), dict):
        from core import spend
        spend.note("desk_talk", str(body.usage.get("model", ""))[:80], body.usage["tokens"], seconds=body.usage.get("seconds"))
    saved = 0
    for turn in body.turns[:100]:
        if turn.get("role") in ("user", "assistant") and turn.get("content", "").strip():
            await save_chat_turn(VOICE_SESSION, turn["role"], turn["content"].strip()[:2000])
            saved += 1
    return {"saved": saved}


@router.get("/tools")
async def tools() -> Dict[str, Any]:
    return {"tools": toolbox.describe("voice")}


class Call(BaseModel):
    args: Dict[str, Any] = {}
    confirmed: bool = False     # set by the client after it has heard the person say yes


@router.post("/tools/{name}")
async def call_tool(name: str, call: Call) -> Dict[str, Any]:
    return {"result": await toolbox.call(name, call.args, "voice", call.confirmed)}
