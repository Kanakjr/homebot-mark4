"""Gemini answers chat when the local model cannot: while `heavy` has Splash paused for a training or render
(BUSY_BACKUP=gemini), for every message while there is no local model (BUSY_BACKUP=always), or for everyday
questions while the local model keeps the personal ones (BUSY_BACKUP=everyday, see core/local_model.py).

What leaves the Mac: a short neutral system prompt, the tool list below, the person's current message, up to
six earlier messages of the same conversation that Gemini itself handled, and the trimmed results of the
tools it calls. Never the persona, stored memories, local chat history, images or chat ids.
Only messages a person sent get here (see core.agent).

Settings: BUSY_BACKUP=gemini|everyday|always|off, BUSY_BACKUP_MODEL, BUSY_BACKUP_DAILY_CAP (requests to Google per day).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, List, Literal, Optional, Tuple

import httpx
from pydantic_ai import Agent
from pydantic_ai.messages import ModelRequest, ModelResponse, TextPart, UserPromptPart
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.providers.google import GoogleProvider
from pydantic_ai.usage import UsageLimits

from core import toolbox
from core.guardrails import guard_tools
from core.heavy_state import busy_job, local_model_retired
from core.local_model import split_on
from core.toolbox.home import Colour

logger = logging.getLogger("homebot.busy_backup")

MARKER_BUSY = "(Gemini, while the Mac is busy)"
MARKER_ALWAYS = "(Gemini)"
_MARKERS = re.compile(rf"\s*(?:{re.escape(MARKER_BUSY)}|{re.escape(MARKER_ALWAYS)})\s*$")
DEFAULT_MODEL = "gemini-3.5-flash-lite"
TIMEOUT_S = 20.0
MAX_OUTPUT_TOKENS = 500
HISTORY = 6             # messages
USAGE_FILE = Path(__file__).resolve().parent.parent / "data" / "busy_backup_usage.json"
_transport: Optional[httpx.AsyncBaseTransport] = None       # tests put a fake network here
_history: Dict[str, Deque[Tuple[str, str]]] = {}

_RULES = (
    "Answer briefly and plainly, in the language of the question. Use the tools for anything "
    "about the home, and never invent a reading or claim something was done without a tool result saying so. "
    "A reading belongs only to the sensor named on its row: the air purifier's own sensor is not the room's. "
    "If the room sensor has no reading, say so first, and name the purifier if you give its value. "
    "Change something only when clearly asked. "
)
SYSTEM = (
    "You are a temporary backup home assistant. The usual assistant runs on the home computer, which is busy "
    "with another job. " + _RULES +
    "Pictures, saved memories and new routines are not available to you: say they have to wait."
)
SYSTEM_ALWAYS = (
    "You are a home assistant. " + _RULES +
    "Pictures, saved memories and new routines are not available to you: say so if asked."
)


def _standing_in() -> bool:
    """Only here because a heavy job has the local model paused."""
    return not local_model_retired() and (busy_job() is not None or not split_on())


def marker() -> str:
    return MARKER_BUSY if _standing_in() else MARKER_ALWAYS


def unmarked(text: str) -> str:
    """A reply without its "(Gemini...)" line."""
    return _MARKERS.sub("", text)


def model_name() -> str:
    return os.getenv("BUSY_BACKUP_MODEL", "").strip() or DEFAULT_MODEL


def enabled() -> bool:
    return os.getenv("BUSY_BACKUP", "gemini").strip().lower() in ("gemini", "always", "everyday")


def label() -> str:
    """What to call the model in status screens."""
    return f"Gemini ({model_name()})"


def forget(session_id: str) -> None:
    _history.pop(str(session_id), None)


# --- What has to wait --------------------------------------------------------

_PICTURE = r"(?:pics?|pictures?|photos?|images?|drawing)"
_WAITS = re.compile(
    r"\b(?:selfies?|voice ?notes?|show me you|yaad rakh)\b|"
    rf"\b(?:send|take|show|draw|make|create|generate|click|snap|share|surprise)\b.{{0,60}}\b{_PICTURE}\b|"
    rf"\b{_PICTURE} of (?:you|me|yourself)\b|^\W*(?:please )?draw\b|\b(?:show|check)\b.{{0,20}}\bcamera\b|"
    r"^\W*(?:please )?(?:remember|forget)\b|\bremember (?:that|this|my)\b|"
    r"\bwhat (?:do|did) you (?:remember|know about me)\b|\b(?:your|saved) memor(?:y|ies)\b|"
    r"\b(?:create|make|save|add|new|set up)\b.{0,30}\b(?:routine|scene)\b", re.IGNORECASE)


def has_to_wait(text: str) -> bool:
    return bool(_WAITS.search(text or ""))


def waiting_reply() -> str:
    if local_model_retired():
        return ("That is not available: I cannot make pictures, and memory and new routines need a local model, and there is none "
                "at the moment.")
    job = busy_job() or {"name": "a heavy job", "since": "just now"}
    return (f"That has to wait: the Mac is busy with {job['name']} since {job['since']}. "
            "Memory and new routines need it, and I cannot make pictures.")


# --- Keeping identifiers at home ---------------------------------------------

_SCRUB = (
    (re.compile(r"\b[a-z][a-z0-9+.-]*://\S+", re.I), "[link]"),
    (re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b"), "[email]"),
    (re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b"), "[ip]"),
    (re.compile(r"\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b|\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b", re.I), "[address]"),
    (re.compile(r"(?:/Users|/home|/Volumes|/private|/var)/\S+"), "[path]"),
    (re.compile(r"\b\d{6,}:[A-Za-z0-9_-]{30,}\b|\bAIza[0-9A-Za-z_-]{20,}|\b(?:sk|ghp|gho|xox[bp])[-_][A-Za-z0-9_-]{16,}"), "[token]"),
    (re.compile(r"\b(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b"), "[token]"),
    (re.compile(r"(?<![\w.])\+?\d{9,}(?![\w.])"), "[number]"),
)


def scrub(text: str) -> str:
    for pattern, replacement in _SCRUB:
        text = pattern.sub(replacement, text)
    return text


def _json(result: str) -> Any:
    try:
        return json.loads(result)
    except ValueError:
        return None


def _keep(data: Any, keys: set) -> Any:
    if isinstance(data, list):
        return [_keep(x, keys) for x in data]
    if isinstance(data, dict):
        return {k: _keep(v, keys) for k, v in data.items() if k in keys}
    return scrub(data) if isinstance(data, str) else data


def _dump(data: Any) -> str:
    return json.dumps(data, separators=(",", ":"), default=str)


_FAILED = "FAILED: it did not work."


def _state_lines(result: str) -> str:
    if result.startswith("FAILED"):
        return _FAILED
    return scrub("\n".join(l for l in result.splitlines() if "deco" not in l))      # network gear


def _control_lines(result: str) -> str:
    out = []
    for line in result.splitlines():
        if line.startswith("FAILED: Protected"):
            out.append("REFUSED: that plug powers the home server and cannot be switched off. Nothing was done to it.")
        elif line.startswith("FAILED"):
            out.append("FAILED: the device did not change.")       # the reason can carry addresses
        else:
            out.append(line)
    return scrub("\n".join(out))


def _done(result: str) -> str:
    data = _json(result)
    failed = result.startswith(("FAILED", "NOT DONE", "REFUSED")) or (isinstance(data, dict) and data.get("success") is False)
    return _FAILED if failed else "Done."


_NOW = {"time", "spotify", "state", "title", "artist", "printer", "progress_percent", "remaining_minutes",
        "last_watched_in_cinema", "type", "season", "episode", "minutes_left", "minutes_ago", "tv_screen"}
_ROOM = ("lights_and_plugs_on", "open_or_motion")
_PRINTER = {"online", "state", "stage", "progress_percent", "remaining_minutes", "current_layer", "total_layers",
            "nozzle_temperature", "bed_temperature", "chamber_temperature", "speed_profile", "chamber_light"}
_CINEMA = {"titles", "episodes", "active", "recently_completed", "total", "total_matches", "imdb_id", "type", "title",
           "year", "rating", "overview", "tagline", "genres", "valid_genres", "runtime_min", "language", "status",
           "seasons", "season", "episode", "episode_title", "next_episode", "in_library", "on_server",
           "on_server_episodes", "following", "minutes_left", "minutes_watched", "progress_pct", "eta_seconds",
           "airs", "aired", "last_watched", "episodes_played", "finished", "error", "message", "free_gb",
           "streaming_in", "free_in", "rent_or_buy_in"}


def _now_fields(result: str) -> str:
    data = _json(result)
    if not isinstance(data, dict):
        return _FAILED
    out = _keep({k: v for k, v in data.items() if k in _NOW}, _NOW)
    room = data.get("room")
    if isinstance(room, dict):
        out["room"] = {k: v for k, v in room.items()
                       if (k in _ROOM or re.search("temperature|humidity|pm25", k)) and "deco" not in k}
    return scrub(_dump(out))


def _printer_fields(result: str) -> str:
    data = _json(result)
    return _dump(_keep(data, _PRINTER)) if isinstance(data, dict) else _FAILED


def _music_fields(result: str) -> str:
    data = _json(result)
    if not isinstance(data, dict):
        return _FAILED
    return _dump(_keep(data, {"status", "title", "artist", "success"}))      # no device names or art links


def _cinema_fields(result: str) -> str:
    if len(result) >= toolbox.LIMIT:        # cut off by the toolbox, so no longer readable
        return "Too many results to read: ask for something narrower."
    data = _json(result)
    return _dump(_keep(data, _CINEMA)) if data is not None else "FAILED: Cinema did not answer."


# --- Tools -------------------------------------------------------------------

def _tools(journal: List[Dict[str, str]]) -> list:
    """The few toolbox tools Gemini may use. journal records what may have changed something."""

    async def call(name: str, args: Dict[str, Any], clean, change: str = "") -> str:
        args = {k: v for k, v in args.items() if v is not None}
        if not change:
            return clean(await toolbox.call(name, args, "chat"))
        entry = {"what": change, "result": "sent, not confirmed"}
        journal.append(entry)

        async def act() -> str:
            entry["result"] = out = clean(await toolbox.call(name, args, "chat"))
            return out

        return await asyncio.shield(act())      # a timeout must not cut a device command in half

    async def home_state() -> str:
        """Lights, plugs, fan, doors and motion (on = open or detected), temperature, humidity, air quality, power."""
        return await call("home_state", {}, _state_lines)

    async def home_control(device: str, action: Literal["on", "off"], brightness: Optional[int] = None,
                           colour: Optional[Colour] = None,
                           mode: Optional[Literal["auto", "silent", "favorite"]] = None,
                           input: Optional[str] = None) -> str:
        """Switch a light, plug, the air purifier or the monitor. Only when asked to change something, never to check it.

        Args:
            device: its name or entity id, or "all lights"
            brightness: percent, lights and the monitor
            colour: lights only
            mode: air purifier only
            input: monitor only: USB-C, HDMI or DisplayPort
        """
        return await call("home_control", {"device": device, "action": action, "brightness": brightness,
                                           "colour": colour, "mode": mode, "input": input}, _control_lines,
                          change=scrub(f"{device[:60]} {action}"))

    async def now() -> str:
        """What is happening now: time, music, printer, room and the last thing watched."""
        return await call("now", {}, _now_fields)

    async def music(action: Literal["what", "play", "pause", "next", "previous", "volume"],
                    query: Optional[str] = None, speaker: Literal["spotify", "echo"] = "spotify",
                    volume: Optional[int] = None) -> str:
        """Play and control music.

        Args:
            query: song, artist or playlist, with play
            speaker: echo only if they ask for the Echo or Alexa
            volume: percent, with volume (Echo only)
        """
        if action not in ("what", "play", "pause", "next", "previous", "volume"):
            return "FAILED: not available."
        return await call("music", {"action": action, "query": query, "speaker": speaker, "volume": volume},
                          _music_fields if action == "what" else _done,
                          change="" if action == "what" else f"music {action}")

    async def printer(action: Literal["status", "pause", "resume", "light_on", "light_off", "speed"],
                      speed: Optional[Literal["silent", "standard", "sport", "ludicrous"]] = None) -> str:
        """The 3D printer: progress, pause, resume, chamber light, speed."""
        if action not in ("status", "pause", "resume", "light_on", "light_off", "speed"):
            return "FAILED: not available."
        return await call("printer", {"action": action, "speed": speed},
                          _printer_fields if action == "status" else _done,
                          change="" if action == "status" else f"printer {action}")

    async def timer(action: Literal["remind", "do"], what: str, seconds: Optional[int] = None, at: Optional[str] = None,
                    repeat: Optional[str] = None, when: Optional[Literal["print_done", "door_opens"]] = None) -> str:
        """Set one reminder or alarm, or one simple home command for later. Nothing is set unless this is called. Say the time it answers with.

        Args:
            what: the reminder in their own words with nothing added, or a command like "lights off", "goodnight mode"
            seconds: how long from now
            at: clock time like "18:30", the next time it comes
            repeat: daily, weekdays, weekends, a day like monday, or interval (every so many seconds)
            when: instead of a time
        """
        if action not in ("remind", "do"):      # what else is set stays at home
            return "NOT DONE: they can say \"list my timers\" or \"cancel the timer\"."
        return await call("timer", {"action": action, "what": what, "seconds": seconds, "at": at, "repeat": repeat, "when": when}, scrub, change="timer")

    async def cinema_find(action: Literal["search", "discover", "similar", "details"], query: Optional[str] = None,
                          imdb_id: Optional[str] = None, type: Optional[Literal["movie", "series"]] = None,
                          genres: Optional[List[str]] = None, min_rating: Optional[float] = None,
                          year_from: Optional[int] = None, year_to: Optional[int] = None,
                          language: Optional[str] = None) -> str:
        """Find films and series: search by title, discover by filters, similar to or details of an imdb_id."""
        return await call("cinema_find", {"action": action, "query": query, "imdb_id": imdb_id, "type": type,
                                          "genres": genres, "min_rating": min_rating, "year_from": year_from,
                                          "year_to": year_to, "language": language}, _cinema_fields)

    async def cinema_mine(action: Literal["continue_watching", "history", "downloads", "upcoming", "library"],
                          query: Optional[str] = None, days: Optional[int] = None) -> str:
        """Their own viewing: resume list, history, downloads, new episodes, library."""
        return await call("cinema_mine", {"action": action, "query": query, "days": days}, _cinema_fields)

    have = toolbox.specs()
    wanted = (home_state, home_control, now, music, printer, timer, cinema_find, cinema_mine)
    return guard_tools([fn for fn in wanted if fn.__name__ in have])


# --- The daily cap -----------------------------------------------------------

class CapReached(RuntimeError):
    pass


def _cap() -> int:
    try:
        return int(os.getenv("BUSY_BACKUP_DAILY_CAP", "200"))
    except ValueError:
        return 200


def _used_today() -> int:
    """Requests sent today. A file that cannot be understood counts as a used-up day."""
    today = time.strftime("%Y-%m-%d")
    try:
        data = json.loads(USAGE_FILE.read_text())
        return int(data["count"]) if data["date"] == today else 0
    except FileNotFoundError:
        return 0
    except (OSError, ValueError, KeyError, TypeError):
        _write(_cap())      # so that tomorrow it works again
        return _cap()


def _write(count: int) -> None:
    USAGE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = USAGE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"date": time.strftime("%Y-%m-%d"), "count": count}))
    os.replace(tmp, USAGE_FILE)


async def _reserve(request: httpx.Request) -> None:
    """Runs before every HTTP request to Google, so tool loops and retries all count."""
    used = _used_today()
    if used >= _cap():
        raise CapReached("daily cap reached")
    _write(used + 1)      # if it cannot be written, nothing is sent


# --- One message -------------------------------------------------------------

def unavailable_reply(reason: str) -> str:
    """Said when there is no local model and Gemini could not answer either."""
    return (f"I can't answer that right now: {reason}. Simple commands still work, such as "
            '"turn off the table lamp" or "printer status".')


def _reason(error: BaseException) -> str:
    """Why Gemini did not answer, in words. Never the error's own text, which can hold URLs or keys."""
    seen: List[BaseException] = []
    while error is not None and error not in seen:
        seen.append(error)
        error = error.__cause__ or error.__context__
    for e in seen:
        if isinstance(e, CapReached):
            return f"today's limit of {_cap()} requests to Gemini is used up"
        if isinstance(e, (TimeoutError, httpx.TimeoutException)):
            return f"Gemini did not answer within {TIMEOUT_S:.0f} seconds"
        if isinstance(e, httpx.TransportError):
            return "Gemini could not be reached (is the internet down?)"
        status = getattr(e, "status_code", None) or getattr(e, "code", None)
        if status == 429:
            return "Gemini refused: too many requests, or the credit is used up"
        if status in (401, 403):
            return "Gemini did not accept the API key"
        if status in (400, 404):
            return "Gemini rejected the request (check the API key and the model name)"
        if isinstance(status, int) and status >= 500:
            return "Gemini has a problem on its side"
    return "Gemini gave no usable answer"


def _partial(journal: List[Dict[str, str]]) -> str:
    done = "\n".join(f"- {e['what']}: {e['result']}" for e in journal)
    return f"Gemini stopped before it could finish. This much it had already tried:\n{done}\n\n{marker()}"


async def answer(prompt: str, session_id: str) -> Dict[str, Any]:
    """Gemini's reply under "response", or why there is none under "failed". Never raises."""
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key:
        return {"failed": "no Gemini API key is set"}
    journal: List[Dict[str, str]] = []
    message = scrub(prompt)
    try:
        if _used_today() >= _cap():
            logger.warning("busy backup: daily cap of %d requests reached", _cap())
            return {"failed": _reason(CapReached())}
        past = _history.get(session_id, ())
        history = [ModelRequest(parts=[UserPromptPart(content=text)]) if role == "user"
                   else ModelResponse(parts=[TextPart(content=text)]) for role, text in past]
        async with httpx.AsyncClient(transport=_transport, timeout=TIMEOUT_S,
                                     event_hooks={"request": [_reserve]}) as client:
            model = GoogleModel(model_name(), provider=GoogleProvider(api_key=key, http_client=client))
            agent = Agent(model, instructions=SYSTEM if _standing_in() else SYSTEM_ALWAYS, tools=_tools(journal), retries=1, model_settings={
                "max_tokens": MAX_OUTPUT_TOKENS, "temperature": 0.3,
                "google_thinking_config": {"thinking_level": "MINIMAL"}})
            result = await asyncio.wait_for(
                agent.run(message, message_history=history or None,
                          usage_limits=UsageLimits(request_limit=4, tool_calls_limit=8)),
                TIMEOUT_S)
        text = str(result.output).strip()
        if not text:
            raise ValueError("empty reply")
    except Exception as e:      # the reason is logged by type only: messages can hold URLs or keys
        logger.warning("busy backup failed: %s", type(e).__name__)
        if not journal:
            return {"failed": _reason(e)}
        return {"response": _partial(journal), "tools_used": [e["what"] for e in journal],
                "usage": {"input_tokens": 0, "output_tokens": 0}}

    turns = _history.setdefault(session_id, deque(maxlen=HISTORY))
    turns.append(("user", message))
    turns.append(("assistant", scrub(text)))
    usage = result.usage
    return {
        "response": f"{text}\n\n{marker()}",
        "tools_used": [p.tool_name for m in result.new_messages() for p in m.parts if type(p).__name__ == "ToolCallPart"],
        "usage": {"input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens},
    }
