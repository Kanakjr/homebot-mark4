"""Confirmation guardrails for destructive agent tools.

A guarded tool never executes on the turn it is first requested. The first call
records a *pending* request and returns a message telling the model to ask the
user. The tool only runs if, on a LATER turn, the user's own message is a short
affirmation ("yes", "do it", ...) within ``CONFIRM_TTL_S`` seconds, for the same
tool. The model cannot satisfy this by itself, for example by passing a
``confirm=True`` argument: confirmation is read from the user's message, not
from tool arguments.

Non-interactive sessions (scheduled / AI-mode skills, ``skill_*``) have nobody to
ask, so guarded tools are refused there outright.

Add more guarded tools with ``HOMEBOT_GUARDED_TOOLS=name1,name2``.
"""

from __future__ import annotations

import functools
import inspect
import logging
import os
import re
import time
import uuid
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any, Callable, Dict, Iterable, List, Optional

logger = logging.getLogger("homebot.guardrails")

CONFIRM_TTL_S = 120.0

# tool name -> what it does, in words the user will recognise
DEFAULT_GUARDED: Dict[str, str] = {
    "stop_3d_printer": "cancel the current 3D print (it cannot be resumed and the print is lost)",
}

# Sessions that run without a human present.
NON_INTERACTIVE_PREFIXES = ("skill_", "voice-")     # voice: the words come from a model, not the person

_AFFIRM = re.compile(
    r"^\s*(yes|yeah|yep|yup|sure|ok|okay|confirm(ed)?|affirmative|do it|go ahead|go for it|proceed|"
    r"please do|yes please|stop it|cancel it|kill it|absolutely|definitely)\b",
    re.IGNORECASE,
)
_NEGATION = re.compile(
    r"\b(no|nope|not|don'?t|do not|wait|hold on|stop that|never ?mind|cancel that|actually|but|instead)\b",
    re.IGNORECASE,
)
_MAX_AFFIRM_WORDS = 8


def is_affirmative(message: str) -> bool:
    """True for a short, clearly affirmative reply. Conservative: any negation fails."""
    text = (message or "").strip()
    if not text or len(text.split()) > _MAX_AFFIRM_WORDS:
        return False
    if _NEGATION.search(text):
        return False
    return bool(_AFFIRM.match(text))


@dataclass
class _Turn:
    session_id: str
    user_message: str
    turn_id: str


@dataclass
class _Pending:
    tool: str
    turn_id: str  # the turn in which it was requested
    expires_at: float


_current_turn: ContextVar[Optional[_Turn]] = ContextVar("homebot_guardrail_turn", default=None)
_pending: Dict[str, _Pending] = {}
_now: Callable[[], float] = time.monotonic  # overridable in tests


def begin_turn(session_id: str, user_message: str) -> None:
    """Record the human's message for this agent turn. Call once per chat turn."""
    _current_turn.set(_Turn(str(session_id), user_message or "", uuid.uuid4().hex))


def end_turn() -> None:
    _current_turn.set(None)


def guarded_names() -> Dict[str, str]:
    names = dict(DEFAULT_GUARDED)
    for extra in os.getenv("HOMEBOT_GUARDED_TOOLS", "").split(","):
        extra = extra.strip()
        if extra and extra not in names:
            names[extra] = "perform a sensitive action"
    return names


def _confirmation_prompt(consequence: str) -> str:
    return (
        f"CONFIRMATION REQUIRED: this would {consequence}. It has NOT been done. "
        "Ask the user in plain words whether they really want this. Do not call this tool "
        "again until the user has replied with a clear yes in their next message."
    )


async def _run(fn: Callable, args: tuple, kwargs: dict) -> Any:
    result = fn(*args, **kwargs)
    if inspect.isawaitable(result):
        result = await result
    return result


def _make_guard(fn: Callable, name: str, consequence: str) -> Callable:
    @functools.wraps(fn)
    async def guarded(*args: Any, **kwargs: Any) -> Any:
        turn = _current_turn.get()
        if turn is None or turn.session_id.startswith(NON_INTERACTIVE_PREFIXES):
            logger.warning("GUARDRAIL refused tool=%s reason=no-interactive-user session=%s",
                           name, turn.session_id if turn else None)
            return (
                f"REFUSED: '{name}' would {consequence} and needs a person to confirm it, "
                "but this run has no user to ask. It was not done."
            )

        pend = _pending.get(turn.session_id)
        if pend is not None and pend.expires_at <= _now():
            _pending.pop(turn.session_id, None)
            pend = None

        if (
            pend is not None
            and pend.tool == name
            and pend.turn_id != turn.turn_id  # must be a later turn than the request
            and is_affirmative(turn.user_message)
        ):
            _pending.pop(turn.session_id, None)
            logger.warning("GUARDRAIL confirmed tool=%s session=%s", name, turn.session_id)
            return await _run(fn, args, kwargs)

        _pending[turn.session_id] = _Pending(name, turn.turn_id, _now() + CONFIRM_TTL_S)
        logger.warning("GUARDRAIL requested tool=%s session=%s (awaiting user confirmation)", name, turn.session_id)
        return _confirmation_prompt(consequence)

    guarded.__homebot_guarded__ = True  # type: ignore[attr-defined]
    return guarded


def guard_tools(tools: Iterable[Callable]) -> List[Callable]:
    """Wrap the guarded tools; every other tool is returned untouched (same object).

    Plugin tools are fresh closures on every ``get_tools()`` call, so wrappers are
    built per call rather than cached (a cache keyed on them would only grow).
    """
    guarded = guarded_names()
    out: List[Callable] = []
    for fn in tools:
        name = getattr(fn, "__name__", "")
        if name in guarded and not getattr(fn, "__homebot_guarded__", False):
            out.append(_make_guard(fn, name, guarded[name]))
        else:
            out.append(fn)
    return out


def reset_for_tests() -> None:
    _pending.clear()
    _current_turn.set(None)
