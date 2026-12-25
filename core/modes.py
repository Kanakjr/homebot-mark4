"""Room modes, and the accent lamp rule. The only list of modes: the dashboard, the iPad, Telegram and the assistant
read it. Which lamps they set is in config/home_devices.yaml (core/roles.py); without any lamp there are no modes.

The accent lamp hangs on a smart plug: warm white, no dimming, no colour. So it goes off when another lamp is set
to a colour or to warm light, and only a mode that wants full warm white (Bright, Study) turns it on. Switched on by
hand, it stays on until the next mode or colour.
"""
from __future__ import annotations

import asyncio
import contextvars
import logging
import re
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List, Optional

from core import roles
from core.state_bus import state_bus

logger = logging.getLogger("homebot.modes")

WARM_WHITE = 2700
CANDLE = 2200           # each lamp goes as warm as it can: the bedside lamp stops at 2500
CORNER_OFF_AT = 2700    # whites this warm or warmer switch the accent lamp off


def _on(percent: int, kelvin: int) -> Dict[str, Any]:
    return {"on": True, "percent": percent, "kelvin": kelvin}


OFF: Dict[str, Any] = {"on": False}
PLUG_ON: Dict[str, Any] = {"on": True}

def _words(*parts: tuple) -> str:
    """("main_light", "full"), ("accent_light", "on"): "Table full, corner on", without the lamps this home lacks."""
    said = ", ".join(f"{roles.short(eid)} {how}" for role, how in parts if (eid := roles.get(role)))
    return said[:1].upper() + said[1:]


MAIN, BEDSIDE, ACCENT = roles.LAMP_ROLES

# What each lamp does, by the part it plays (core/roles.py), and the mode in a few words.
MODES: Dict[str, Dict[str, Any]] = {
    "bright": {"name": "Bright", "icon": "☀️", "symbol": "sun.max", "detail": lambda: "Everything on, warm white",
               "lamps": {MAIN: _on(100, WARM_WHITE), BEDSIDE: _on(100, WARM_WHITE), ACCENT: PLUG_ON}},
    "study": {"name": "Study", "icon": "📖", "symbol": "book", "detail": lambda: _words((MAIN, "full"), (BEDSIDE, "40%"), (ACCENT, "on")),
              "lamps": {MAIN: _on(100, WARM_WHITE), BEDSIDE: _on(40, WARM_WHITE), ACCENT: PLUG_ON}, "purifier": "silent"},
    "relax": {"name": "Relax", "icon": "🕯️", "symbol": "flame",
              "detail": lambda: ", ".join(filter(None, ("Low candle light", _words((ACCENT, "off")).lower()))),
              "lamps": {MAIN: _on(40, CANDLE), BEDSIDE: _on(30, CANDLE), ACCENT: OFF}},
    "movie": {"name": "Movie", "icon": "🍿", "symbol": "play.rectangle",
              "detail": lambda: (_words((BEDSIDE, "10%")) + (", the rest off" if len(roles.lamps()) > 1 else "")) if roles.get(BEDSIDE) else "All lamps off",
              "lamps": {MAIN: OFF, BEDSIDE: _on(10, CANDLE), ACCENT: OFF}, "purifier": "silent"},
    "goodnight": {"name": "Goodnight", "icon": "🌙", "symbol": "moon", "detail": lambda: "All lamps off",
                  "lamps": {MAIN: OFF, BEDSIDE: OFF, ACCENT: OFF}, "purifier": "silent"},
}
ALSO_CALLED = {"movie night": "movie", "film": "movie", "good night": "goodnight"}

_exact: contextvars.ContextVar[bool] = contextvars.ContextVar("modes_exact", default=False)
_active: Optional[str] = None
_lock = asyncio.Lock()
_background: set = set()


def available() -> List[str]:
    """The modes this home can use: all of them, or none without a lamp."""
    return list(MODES) if roles.lamps() else []


def lamps(mode_id: str) -> Dict[str, Dict[str, Any]]:
    """{lamp: what this mode wants of it}, for the lamps this home has. A plug is only told on or off."""
    wants: Dict[str, Dict[str, Any]] = {}
    for role, want in MODES[mode_id]["lamps"].items():
        eid = roles.get(role)
        if eid and eid not in wants:
            wants[eid] = want if eid.startswith("light.") else {"on": want["on"]}
    return wants


def find(said: str) -> Optional[str]:
    """The mode called exactly this, with or without the word "mode"."""
    name = re.sub(r"\s+", " ", re.sub(r"[^a-z]+", " ", str(said or "").lower())).strip()
    name = re.sub(r"^the ", "", re.sub(r" mode$", "", name))
    name = ALSO_CALLED.get(name, name)
    return name if name in available() else None


def active() -> Optional[str]:
    return _active


def describe() -> Dict[str, Any]:
    return {"active": _active, "modes": [
        {"id": mid, "name": m["name"], "icon": m["icon"], "symbol": m["symbol"], "detail": m["detail"](),
         "lamps": [{"entity_id": eid, **want} for eid, want in lamps(mid).items()],
         "purifier": m.get("purifier") if roles.get("air_purifier") else None}
        for mid, m in MODES.items() if mid in available()]}


@contextmanager
def exactly() -> Iterator[None]:
    """Whatever is switched in here says what it wants of every lamp, so the accent lamp rule stays out of it."""
    token = _exact.set(True)
    try:
        yield
    finally:
        _exact.reset(token)


def _is_turn_on(action: str) -> bool:
    return str(action).strip().lower() in ("turn_on", "light.turn_on", "switch.turn_on")


def switches_corner_off(entity_id: str, action: str, params: Optional[Dict[str, Any]]) -> bool:
    """Whether this sets a lamp to a colour or to warm light. Dimming and plain on or off do not."""
    params = params or {}
    if not entity_id.startswith("light.") or entity_id == roles.get(ACCENT) or not _is_turn_on(action) or params.get("keep_corner"):
        return False
    if params.get("rgb") or params.get("rgb_color"):
        return True
    try:
        kelvin = int(params.get("color_temp") or params.get("color_temp_kelvin") or 0)
    except (TypeError, ValueError):
        return False
    return 0 < kelvin <= CORNER_OFF_AT


def corner_is_on() -> bool:
    return str((state_bus.get_state(roles.get(ACCENT)) or {}).get("state", "")).lower() == "on"


async def before_action(entity_id: str) -> None:
    """Called before every change. An accent lamp switched on right after a colour must land last, so wait for the rule."""
    if entity_id == roles.get(ACCENT) and _background and asyncio.current_task() not in _background:
        await asyncio.wait(set(_background), timeout=5)


def after_action(entity_id: str, action: str, params: Optional[Dict[str, Any]]) -> None:
    """Called by the plugin manager after every change that worked. Never delays or fails that change."""
    global _active
    if entity_id in roles.lamps():
        _active = None      # apply() sets it again when it is done
    if not _exact.get() and switches_corner_off(entity_id, action, params) and corner_is_on():
        task = asyncio.create_task(_corner_off())
        _background.add(task)
        task.add_done_callback(_background.discard)


async def _corner_off() -> None:
    from core.plugin_manager import plugin_manager
    try:
        await plugin_manager.execute_action(roles.get(ACCENT), "turn_off", {})
    except Exception as e:
        logger.warning("the accent lamp did not go off after a colour change: %s", e)


def _label(eid: str) -> str:
    return str((state_bus.get_state(eid) or {}).get("name") or eid.split(".")[1].replace("_", " ").capitalize())


async def _set(eid: str, want: Dict[str, Any]) -> None:
    from core.plugin_manager import plugin_manager
    if not want["on"]:
        result = await plugin_manager.execute_action(eid, "turn_off", {})
    else:
        params: Dict[str, Any] = {}
        if "percent" in want:
            params = {"brightness": roles.brightness(state_bus.get_state(eid), want["percent"]), "color_temp": want["kelvin"]}
        result = await plugin_manager.execute_action(eid, "turn_on", params)
    if isinstance(result, dict) and result.get("success") is False:
        raise RuntimeError(f"{eid} did not change")


async def _purifier(mode: str) -> None:
    from core.plugin_manager import plugin_manager
    if str((state_bus.get_state(roles.get("air_purifier")) or {}).get("state", "")).lower() != "on":
        return      # quieten it, do not start it
    await plugin_manager.execute_action(roles.get("air_purifier"), "set_mode", {"mode": mode})


async def apply(mode_id: str) -> Dict[str, Any]:
    """Set the room. One lamp that does not answer does not stop the others; its name is in "failed"."""
    global _active
    mode, wants = MODES[mode_id], lamps(mode_id)
    if not wants:
        return {"status": "failed", "mode": mode_id, "name": mode["name"], "failed": [], "active": _active}
    async with _lock:           # two quick taps must not mix their lamps
        with exactly():
            jobs: List[Any] = [_set(eid, want) for eid, want in wants.items()]
            names = [_label(eid) for eid in wants]
            if mode.get("purifier") and roles.get("air_purifier"):
                jobs.append(_purifier(mode["purifier"]))
                names.append("Air purifier")
            results = await asyncio.gather(*jobs, return_exceptions=True)
        failed = []
        for name, result in zip(names, results):
            if isinstance(result, BaseException):
                logger.warning("mode %s: %s: %s", mode_id, name, result)
                failed.append(name)
        lamps_failed = [n for n in failed if n != "Air purifier"]
        _active = None if lamps_failed else mode_id
    status = "ok" if not failed else "failed" if len(lamps_failed) == len(wants) else "partial"
    return {"status": status, "mode": mode_id, "name": mode["name"], "failed": failed, "active": _active}


async def say(mode_id: str) -> str:
    """apply(), worded for a person or a model."""
    if mode_id not in available():
        return "FAILED: no lamps are set up for the room modes. Nothing was changed."
    done = await apply(mode_id)
    if done["status"] == "ok":
        return f"{done['name']} mode is on: {MODES[mode_id]['detail']().lower()}."
    if done["status"] == "failed":
        return f"FAILED: {done['name']} mode changed nothing, no lamp answered."
    return f"{done['name']} mode is partly on. Did not answer: {', '.join(done['failed'])}."
