"""Chat session id rules and titles (pure; no database or web imports)."""

from __future__ import annotations

import re
from typing import Literal

ASSISTANT_SESSION_ID = "900001"
_DASHBOARD_ID = re.compile(r"^\d{12,16}$")  # milliseconds since epoch, minted by the browser

SessionKind = Literal["dashboard", "assistant", "other"]


def session_kind(session_id: str) -> SessionKind:
    """dashboard chat / global assistant / anything else (telegram-*, voice, skill_*, ...)."""
    if session_id == ASSISTANT_SESSION_ID:
        return "assistant"
    if _DASHBOARD_ID.match(session_id or ""):
        return "dashboard"
    return "other"


def is_web_mutable(session_id: str) -> bool:
    """Only dashboard and assistant chats may be cleared or deleted through the web API."""
    return session_kind(session_id) in ("dashboard", "assistant")


def make_chat_title(first_user_message: str, max_chars: int = 60) -> str:
    """A short conversation title taken from its first user message."""
    text = " ".join((first_user_message or "").split())
    return text if len(text) <= max_chars else text[: max_chars - 1].rstrip() + "…"
