"""Activity counts built day by day must equal one LAG() over the whole window. No real database."""

import asyncio
import random
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import pytest

from core import activity_counts as ac

NOW = datetime(2026, 1, 20, 14, 37, tzinfo=timezone.utc)


def _rows():
    random.seed(1)
    rows = []
    for device in ("light.a", "light.b", "sensor.c", "switch.d"):
        t, value = NOW - timedelta(days=12), 0.0
        while t < NOW:
            t += timedelta(minutes=random.randint(5, 2000 if device == "switch.d" else 300))
            value = float(random.randint(0, 2))
            if t < NOW:
                rows.append((t, device, value))
    return sorted(rows)


def _expected(rows, hours):
    """The single-query version, in Python."""
    previous, counts = {}, {}
    for t, device, value in rows:
        if t < NOW - timedelta(hours=hours):
            continue
        key = (t.date().isoformat(), device.split(".")[0])
        counts[key] = counts.get(key, 0) + (device in previous and previous[device] != value)
        previous[device] = value
    return [{"day": d, "domain": k, "events": n} for (d, k), n in sorted(counts.items())]


@pytest.fixture
def db(monkeypatch, tmp_path):
    rows, queries = _rows(), []

    class Cursor:
        async def execute(self, _query, params):
            queries.append(params)
            start, end = params
            days = {}
            for t, device, value in rows:
                if start <= t < end:
                    bucket = t.replace(hour=0, minute=0, second=0, microsecond=0)
                    days.setdefault((bucket, device), []).append(value)
            self.result = [
                {"bucket": b, "day": b.date().isoformat(), "device_id": d,
                 "changes": sum(x != y for x, y in zip(v, v[1:])), "first_value": v[0], "last_value": v[-1]}
                for (b, d), v in days.items()]

        async def fetchall(self):
            return self.result

    def ctx(value):
        @asynccontextmanager
        async def manager():
            yield value
        return manager

    async def pool():
        return type("Pool", (), {"connection": staticmethod(ctx(type("Conn", (), {"cursor": staticmethod(ctx(Cursor()))})()))})()

    monkeypatch.setattr(ac, "get_db_pool", pool)
    monkeypatch.setattr(ac, "_CACHE_FILE", str(tmp_path / "days.json"))
    monkeypatch.setattr(ac, "_days", None)
    monkeypatch.setattr(ac, "_lock", asyncio.Lock())
    return rows, queries


def _get(hours):
    return asyncio.run(ac.activity_events(hours, now=NOW))


@pytest.mark.parametrize("hours", [1, 24, 37, 168, 240, 720])
def test_equals_one_pass_over_the_window(db, hours):
    rows, _ = db
    assert _get(hours) == _expected(rows, hours)
    assert _get(hours) == _expected(rows, hours)    # and again from the cache


def test_finished_days_are_read_once_even_after_a_restart(db, monkeypatch):
    rows, queries = db
    _get(168)
    queries.clear()
    monkeypatch.setattr(ac, "_days", None)          # restart: only the file is left
    assert _get(168) == _expected(rows, 168)
    assert len(queries) == 2                        # partial first day and today
