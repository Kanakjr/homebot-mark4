"""Optional limited API keys, one per device.

``HOMEBOT_API_KEY`` stays the full key and is checked first, without reading anything here. A limited key has a
name and a role; the role is a set of scopes, and a route that no scope lists is refused, new routes included.

Keys are made by ``scripts/device_keys.py``. Only their SHA-256 is stored, in a mode-600 file that is re-read
when it changes. A missing, unreadable or damaged file means there are no limited keys.

Standard library only, so the command can use it without starting anything.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import tempfile
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, FrozenSet, Iterable, Optional, Tuple

logger = logging.getLogger("homebot.device_keys")

DEFAULT_FILE = Path(__file__).resolve().parent.parent / "data" / "device_keys.json"
PREFIX = "hbk_"
NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")

READ, CONTROL, RUN, PRINTER = "read", "control", "run", "printer"
CAMERA, MEDIA, CHAT, VOICE = "camera", "media", "chat", "voice"
FULL = "full"       # only the main key
PUBLIC = "public"   # no key at all (decided by the middleware in core/server.py; listed so the test sees it)

ROLES: Dict[str, FrozenSet[str]] = {
    "desk-screen": frozenset({READ, CONTROL, RUN}),
    "home-check": frozenset({READ}),
    "cinema": frozenset({CONTROL}),  # the companion service: lamps and purifier while a film plays
    "voice": frozenset({VOICE}),
    "app": frozenset({READ, CONTROL, PRINTER, CAMERA, MEDIA, CHAT}),
}

# What "control" may switch through /api/entities and the websocket. Not router nodes (reboot), sensors or cameras.
CONTROL_DOMAINS = frozenset({"light", "switch", "fan", "climate", "media_player"})
PRINTER_ENTITY = "sensor.printer_status"  # takes pause, resume, stop and speed: needs "printer"

WS = "WS"


def _table(scope: str, *routes: str) -> Dict[Tuple[str, str], str]:
    return {tuple(r.split(" ", 1)): scope for r in routes}  # type: ignore[misc]


# Every registered route belongs here: tests/core/test_device_keys.py fails when one does not.
ROUTES: Dict[Tuple[str, str], str] = {
    **_table(PUBLIC,
             "GET /openapi.json", "GET /docs", "GET /docs/oauth2-redirect", "GET /redoc",
             "GET /api/health", "GET /api/spotify/callback"),
    **_table(READ,
             "GET /api/entities", "GET /api/events", "GET /api/energy", "GET /api/scenes", "GET /api/modes",
             "GET /api/colours", "GET /api/home-layout", "GET /api/skills",
             "GET /api/home-check", "GET /api/tools", "GET /api/models", "GET /api/ui-config",
             "WS /ws/events", "WS /api/ws/events"),
    **_table(CONTROL,
             "POST /api/entities/{entity_id}/toggle", "POST /api/entities/{entity_id}/action",
             "POST /api/entities/{entity_id}/light", "POST /api/entities/{entity_id}/climate",
             "POST /api/modes/{mode_id}"),      # fixed list: three lamps and the purifier
    # A saved scene or skill does whatever its owner put in it, beyond the limits of "control".
    **_table(RUN, "POST /api/scenes/{scene_id}/activate", "POST /api/skills/{skill_id}/execute"),
    **_table(CAMERA,
             "GET /api/cameras/{entity_id}/frame.jpeg", "GET /api/cameras/{entity_id}/stream",
             "POST /api/cameras/{entity_id}/snapshot", "GET /api/snapshots/{filename}",
             "POST /api/webrtc", "POST /api/webrtc/{camera_id}"),
    **_table(MEDIA,
             "GET /api/spotify/status", "GET /api/spotify/devices", "POST /api/spotify/transfer"),
    **_table(CHAT,
             "POST /api/chat", "POST /api/chat/stream", "POST /api/transcribe", "GET /api/transcribe/status"),
    **_table(VOICE,
             "GET /api/assistant/context", "POST /api/assistant/log", "GET /api/assistant/tools",
             "POST /api/assistant/tools/{name}"),
    **_table(FULL,
             "GET /api/server/containers", "GET /api/server/tunnel", "POST /api/server/tunnel",
             "DELETE /api/server/tunnel/{subdomain}", "GET /api/server/backups",
             "GET /api/media/downloads", "POST /api/media/downloads", "POST /api/media/downloads/{torrent_id}/action",
             "POST /api/skills", "GET /api/skills/{skill_id}", "PUT /api/skills/{skill_id}",
             "DELETE /api/skills/{skill_id}", "POST /api/skills/{skill_id}/toggle",
             "POST /api/scenes", "DELETE /api/scenes/{scene_id}",
             "GET /api/memory", "POST /api/memory", "DELETE /api/memory/{key:path}", "GET /api/memory/search",
             "GET /api/chat/threads", "GET /api/chat/{chat_id}/history", "DELETE /api/chat/{chat_id}/history",
             "DELETE /api/chat/{chat_id}", "POST /api/chat/import",
             "GET /api/diagnostics", "GET /api/webrtc/streams", "GET /api/floorplan/config",
             "PUT /api/floorplan/config", "GET /api/network", "GET /api/analytics", "GET /api/reports/summary",
             "GET /api/routines", "POST /api/routines/pause", "POST /api/routines/{routine_id}",     # reminders are private
             "POST /api/timers", "DELETE /api/timers/{timer_id}",
             "GET /api/history/energy", "GET /api/history/air", "GET /api/history/day", "GET /api/history/attention", "GET /api/costs",
             "GET /api/printer/prints", "GET /api/printer/prints/{print_id}/picture.png", "GET /api/printer/prints/{print_id}/model",
             "GET /api/music", "GET /api/music/next", "POST /api/music/mood",
             "GET /api/kitchen", "GET /api/kitchen/book", "POST /api/kitchen/day", "POST /api/kitchen/have", "POST /api/kitchen/cook",
             "POST /api/kitchen/minutes",
             "GET /api/cinema/home", "GET /api/cinema/titles", "GET /api/cinema/title/{type}/{imdb_id}", "GET /api/cinema/screens",
             "POST /api/cinema/play", "POST /api/cinema/control", "POST /api/cinema/save", "POST /api/cinema/dismiss",
             "WS /api/live",  # memory and every tool
             "GET /api/dashboard", "PUT /api/dashboard", "GET /api/dashboard/summary", "GET /api/devices/aliases",
             "GET /api/plugins",
             "GET /api/spotify/login", "GET /api/spotify/auth-url", "POST /api/spotify/token"),
}


# --- What a key may do -------------------------------------------------------

@dataclass(frozen=True)
class Device:
    name: str
    role: str
    key_id: str  # start of the stored hash: changes on rotate

    @property
    def scopes(self) -> FrozenSet[str]:
        return ROLES[self.role]


def flat_routes(routes: Iterable[Any]) -> Iterable[Tuple[str, FrozenSet[str]]]:
    """(path template, methods) of every route, in the order the router tries them."""
    try:
        from fastapi.routing import iter_route_contexts  # newer FastAPI nests included routers
        routes = iter_route_contexts(routes)
    except ImportError:
        pass
    for route in routes:
        methods = getattr(route, "methods", None)
        yield getattr(route, "path", "") or "", frozenset(methods or {WS})


@lru_cache(maxsize=512)
def _pattern(template: str) -> "re.Pattern[str]":
    from starlette.routing import compile_path
    return compile_path(template)[0]


def resolve(routes: Iterable[Any], method: str, path: str) -> Optional[Tuple[str, Dict[str, str]]]:
    """The template of the route that will really serve this request, and its path parameters."""
    for template, methods in flat_routes(routes):
        if not template or method not in methods:
            continue
        match = _pattern(template).match(path)
        if match:
            return template, match.groupdict()
    return None


def may_control(device: Device, entity_id: str) -> bool:
    if entity_id == PRINTER_ENTITY:
        return PRINTER in device.scopes
    return CONTROL in device.scopes and entity_id.split(".", 1)[0] in CONTROL_DOMAINS


def allowed(device: Device, routes: Iterable[Any], method: str, path: str) -> Tuple[bool, str]:
    """(may this device make this request, the route template to log)."""
    found = resolve(routes, method, path)
    if not found and method == "HEAD":
        method, found = "GET", resolve(routes, "GET", path)
    if not found:
        return False, "(no such route)"
    template, params = found
    scope = ROUTES.get(("GET" if method == "HEAD" else method, template), FULL)
    if scope == PUBLIC:
        return True, template
    if scope not in device.scopes:
        return False, template
    if scope == CONTROL and "entity_id" in params:
        return may_control(device, params["entity_id"]), template
    return True, template


# --- The key file ------------------------------------------------------------

def key_file() -> Path:
    return Path(os.getenv("HOMEBOT_DEVICE_KEYS_FILE") or DEFAULT_FILE)


def seen_file(path: Path) -> Path:
    return path.with_name(path.stem + ".seen.json")


def digest(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def new_key() -> str:
    return PREFIX + secrets.token_urlsafe(32)


def read_keys(path: Path) -> Dict[str, Dict[str, str]]:
    """The stored entries. {} when there is no file; ValueError when it cannot be trusted."""
    try:
        with open(path, "rb") as f:
            if os.fstat(f.fileno()).st_mode & 0o077:
                raise ValueError("it is readable by others (chmod 600)")
            data = json.loads(f.read())
    except FileNotFoundError:
        return {}
    keys = data.get("keys") if isinstance(data, dict) else None
    if not isinstance(keys, dict) or not all(
            isinstance(e, dict) and isinstance(e.get("sha256"), str) and re.fullmatch(r"[0-9a-f]{64}", e["sha256"])
            and isinstance(e.get("role"), str) for e in keys.values()):
        raise ValueError("it is not a device key file")
    return keys


def write_json(path: Path, data: Any) -> None:
    """Replace the file in one step, mode 600."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".")  # mkstemp creates it 600
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def read_seen(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(seen_file(path).read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


_cache: Tuple[Any, Dict[str, Dict[str, str]]] = (None, {})
_noted: Dict[Tuple[str, str, str], str] = {}


def _current() -> Dict[str, Dict[str, str]]:
    global _cache
    path = key_file()
    try:
        st = os.stat(path)
        stamp: Any = (str(path), st.st_mtime_ns, st.st_ctime_ns, st.st_size, st.st_ino)
    except OSError:
        return {}
    if stamp != _cache[0]:
        try:
            _cache = (stamp, read_keys(path))
        except (OSError, ValueError, RecursionError) as e:
            logger.error("Device key file ignored, all limited keys are refused: %s", e)
            _cache = (stamp, {})
    return _cache[1]


def lookup(key: Optional[str]) -> Optional[Device]:
    """The device this limited key belongs to, or None."""
    if not key or not key.startswith(PREFIX):
        return None
    given, found = digest(key), None
    for name, entry in _current().items():  # no early exit: constant time over the stored keys
        if hmac.compare_digest(given.encode(), entry["sha256"].encode()) and entry["role"] in ROLES:
            found = Device(name, entry["role"], entry["sha256"][:12])
    return found


def note_use(device: Device) -> None:
    """Remember the day a key was last used. Written at most once a day per key, and never fails a request."""
    path, today = key_file(), date.today().isoformat()
    mark = (str(path), device.name, device.key_id)
    if _noted.get(mark) == today:
        return
    _noted[mark] = today
    try:
        seen = read_seen(path)
        seen[device.name] = {"id": device.key_id, "day": today}
        write_json(seen_file(path), seen)
    except OSError as e:
        logger.warning("Could not record when device '%s' was last used: %s", device.name, e)


def refused(device: Device, method: str, route: str) -> str:
    logger.warning("Refused device '%s' (%s): %s %s", device.name, device.role, method, route)
    return f"Forbidden: the '{device.role}' key of device '{device.name}' may not do this"
