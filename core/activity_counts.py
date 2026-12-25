"""Daily counts of state changes per domain, without rescanning 30 days of raw rows.

A finished day never changes, so it is summarised once and kept (in memory and in
DATA_DIR/activity_days.json). Each request reads only the partial day at the start of
the window, today, and any day not summarised yet. Per device a day keeps the changes
inside it plus its first and last value, which is enough to count the changes between
days exactly as one LAG() over the whole window would.
"""

import asyncio
import json
import logging
import os
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from core.db import get_db_pool

logger = logging.getLogger("homebot.activity")

DAY = timedelta(days=1)
_SETTLE = timedelta(minutes=10)     # a day is final once queued rows have been flushed
_KEEP_DAYS = 90
_FORMAT = 1
_CACHE_FILE = os.path.join(
    os.getenv("DATA_DIR", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")),
    "activity_days.json",
)

# {utc_midnight_iso: {"label": "YYYY-MM-DD", "devices": {device_id: [changes, first, last]}}}
_days: Optional[Dict[str, Dict[str, Any]]] = None
_lock = asyncio.Lock()

# The buckets and labels are the same expressions the single-query version used.
_QUERY = """
    SELECT bucket, bucket::date::text AS day, device_id,
           COUNT(*) FILTER (WHERE value <> previous) AS changes,
           first(value, time) AS first_value, last(value, time) AS last_value
    FROM (
        SELECT time_bucket('1 day', time) AS bucket, time, device_id, value,
               LAG(value) OVER (PARTITION BY device_id, time_bucket('1 day', time) ORDER BY time) AS previous
        FROM metrics
        WHERE metric_name = 'state' AND time >= %s AND time < %s
    ) AS samples
    GROUP BY bucket, device_id;
"""


def _midnight(moment: datetime) -> datetime:
    return moment.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)


def _load() -> Dict[str, Dict[str, Any]]:
    try:
        with open(_CACHE_FILE, encoding="utf-8") as f:
            data = json.load(f)
        if data.get("format") == _FORMAT:
            return data["days"]
    except FileNotFoundError:
        pass
    except Exception as e:
        logger.warning("Ignoring unreadable %s: %s", _CACHE_FILE, e)
    return {}


def _save(days: Dict[str, Dict[str, Any]]) -> None:
    try:
        os.makedirs(os.path.dirname(_CACHE_FILE), exist_ok=True)
        with open(_CACHE_FILE + ".tmp", "w", encoding="utf-8") as f:
            json.dump({"format": _FORMAT, "days": days}, f)
        os.replace(_CACHE_FILE + ".tmp", _CACHE_FILE)
    except Exception as e:
        logger.warning("Could not save %s: %s", _CACHE_FILE, e)


async def _summarise(cur, start: datetime, end: datetime) -> Dict[str, Dict[str, Any]]:
    await cur.execute(_QUERY, (start, end))
    out: Dict[str, Dict[str, Any]] = {}
    for r in await cur.fetchall():
        key = _midnight(r["bucket"]).isoformat()
        day = out.setdefault(key, {"label": r["day"], "devices": {}})
        day["devices"][r["device_id"]] = [int(r["changes"]), float(r["first_value"]), float(r["last_value"])]
    return out


def _stitch(days: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Per (day, domain) change counts from consecutive day summaries, oldest first."""
    previous: Dict[str, float] = {}
    rows = []
    for day in days:
        counts: Dict[str, int] = {}
        for device, (changes, first_value, last_value) in day["devices"].items():
            if device in previous and previous[device] != first_value:
                changes += 1
            previous[device] = last_value
            domain = device.split(".")[0]
            counts[domain] = counts.get(domain, 0) + changes
        rows += [{"day": day["label"], "domain": d, "events": n} for d, n in sorted(counts.items())]
    return rows


async def activity_events(hours: int, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """State changes per UTC day and domain over the last `hours`."""
    global _days
    now = now or datetime.now(timezone.utc)
    since = now - timedelta(hours=hours)
    first_full = _midnight(since)
    if first_full < since:
        first_full += DAY

    async with _lock:
        if _days is None:
            _days = _load()
        finished = []
        day = first_full
        while day + DAY + _SETTLE <= now:
            finished.append(day)
            day += DAY

        pool = await get_db_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                # One day per query: a failure or restart keeps the days already done.
                added = False
                for start in finished:
                    key = start.isoformat()
                    if key not in _days:
                        found = await _summarise(cur, start, start + DAY)
                        _days[key] = found.get(key, {"label": start.date().isoformat(), "devices": {}})
                        added = True
                        _save(_days)
                head = await _summarise(cur, since, min(first_full, now))
                tail_start = finished[-1] + DAY if finished else max(first_full, since)
                tail = await _summarise(cur, tail_start, now + timedelta(minutes=1)) if tail_start <= now else {}

        cutoff = (_midnight(now) - _KEEP_DAYS * DAY).isoformat()
        if added and any(k < cutoff for k in _days):
            _days = {k: v for k, v in _days.items() if k >= cutoff}
            _save(_days)

        ordered = [head[k] for k in sorted(head)]
        ordered += [_days[d.isoformat()] for d in finished]
        ordered += [tail[k] for k in sorted(tail)]
    return _stitch(ordered)


async def warm(hours: int = 720) -> None:
    """Summarise the report's window in the background, so no page load pays for it."""
    try:
        await activity_events(hours)
    except Exception as e:
        logger.warning("Could not prepare activity counts: %s", e)
