"""History for the wall display: electricity, air, one day at a glance, and what needs a person.

Everything is measured. Hours with no readings stay empty (null) and are never filled in,
and a comparison is only given when both periods were recorded almost completely.
"""

import asyncio
import json
import logging
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Literal, Optional, Tuple
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException

from core import roles
from core.db import get_db_pool
from core.kept import Kept
from core.personas import home_tz
from core.state_bus import state_bus

logger = logging.getLogger("homebot.history")
router = APIRouter(prefix="/api/history", tags=["history"])

AIR = {"dust": "air_purifier_pm25", "temperature": "air_purifier_temperature", "humidity": "air_purifier_humidity"}   # see roles.sensor


def _price() -> Tuple[Optional[float], Optional[str]]:
    """What a unit (kWh) costs and in which currency. Both or neither: without them no cost is shown."""
    rate, currency = os.getenv("ELECTRICITY_RATE", "").strip(), os.getenv("ELECTRICITY_CURRENCY", "").strip().upper()
    if not rate and not currency:
        return None, None
    try:
        if 0 < float(rate) < 1e6 and len(currency) == 3 and currency.isalpha():
            return float(rate), currency
    except ValueError:
        pass
    logger.warning("No electricity costs: set both ELECTRICITY_RATE (such as 0.30) and ELECTRICITY_CURRENCY (such as EUR)")
    return None, None


RATE, CURRENCY = _price()


def cost_of(units: float) -> Optional[float]:
    return None if RATE is None else round(units * RATE, 2)


SLOT = timedelta(minutes=30)            # fits every whole- and half-hour timezone
SILENCE = timedelta(minutes=15)         # readings come at least every 5 minutes; longer means nobody was looking
COMPLETE = 0.9                          # share of a period that must be recorded before it is compared
USUAL_DAYS = 14

Slots = Dict[datetime, float]
Span = Tuple[datetime, datetime]
Range = Literal["day", "week", "month"]


def _tz() -> ZoneInfo:
    return home_tz()


def _midnight(day: date, tz: ZoneInfo) -> datetime:
    return datetime(day.year, day.month, day.day, tzinfo=tz).astimezone(timezone.utc)


# --- Arithmetic (no database) ---

def overlap(a: datetime, b: datetime, start: datetime, end: datetime) -> float:
    """Hours that a..b and start..end share."""
    return max(0.0, (min(b, end) - max(a, start)).total_seconds() / 3600)


def total(slots: Slots, start: datetime, end: datetime) -> Tuple[float, float]:
    """(sum of value x hours, hours recorded) between two moments."""
    amount = hours = 0.0
    for at, value in slots.items():
        h = overlap(at, at + SLOT, start, end)
        amount += value * h
        hours += h
    return amount, hours


def mean(slots: Slots, start: datetime, end: datetime) -> Optional[float]:
    amount, hours = total(slots, start, end)
    return amount / hours if hours else None


def recorded(slots: Slots, start: datetime, end: datetime) -> float:
    length = (end - start).total_seconds() / 3600
    return total(slots, start, end)[1] / length if length > 0 else 0.0


def spans(rows: Iterable[Dict[str, Any]], last_seen: Optional[datetime]) -> List[Span]:
    """When something was on, from rows that mark a change (value, pv) or a silence (pt long ago)."""
    out: List[Span] = []
    since: Optional[datetime] = None
    for r in rows:
        silent = r["pt"] is not None and r["time"] - r["pt"] > SILENCE
        if since is not None and (silent or r["value"] < 0.5):
            out.append((since, r["pt"] if silent else r["time"]))
            since = None
        if since is None and r["value"] >= 0.5:
            since = r["time"]
    if since is not None and last_seen is not None and last_seen > since:
        out.append((since, last_seen))
    return out


def merge(items: Iterable[Span], gap: timedelta = timedelta(0), shortest: timedelta = timedelta(0)) -> List[Span]:
    """Union of spans, joined over short gaps, without the ones too short to matter."""
    out: List[Span] = []
    for a, b in sorted(items):
        if out and a - out[-1][1] <= gap:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return [(a, b) for a, b in out if b - a >= shortest]


def clip(items: Iterable[Span], start: datetime, end: datetime) -> List[Span]:
    return [(max(a, start), min(b, end)) for a, b in items if min(b, end) > max(a, start)]


def windows(kind: str, now: datetime, tz: ZoneInfo) -> List[Tuple[datetime, datetime]]:
    """The bars of a range, oldest first: 24 clock hours, or 7 or 30 local days ending today."""
    if kind == "day":
        hour = now.astimezone(tz).replace(minute=0, second=0, microsecond=0).astimezone(timezone.utc)
        return [(hour + timedelta(hours=i - 23), hour + timedelta(hours=i - 22)) for i in range(24)]
    n, today = {"week": 7, "month": 30}[kind], now.astimezone(tz).date()
    days = [today - timedelta(days=n - 1 - i) for i in range(n)]
    return [(_midnight(d, tz), _midnight(d + timedelta(days=1), tz)) for d in days]


def before(kind: str, w: Tuple[datetime, datetime], tz: ZoneInfo) -> Tuple[datetime, datetime]:
    """The same bar one period earlier, by the wall clock."""
    days = {"day": 1, "week": 7, "month": 30}[kind]
    a, b = ((x.astimezone(tz).replace(tzinfo=None) - timedelta(days=days)).replace(tzinfo=tz).astimezone(timezone.utc) for x in w)
    return a, b


def energy_report(plugs: Dict[str, Slots], kind: str, now: datetime, tz: ZoneInfo) -> Dict[str, Any]:
    bars = windows(kind, now, tz)
    earlier = [before(kind, w, tz) for w in bars]
    # The current bar is still filling up, so its counterpart stops at the same time of day.
    cut = lambda w, e: (e[0], min(e[1], e[0] + (min(w[1], now) - w[0])))
    compared = [cut(w, e) for w, e in zip(bars, earlier)]

    def units(a: datetime, b: datetime) -> Optional[float]:
        found = [total(s, a, b) for s in plugs.values()]
        return sum(x for x, _ in found) / 1000 if any(h for _, h in found) else None

    def share(ws: List[Tuple[datetime, datetime]]) -> float:
        length = sum((b - a).total_seconds() for a, b in ws) / 3600
        got = max((sum(total(s, a, b)[1] for a, b in ws) for s in plugs.values()), default=0)
        return got / length if length else 0

    now_bars = [(a, min(b, now)) for a, b in bars]
    sums = [units(a, b) for a, b in now_bars]
    whole = sum(u for u in sums if u is not None)
    old = [units(a, b) for a, b in compared]
    fair = share(now_bars) >= COMPLETE and share(compared) >= COMPLETE
    rounded = lambda v, n=3: None if v is None else round(v, n)
    return {
        "range": kind,
        "buckets": [{
            "start": int(w[0].timestamp()),
            "units": rounded(u),
            "watts": rounded(sum(m for m in (mean(s, *n) for s in plugs.values()) if m is not None), 1) if u is not None else None,
            "previous": rounded(units(*e)) if share([e]) >= 0.5 else None,
        } for w, n, u, e in zip(bars, now_bars, sums, earlier)],
        "units": round(whole, 2),
        "previous_units": round(sum(u or 0 for u in old), 2) if fair else None,
        "plugs": {k: round(sum(total(s, a, b)[0] for a, b in now_bars) / 1000, 2) for k, s in plugs.items()},
        "cost": cost_of(whole), "rate": RATE, "currency": CURRENCY,
    }


def air_report(slots: Slots, metric: str, kind: str, now: datetime, tz: ZoneInfo) -> Dict[str, Any]:
    bars = windows(kind, now, tz)
    start = bars[0][0]
    step = {"day": SLOT, "week": timedelta(hours=1), "month": timedelta(hours=6)}[kind]
    points, at = [], start
    while at < now:
        v = mean(slots, at, min(at + step, now))
        points.append((at, None if v is None else round(v, 1)))
        at += step
    known = [p for p in points if p[1] is not None]
    top = max(known, key=lambda p: p[1], default=None)
    low = min(known, key=lambda p: p[1], default=None)

    sums: Dict[int, List[float]] = {}
    for t, v in slots.items():
        if t >= now - timedelta(days=USUAL_DAYS):
            sums.setdefault(t.astimezone(tz).hour, []).append(v)
    typical = [round(sum(sums[h]) / len(sums[h]), 1) if h in sums else None for h in range(24)]
    peak = None
    if all(v is not None for v in typical) and len({t.astimezone(tz).date() for t in slots}) >= 7:
        # The middle of the highest three hours, so one odd hour does not decide it.
        three = [typical[h - 1] + typical[h] + typical[(h + 1) % 24] for h in range(24)]
        if max(three) / 3 >= 1.25 * sum(typical) / 24:
            peak = three.index(max(three))
    average = mean(slots, start, now)
    say = lambda p: None if p is None else {"value": p[1], "at": int(p[0].timestamp())}
    return {
        "metric": metric, "range": kind, "end": int(bars[-1][1].timestamp()),
        "points": [{"at": int(t.timestamp()), "value": v} for t, v in points],
        "average": None if average is None else round(average, 1),
        "highest": say(top), "lowest": say(low), "typical": typical, "peak_hour": peak,
    }


# --- Readings ---

async def _slots(ids: Iterable[str], metric: str, start: datetime, end: datetime) -> Dict[str, Slots]:
    """Half-hour averages. Weighted by time, because unchanged values are stored less often than changing ones."""
    ids = [i for i in ids if i]
    out: Dict[str, Slots] = {i: {} for i in ids}
    if not ids:
        return out
    async with (await get_db_pool()).connection() as conn, conn.cursor() as cur:
        await cur.execute("""
            SELECT device_id, time_bucket('30 minutes', time) AS slot,
                   COALESCE(average(time_weight('LOCF', time, value)), AVG(value)) AS value
            FROM metrics WHERE device_id = ANY(%s) AND metric_name = %s AND time >= %s AND time < %s
            GROUP BY device_id, slot
        """, (ids, metric, start, end))
        for r in await cur.fetchall():
            out[r["device_id"]][r["slot"].astimezone(timezone.utc)] = float(r["value"])
    return out


async def _players(start: datetime, end: datetime) -> List[str]:
    """Every player with readings that day. Not from the live devices: right after a restart they are not there yet."""
    async with (await get_db_pool()).connection() as conn, conn.cursor() as cur:
        await cur.execute("""
            SELECT DISTINCT device_id FROM metrics
            WHERE metric_name = 'state' AND device_id LIKE 'media_player.%%' AND time >= %s AND time < %s
        """, (start, end))
        return sorted(r["device_id"] for r in await cur.fetchall())


async def _on(ids: List[str], start: datetime, end: datetime) -> Dict[str, List[Span]]:
    """When each device was on. Looks a little further back to know the state at the start."""
    ids = [i for i in ids if i]
    if not ids:
        return {}
    async with (await get_db_pool()).connection() as conn, conn.cursor() as cur:
        await cur.execute("""
            SELECT * FROM (
                SELECT device_id, time, value, LAG(value) OVER w AS pv, LAG(time) OVER w AS pt,
                       MAX(time) OVER (PARTITION BY device_id) AS seen
                FROM metrics WHERE metric_name = 'state' AND device_id = ANY(%s) AND time >= %s AND time < %s
                WINDOW w AS (PARTITION BY device_id ORDER BY time)
            ) AS s WHERE pv IS DISTINCT FROM value OR time - pt > INTERVAL '15 minutes' ORDER BY time
        """, (ids, start - SILENCE, end))
        rows = await cur.fetchall()
    out = {}
    for i in ids:
        mine = [r for r in rows if r["device_id"] == i]
        # Readings are minutes apart, so the last one stands until the end of the window.
        seen = end if mine and end - mine[0]["seen"] <= SILENCE else mine[0]["seen"] if mine else None
        out[i] = clip(spans(mine, seen), start, end)
    return out


_kept = Kept()
# How old a chart may be and still be shown while a new one is read. Older than this, the caller waits:
# an app opened in the morning must not be given last night's as current.
OLDEST = 30 * 60
_days: Dict[date, Dict[str, Any]] = {}
_lock = asyncio.Lock()




async def _day(day: date, tz: ZoneInfo, now: datetime) -> Dict[str, Any]:
    """Everything about one day. A finished day never changes, so it is read once."""
    async with _lock:
        if day in _days:
            return _days[day]
        start, end = _midnight(day, tz), _midnight(day + timedelta(days=1), tz)
        players = await _players(start, min(end, now))
        door, dust = roles.sensor("room_door"), roles.sensor(AIR["dust"])
        on = await _on([*roles.lamps(), door, *players], start, min(end, now))
        minute = timedelta(minutes=1)
        found = {
            "start": start, "end": end,
            "lamps": merge([s for i in roles.lamps() for s in on[i]], gap=minute, shortest=minute),
            "door": on.get(door, []),
            "music": merge([s for i in players for s in on[i]], gap=minute, shortest=timedelta(seconds=20)),
            "power": await _slots(roles.energy_plugs(), "power", start, min(end, now)),
            "dust": (await _slots([dust], "state", start, min(end, now))).get(dust, {}),
        }
        if end + timedelta(minutes=10) <= now:
            _days[day] = found
            for old in [d for d in _days if d < now.astimezone(tz).date() - timedelta(days=90)]:
                del _days[old]
        return found


def _heartbeat(d: Dict[str, Any]) -> List[Slots]:
    """What shows that readings were kept: the plugs, or the dust sensor in a home without them."""
    return list(d["power"].values()) or [d["dust"]]


def day_totals(d: Dict[str, Any], until: datetime) -> Dict[str, Optional[float]]:
    start = d["start"]
    known = any(total(s, start, until)[1] for s in _heartbeat(d))
    hours = lambda name: sum((b - a).total_seconds() for a, b in clip(d[name], start, until)) / 3600
    dust = mean(d["dust"], start, until)
    return {
        "units": round(sum(total(s, start, until)[0] for s in d["power"].values()) / 1000, 2) if known and d["power"] else None,
        "dust": None if dust is None else round(dust, 1),
        # A door left open over midnight was opened the day before.
        "door": sum(1 for a, _ in d["door"] if start < a < until) if known else None,
        "lamp_hours": round(hours("lamps"), 4) if known else None,
        "music_hours": round(hours("music"), 4) if known else None,
    }


def usual(days: List[Dict[str, Any]], elapsed: timedelta) -> Dict[str, Any]:
    """Averages over earlier days up to the same time of day, leaving out days that were not recorded."""
    good = [d for d in days if max((recorded(s, d["start"], min(d["end"], d["start"] + elapsed)) for s in _heartbeat(d)), default=0) >= COMPLETE]
    sums = [day_totals(d, min(d["end"], d["start"] + elapsed)) for d in good]
    out: Dict[str, Any] = {"days": len(sums)}
    for k in ("units", "dust", "door", "lamp_hours"):
        v = [s[k] for s in sums if s[k] is not None]
        out[k] = round(sum(v) / len(v), 2) if len(v) >= 3 else None
    return out


# --- What needs a person ---

def attention(states: Dict[str, Any], stuck: Optional[str], backup: Optional[Dict[str, Any]], open_since: Optional[datetime], now: datetime, tz: ZoneInfo) -> List[Dict[str, str]]:
    items: List[Dict[str, str]] = []
    add = lambda id, title, detail: items.append({"id": id, "title": title, "detail": detail})
    attrs = lambda i: (states.get(i) or {}).get("attributes") or {}

    if open_since and now - open_since >= timedelta(minutes=30):
        add("door", "Close the room door", f"It has been open since {open_since.astimezone(tz).strftime('%-I:%M %p').lower()}.")
    if str(attrs(roles.sensor("printer_status")).get("gcode_state", "")).lower() == "finish":
        add("printer", "Take the print out", "It’s done. Clear the plate before the next one.")
    left = attrs(roles.get("air_purifier")).get("filter_life_remaining")
    if isinstance(left, (int, float)) and left <= 5:
        add("filter", "Replace the purifier filter", ("It’s used up." if left <= 0 else f"{int(left)}% is left.") + " Reset the counter after.")
    if stuck:
        add("thermometer", "Check the room thermometer", stuck)
    synced = ((backup or {}).get("gdrive_mirror") or {}).get("last_sync")
    try:
        age = now - datetime.strptime(synced, "%Y-%m-%d %H:%M:%S").replace(tzinfo=tz)
        if age > timedelta(days=2):
            add("backup", "Check the backup", f"Nothing has gone to Google Drive for {age.days} days.")
    except (TypeError, ValueError):
        pass
    return items


async def _stuck_thermometer(now: datetime) -> Optional[str]:
    if not roles.sensor("room_temperature"):
        return None
    async with (await get_db_pool()).connection() as conn, conn.cursor() as cur:
        await cur.execute("""
            SELECT COUNT(DISTINCT value) AS kinds, MAX(value) AS value, MIN(time) AS first FROM metrics
            WHERE device_id = %s AND metric_name = 'state' AND time >= %s
        """, (roles.sensor("room_temperature"), now - timedelta(days=7)))
        r = await cur.fetchone()
    # A real room moves by at least a tenth of a degree in a week.
    if r and r["kinds"] == 1 and now - r["first"] > timedelta(days=6):
        return f"It has shown {r['value']:g}° for a week or more."
    return None


def _backup() -> Optional[Dict[str, Any]]:
    try:
        folder = os.getenv("DATA_DIR") or Path(__file__).resolve().parent.parent / "data"
        return json.loads((Path(folder) / "backup-status.json").read_text())
    except (OSError, ValueError):
        return None


# --- Endpoints ---

def _period(kind: str, tz: ZoneInfo) -> str:
    """The bar that is filling up: its hour or its date. A report from before it began is not kept on."""
    return datetime.now(tz).strftime("%Y-%m-%d %H" if kind == "day" else "%Y-%m-%d")

# energy() and air() are also what a spoken question reads (core/live.py), so on their own they give nothing
# older than a minute. Only the pages, which are looked at again, take an older one while a new one is read.
FRESH = 60


@router.get("/energy")
async def energy_page(range: Range = "week"):
    return await energy(range, oldest=OLDEST)


async def energy(range: Range = "week", oldest: float = FRESH):
    tz = _tz()

    async def make():
        now = datetime.now(timezone.utc)
        first = before(range, windows(range, now, tz)[0], tz)[0]
        plugs = await _slots(roles.energy_plugs(), "power", first, now)
        # a month is a few hundred milliseconds of adding up: in a thread, so nothing else waits for it
        return await asyncio.to_thread(energy_report, plugs, range, now, tz)
    return await _kept.get(("energy", range, _period(range, tz)), make, FRESH, oldest)


@router.get("/air")
async def air_page(metric: Literal["dust", "temperature", "humidity"] = "dust", range: Range = "week"):
    return await air(metric, range, oldest=OLDEST)


async def air(metric: str = "dust", range: Range = "week", oldest: float = FRESH):
    tz = _tz()

    async def make():
        now = datetime.now(timezone.utc)
        first = min(windows(range, now, tz)[0][0], now - timedelta(days=USUAL_DAYS))
        eid = roles.sensor(AIR[metric])
        slots = (await _slots([eid], "state", first, now)).get(eid, {})
        return await asyncio.to_thread(air_report, slots, metric, range, now, tz)
    return await _kept.get(("air", metric, range, _period(range, tz)), make, FRESH, oldest)


@router.get("/day")
async def day_page(date: Optional[date] = None):
    return await one_day(date, oldest=OLDEST)


async def one_day(date: Optional[date] = None, oldest: float = 30):
    tz, now = _tz(), datetime.now(timezone.utc)
    today = now.astimezone(tz).date()
    day = date or today
    if day > today:
        raise HTTPException(status_code=400, detail="That day has not happened yet")

    async def make():
        now = datetime.now(timezone.utc)        # a renewal comes after the request that asked for it
        d = await _day(day, tz, now)
        until = min(d["end"], now)
        earlier = [await _day(day - timedelta(days=i), tz, now) for i in range(1, USUAL_DAYS + 1)]
        pairs = lambda name: [[int(a.timestamp()), int(b.timestamp())] for a, b in d[name]]
        dust, at = [], d["start"]
        while at < until:
            v = mean(d["dust"], at, min(at + SLOT, until))
            dust.append(None if v is None else round(v, 1))
            at += SLOT
        return {"date": day.isoformat(), "start": int(d["start"].timestamp()), "end": int(d["end"].timestamp()), "until": int(until.timestamp()),
                "lamps": pairs("lamps"), "door": pairs("door"), "music": pairs("music"), "dust": dust,
                "totals": day_totals(d, until), "usual": usual(earlier, until - d["start"])}
    return await _kept.get(("day", day, day == today), make, 30, oldest)


async def thermometer(oldest: float = 2 * 3600) -> Optional[str]:
    """The one part of "needs a person" that reads a week of readings."""
    return await _kept.get("thermometer", lambda: _stuck_thermometer(datetime.now(timezone.utc)), 1800, oldest)


@router.get("/attention")
async def needs_attention():
    tz, now = _tz(), datetime.now(timezone.utc)
    states = state_bus.get_all_states()
    stuck = await thermometer()
    since, door = None, roles.sensor("room_door")
    if (states.get(door) or {}).get("state") == "on":
        open_now = (await _on([door], now - timedelta(days=1), now))[door]
        if open_now and now - open_now[-1][1] <= SILENCE:
            since = open_now[-1][0]
    return {"items": attention(states, stuck, _backup(), since, now, tz)}


async def warm() -> None:
    """Read the last two weeks in the background, so the first look at Today is not slow."""
    try:
        tz, now = _tz(), datetime.now(timezone.utc)
        for i in range(1, USUAL_DAYS + 2):
            await _day(now.astimezone(tz).date() - timedelta(days=i), tz, now)
    except Exception as e:
        logger.warning("Could not prepare the day history: %s", e)
