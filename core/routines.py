"""Routines that start by themselves. Plain rules, no model: "when this happens, and this is true, do that".

- Lamps or the purifier changed by hand are left alone for two hours, whoever changed them: the app, Alexa, a wall switch.
- Every action goes through the plugin manager, so the protected plugs stay protected.
- What ran, what is switched off and what was changed by hand is kept in data/routines.json.

Saved routines (core/routes_skills.py) are something else: they run when somebody asks.
"""
from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Awaitable, Callable, Dict, List, Optional

from core import fades, modes, roles, timers
from core.state_bus import state_bus

logger = logging.getLogger("homebot.routines")

FILE = os.path.join(timers.DATA_DIR, "routines.json")
TICK = 2.0
HANDS_OFF = 2 * 3600        # after a change by hand
SETTLE = 20                 # how long a device may take to report a change of ours
FRESH = 10 * 60             # older readings say nothing about now

FORGOTTEN_FROM, FORGOTTEN_UNTIL = (5, 30), (8, 0)
RESET_FROM, RESET_UNTIL = (10, 0), (14, 0)
DUSTY, DUSTY_FOR = 50, 5 * 60
CLEAN, CLEAN_FOR = 25, 10 * 60
BLIND_FOR = 30 * 60         # no reading for this long ends a boost

_book: Optional[Dict[str, Any]] = None      # {"paused", "boost", "hand": {entity: when}, "routines": {id: {...}}}
_seen: Dict[str, tuple] = {}
_ours: Dict[str, float] = {}                # entity -> until when a change is ours
_dust_since: Dict[str, float] = {}
_task: Optional[asyncio.Task] = None


@dataclass(frozen=True)
class Routine:
    name: str
    symbol: str
    icon: str
    when: str
    detail: str
    check: Callable[[datetime, Dict[str, Any]], Awaitable[None]]
    starts: Optional[tuple] = None
    needs: Callable[[], Any] = roles.lamps      # what it switches; without that it is not offered


# --- Memory ------------------------------------------------------------------

def _state() -> Dict[str, Any]:
    global _book
    if _book is None:
        _book = timers.read_json(FILE, {})
        for key, empty in (("hand", {}), ("routines", {})):
            if not isinstance(_book.get(key), dict):
                _book[key] = empty
    return _book


def _save() -> None:
    timers.write_json(FILE, _state())


def _record(rid: str) -> Dict[str, Any]:
    return _state()["routines"].setdefault(rid, {})


def _ran(rec: Dict[str, Any], now: datetime, result: str) -> None:
    rec["last"], rec["result"] = now.timestamp(), result
    logger.info("routine: %s", result)
    _save()


# --- Devices -----------------------------------------------------------------

def _purifier() -> str:
    return roles.get("air_purifier")


def _look(eid: str) -> Optional[tuple]:
    """What a device is set to, or None when it does not say."""
    s = state_bus.get_state(eid) or {}
    state, a = str(s.get("state", "")).lower(), s.get("attributes") or {}
    if state not in ("on", "off"):
        return None
    if state == "off":
        return ("off",)
    if eid == _purifier():
        return ("on", str(a.get("mode", "")).lower())
    return ("on", a.get("brightness"), a.get("color_temp_kelvin") or a.get("color_temp"), str(a.get("rgb_color") or ""))


def _watch(now: datetime) -> None:
    """Notice what was changed by hand."""
    at, changed = now.timestamp(), False
    for eid in filter(None, (*roles.lamps(), _purifier())):
        look = _look(eid)
        if look is None:            # back from a power cut it may be on, and nobody touched it
            _seen.pop(eid, None)
            continue
        if eid in _seen and _seen[eid] != look and at > _ours.get(eid, 0):
            _state()["hand"][eid] = at
            changed = True
        _seen[eid] = look
    if changed:
        _save()


def _left_alone(now: datetime, *eids: str) -> bool:
    return any(now.timestamp() - _state()["hand"].get(e, 0) < HANDS_OFF for e in eids)


def _on(eid: str) -> bool:
    return (_look(eid) or ("",))[0] == "on"


def _air_mode() -> str:
    look = _look(_purifier())
    return look[1] if look and look[0] == "on" else ""


async def _act(eid: str, action: str, params: Dict[str, Any], done: Callable[[], bool], wait: float = 15) -> bool:
    """Do it and see that the device says so."""
    from core.plugin_manager import plugin_manager
    _ours[eid] = timers.clock().timestamp() + wait + SETTLE
    try:
        with modes.exactly():
            result = await plugin_manager.execute_action(eid, action, params)
        if isinstance(result, dict) and result.get("success") is False:
            return False
    except Exception as e:
        logger.warning("%s did not answer: %s", eid, type(e).__name__)
        return False
    for _ in range(int(wait / 0.5)):
        if done():
            break
        await asyncio.sleep(0.5)
    look = _look(eid)
    if look:
        _seen[eid] = look       # ours, so not a change by hand
    return done()


async def _air(mode: str) -> bool:
    return await _act(_purifier(), "set_mode", {"mode": mode}, lambda: _air_mode() == mode)


# --- The routines ------------------------------------------------------------

def _within(now: datetime, start: tuple, end: tuple) -> bool:
    return start <= (now.hour, now.minute) < end


def _failed(rec: Dict[str, Any], now: datetime, words: str) -> None:
    """Up to three tries, a minute apart. The day is over after the last."""
    rec["tries"] = rec.get("tries", 0) + 1
    rec["wait"] = now.timestamp() + 60
    if rec["tries"] >= 3:
        rec["day"], rec["tries"] = now.date().isoformat(), 0
    _ran(rec, now, words)


def _over(rec: Dict[str, Any], now: datetime, words: Optional[str] = None) -> None:
    rec["day"], rec["tries"], rec["wait"] = now.date().isoformat(), 0, 0
    if words:
        _ran(rec, now, words)
    else:
        _save()


def _due(rec: Dict[str, Any], now: datetime, start: tuple, end: tuple) -> bool:
    return _within(now, start, end) and rec.get("day") != now.date().isoformat() and now.timestamp() >= rec.get("wait", 0)


async def _forgotten_lamps(now: datetime, rec: Dict[str, Any]) -> None:
    if not _due(rec, now, FORGOTTEN_FROM, FORGOTTEN_UNTIL) or not any(_look(e) for e in roles.lamps()):
        return
    on = [e for e in roles.lamps() if _on(e)]
    if not on:
        return _over(rec, now)      # one switched on later this morning was not forgotten
    if _left_alone(now, *roles.lamps()):
        return
    worked = await asyncio.gather(*(_act(e, "turn_off", {}, lambda e=e: not _on(e)) for e in on))
    names = {e: modes._label(e) for e in on}
    bad = [names[e] for e, ok in zip(on, worked) if not ok]
    if bad:
        return _failed(rec, now, f"Did not go off: {', '.join(bad)}")
    _over(rec, now, f"Turned off: {', '.join(names.values())}")


def _dust(now: datetime) -> Optional[float]:
    s = state_bus.get_state(roles.sensor("air_purifier_pm25")) or {}
    try:
        if now.timestamp() - datetime.fromisoformat(s["last_updated"]).timestamp() > FRESH:
            return None
        return float(s["state"])
    except (KeyError, TypeError, ValueError):
        return None


def _held(name: str, is_so: bool, seconds: float, now: datetime) -> bool:
    if not is_so:
        _dust_since.pop(name, None)
        return False
    return now.timestamp() - _dust_since.setdefault(name, now.timestamp()) >= seconds


async def _clean_air(now: datetime, rec: Dict[str, Any]) -> None:
    dust, mode, book = _dust(now), _air_mode(), _state()
    dusty = _held("dusty", dust is not None and dust >= DUSTY, DUSTY_FOR, now)
    clean = _held("clean", dust is not None and dust <= CLEAN, CLEAN_FOR, now)
    blind = _held("blind", dust is None, BLIND_FOR, now)
    if book.get("boost"):
        if _look(_purifier()) is None:
            return
        if mode != "favorite":              # somebody chose something else
            book["boost"] = False
            _save()
        elif (clean or blind) and now.timestamp() >= rec.get("wait", 0):
            if await _air("auto"):
                book["boost"] = False
                _ran(rec, now, "No dust reading, purifier back to Auto" if dust is None else f"Air is clean again ({dust:.0f}), purifier back to Auto")
            else:
                rec["wait"] = now.timestamp() + 300
                _ran(rec, now, "The purifier did not go back to Auto, trying again")
        return
    # Only from Auto: Silent means somebody wants quiet
    if dusty and mode == "auto" and not _left_alone(now, _purifier()) and now.timestamp() >= rec.get("wait", 0):
        if await _air("favorite"):
            book["boost"] = True
            _ran(rec, now, f"Fine dust was {dust:.0f}, purifier on Favorite")
        else:
            rec["wait"] = now.timestamp() + 300
            _ran(rec, now, "The purifier did not change, trying again")


async def _purifier_reset(now: datetime, rec: Dict[str, Any]) -> None:
    if not _due(rec, now, RESET_FROM, RESET_UNTIL) or _look(_purifier()) is None:
        return
    if _air_mode() != "silent":
        return _over(rec, now)
    if _left_alone(now, _purifier()):
        return
    if await _air("auto"):
        return _over(rec, now, "Purifier back to Auto")
    _failed(rec, now, "The purifier did not go back to Auto")


ROUTINES: Dict[str, Routine] = {
    "forgotten_lamps": Routine("Forgotten lamps", "lightbulb.slash", "💡", "5:30 every morning",
                               "Turns off lamps that are still on", _forgotten_lamps, FORGOTTEN_FROM),
    "clean_air": Routine("Clean air", "wind", "🍃", "Fine dust at 50 or more for 5 minutes",
                         "Purifier to Favorite, then back to Auto when the air is clean", _clean_air, needs=lambda: _purifier()),
    "purifier_reset": Routine("Purifier reset", "arrow.counterclockwise", "🔄", "10:00 every morning",
                              "Puts a purifier left on Silent back to Auto", _purifier_reset, RESET_FROM, lambda: _purifier()),
}


# --- For the apps ------------------------------------------------------------

def is_on(rid: str) -> bool:
    return bool(_record(rid).get("on", True))


def switch(rid: str, on: bool) -> None:
    _record(rid)["on"] = bool(on)
    if rid == "clean_air" and not on:
        _state()["boost"] = False       # it no longer watches, so it no longer owns the purifier
    _save()


def pause(paused: bool) -> None:
    _state()["paused"] = bool(paused)
    _save()


def _next_run(rid: str, now: datetime) -> Optional[str]:
    r = ROUTINES[rid]
    if not r.starts or not is_on(rid) or _state().get("paused"):
        return None
    at = now.replace(hour=r.starts[0], minute=r.starts[1], second=0, microsecond=0)
    return (at if at > now else at + timedelta(days=1)).isoformat()


def describe(now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or timers.clock()
    out: List[Dict[str, Any]] = []
    for rid, r in ROUTINES.items():
        if not r.needs():
            continue
        rec = _record(rid)
        last = rec.get("last")
        out.append({"id": rid, "name": r.name, "symbol": r.symbol, "icon": r.icon, "when": r.when, "detail": r.detail,
                    "on": is_on(rid), "next_run": _next_run(rid, now), "last_result": rec.get("result"),
                    "last_run": datetime.fromtimestamp(last, now.tzinfo).isoformat() if last else None})
    return {"paused": bool(_state().get("paused")), "routines": out, "timers": timers.listed(now)}


# --- Running -----------------------------------------------------------------

async def tick(now: Optional[datetime] = None) -> None:
    now = now or timers.clock()
    _watch(now)
    if not _state().get("paused"):
        for rid, r in ROUTINES.items():
            if is_on(rid) and r.needs():
                try:
                    await r.check(now, _record(rid))
                except Exception:
                    logger.error("routine %s failed", rid, exc_info=True)


async def _every(seconds: float, what: Callable[[], Awaitable[None]]) -> None:
    while True:
        try:
            await what()
        except Exception:
            logger.error("routines: a round failed", exc_info=True)
        await asyncio.sleep(seconds)


async def _loop() -> None:
    await asyncio.sleep(15)         # let the devices report first
    await asyncio.gather(_every(TICK, tick), _every(1.0, timers.tick), _every(5.0, fades.tick))      # a slow device must not hold up a timer


def start() -> asyncio.Task:
    global _task
    if _task is None or _task.done():
        _task = asyncio.create_task(_loop())
    return _task


def stop() -> None:
    if _task:
        _task.cancel()
