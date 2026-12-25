"""Slow light: "fade the lights out over 20 minutes" and "wake me with light at 7".

A lamp that somebody changes on the way is left alone from then on. Kept in the same list as the timers.
"""
from __future__ import annotations

import asyncio
import logging
import os
from datetime import datetime
from typing import Any, Dict, Optional, Tuple

from core import modes, roles, timers
from core.state_bus import state_bus

logger = logging.getLogger("homebot.fades")

STEP = 30
RISE = 20 * 60              # how long before the time a wake-up light starts
BRIGHT = 80
NEAR = 6                    # percent a lamp may be off from what was asked
TRIES = 3
GONE = 10 * 60              # HomeBot was off: a fade this late is over


FILE = os.path.join(os.path.dirname(timers.FILE), "lamp_levels.json")
_levels: Optional[Dict[str, Any]] = None


# --- A lamp comes back on as dim as a fade left it, so HomeBot keeps how bright it was before ---

def _kept() -> Dict[str, Any]:
    """{lamp: {"was": percent before the fade, "left": percent the fade left it at}}"""
    global _levels
    if _levels is None:
        read = timers.read_json(FILE, {})
        _levels = {e: v for e, v in read.items() if isinstance(v, dict) and {"was", "left"} <= set(v)} if isinstance(read, dict) else {}
    return _levels


def _keep(eid: str, value: Optional[Dict[str, int]]) -> None:
    kept = _kept()
    if kept.get(eid) != value:
        kept.pop(eid, None)
        if value:
            kept[eid] = value
        try:
            timers.write_json(FILE, kept)
        except OSError as e:            # a full disk must not stop a lamp
            logger.warning("could not save the lamp levels: %s", e)


def _was(eid: str) -> Optional[int]:
    """How bright this lamp was before a fade, as long as nobody has set it since."""
    kept, s = _kept().get(eid), state_bus.get_state(eid) or {}
    if not kept:
        return None
    level = (s.get("attributes") or {}).get("brightness")       # an off lamp still says what it was last
    if isinstance(level, (int, float)) and abs(roles.percent(s, level) - kept["left"]) > NEAR:
        _keep(eid, None)
        return None
    return kept["was"]


def switching_on(eid: str, action: str, params: Optional[Dict[str, Any]]) -> Tuple[str, Optional[Dict[str, Any]]]:
    """Called before every change: a lamp that a fade left dim is switched on as bright as it was before."""
    act, off = str(action).strip().lower().split(".")[-1], (state_bus.get_state(eid) or {}).get("state") == "off"
    if eid not in _kept() or (params or {}).get("brightness") is not None or not (act == "turn_on" or (act == "toggle" and off)):
        return action, params
    if not off and any((params or {}).get(k) for k in ("rgb", "rgb_color", "color_temp", "color_temp_kelvin")):
        return action, params           # only another colour, for a lamp that is on
    was = _was(eid)
    if not was:
        return action, params
    return "turn_on", {**(params or {}), "brightness": roles.brightness(state_bus.get_state(eid), was)}


def changed(eid: str, params: Optional[Dict[str, Any]]) -> None:
    """Called after every change that worked: a brightness that was asked for is the new normal."""
    if (params or {}).get("brightness") is not None and eid in _kept():
        _keep(eid, None)


def percent(eid: str) -> Optional[int]:
    """How bright a lamp is, 0 when off, None when it does not say."""
    s = state_bus.get_state(eid) or {}
    if s.get("state") == "off":
        return 0
    level = (s.get("attributes") or {}).get("brightness")
    if s.get("state") != "on" or not isinstance(level, (int, float)):
        return None
    return roles.percent(s, level)


def _level(eid: str, wanted: float) -> int:
    """What this lamp can really do."""
    return max(roles.can(state_bus.get_state(eid), "lowestPercent", 1), round(wanted))


def fade_out(seconds: float, now: Optional[datetime] = None) -> str:
    now = now or timers.clock()
    if not 60 <= seconds <= 3 * 3600:
        return "NOT DONE: a fade takes between 1 minute and 3 hours."
    levels = {eid: percent(eid) for eid in roles.dimmable()}
    levels = {eid: p for eid, p in levels.items() if p}
    if not levels:
        return "NOT DONE: the lamps that can dim are off."
    _stop("fade")
    return timers.add("fade", "", seconds, now, start=now.timestamp(), of=levels,
                      was={eid: _was(eid) or p for eid, p in levels.items()})


def wake(seconds: float, repeat: Optional[str] = None, now: Optional[datetime] = None) -> str:
    if not roles.dimmable():
        return "NOT DONE: no lamp that can dim is set up."
    return timers.add("wake", "", seconds, now, repeat)


def _stop(kind: str) -> None:
    for t in [t for t in timers._all() if t["kind"] == kind]:
        timers._drop(t)


async def _set(eid: str, level: int, colour: Optional[str] = None) -> bool:
    from core import toolbox
    args: Dict[str, Any] = {"device": eid, "action": "on", "brightness": level} if level else {"device": eid, "action": "off"}
    if colour:
        args["colour"] = colour
    with modes.exactly():
        return "FAILED" not in await toolbox.call("home_control", args, channel="chat")


def _touched(t: Dict[str, Any], eid: str) -> bool:
    """Whether somebody changed this lamp since the last step. A slow lamp may still report the step before."""
    if eid not in t["last"]:
        return False
    now, (before, last) = percent(eid), t["last"][eid]
    return now is not None and not (min(before, last) - NEAR <= now <= max(before, last) + NEAR and (now > 0 or min(before, last) == 0))


async def tick(now: Optional[datetime] = None) -> None:
    now = now or timers.clock()
    for t in [t for t in timers._all() if t["kind"] in ("fade", "wake")]:
        try:
            await _step(t, now)
        except Exception as e:
            logger.error("fade failed: %s", type(e).__name__, exc_info=True)
            _finish(t, now)


def _finish(t: Dict[str, Any], now: datetime) -> None:
    for key in ("of", "was", "last", "stepped"):
        t.pop(key, None)
    timers._done(t, now)


async def _step(t: Dict[str, Any], now: datetime) -> None:
    at, up = now.timestamp(), t["kind"] == "wake"
    start = max(t["due"] - RISE, t["set"]) if up else t["start"]
    if at < start:
        return
    over = at >= t["due"]
    if over and "tries" not in t:
        t["stepped"] = 0                # the last step comes on time
    if at - t["due"] > GONE:
        if up:
            await timers.tell(f"⏰ The wake-up light for {timers._time(t['due'], now)} was missed: HomeBot was not running.")
        return _finish(t, now)
    if at - t.get("stepped", 0) < STEP:
        return
    first = "last" not in t
    if first:
        t["last"] = {}
        if up:          # a lamp that is on already belongs to somebody who is up
            t["of"] = {eid: BRIGHT for eid in roles.dimmable() if percent(eid) == 0}
        elif modes.corner_is_on() and roles.get("accent_light") not in t["of"]:
            await _set(roles.get("accent_light"), 0)         # it cannot dim, so it goes first
    for eid in [eid for eid in t["of"] if _touched(t, eid)]:
        del t["of"][eid]
    done = min(1.0, (at - start) / max(1.0, t["due"] - start))
    goal = {eid: _level(eid, top * done * done) if up else 0 if over else _level(eid, top * (1 - done)) for eid, top in t["of"].items()}

    async def move(eid: str, level: int) -> None:
        before = t["last"].get(eid, (0, 0 if up else t["of"][eid]))[1]
        if level != before and await _set(eid, level, "warm white" if up and first else None):
            t["last"][eid] = (before, level)
        elif eid in t["last"]:
            t["last"][eid] = (before, before)

    await asyncio.gather(*(move(eid, level) for eid, level in goal.items()))
    t["stepped"] = at
    for eid in [] if up else t["of"]:
        level = t["last"].get(eid, (0, 0))[1]
        if level:
            _keep(eid, {"was": t.get("was", t["of"])[eid], "left": level})
    if over and not up:
        left = [eid for eid in t["of"] if t["last"].get(eid, (1, 1))[1] != 0]
        t["tries"] = t.get("tries", 0) + 1
        if left and t["tries"] < TRIES and t in timers._all():
            return timers._save()       # again in half a minute
        if left:
            await timers.tell("⏰ Did not go off: " + ", ".join(modes._label(eid) for eid in left))
    if t not in timers._all():
        return          # cancelled during the step
    if over or (not up and not t["of"]):
        if up:
            words = f"Good morning, it is {timers._time(t['due'], now)}"
            await asyncio.gather(timers.tell("⏰ " + words), timers.speak(words))
        return _finish(t, now)
    timers._save()
