"""History arithmetic: days, comparisons, gaps and reminders. No database."""

import asyncio
import inspect
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from core import routes_history as h

IST = ZoneInfo("Asia/Kolkata")
NOW = datetime(2026, 3, 10, 18, 15, tzinfo=IST).astimezone(timezone.utc)


def slots(start, end, value=100.0):
    out, t = {}, start
    while t < end:
        out[t] = value(t) if callable(value) else value
        t += h.SLOT
    return out


def at(*a):
    return datetime(2026, 3, *a, tzinfo=IST).astimezone(timezone.utc)


def rows(*items):
    out, pv, pt = [], None, None
    for t, v in items:
        if pv != v or t - pt > h.SILENCE:
            out.append({"time": t, "value": v, "pv": pv, "pt": pt})
        pv, pt = v, t
    return out, pt


def test_days_follow_the_local_clock():
    w = h.windows("week", NOW, IST)
    assert len(w) == 7 and w[-1][0] == at(10) and w[0][0] == at(4)
    d = h.windows("day", NOW, IST)
    assert len(d) == 24 and d[-1] == (at(10, 18), at(10, 19))
    assert len(h.windows("month", NOW, IST)) == 30


def test_energy_counts_measured_hours_only(monkeypatch):
    monkeypatch.setattr(h, "RATE", 7.5)
    monkeypatch.setattr(h, "CURRENCY", "INR")
    r = h.energy_report({"switch.desk": slots(at(1), NOW), "switch.workstation": {}}, "week", NOW, IST)
    assert r["buckets"][0]["units"] == pytest.approx(2.4)              # 100 W for 24 hours
    assert r["buckets"][-1]["units"] == pytest.approx(1.825)           # today, only until 18:15
    assert r["buckets"][-1]["watts"] == 100
    assert r["cost"] == pytest.approx(r["units"] * h.RATE, abs=0.05) and r["currency"] == "INR"


def test_comparison_stops_at_the_same_time_of_day():
    first = h.before("week", h.windows("week", NOW, IST)[0], IST)[0]
    r = h.energy_report({"switch.desk": slots(first, NOW)}, "week", NOW, IST)
    assert r["previous_units"] == r["units"]                            # equal use, so no false "less than last week"
    assert r["buckets"][-1]["previous"] == pytest.approx(2.4)           # the ghost bar still shows the whole day


def test_no_comparison_with_a_period_that_was_not_recorded():
    r = h.energy_report({"switch.desk": slots(at(3), NOW)}, "week", NOW, IST)
    assert r["previous_units"] is None
    assert r["buckets"][0]["previous"] is None
    empty = h.energy_report({"switch.desk": {}}, "week", NOW, IST)
    assert empty["units"] == 0 and all(b["units"] is None for b in empty["buckets"])


def test_spans_end_when_readings_stop():
    m = timedelta(minutes=5)
    r, seen = rows((at(9, 10), 0), (at(9, 10) + m, 1), (at(9, 10) + 2 * m, 1), (at(9, 14), 1), (at(9, 14) + m, 0), (at(9, 20), 1), (at(9, 20) + m, 1))
    assert h.spans(r, seen) == [(at(9, 10) + m, at(9, 10) + 2 * m), (at(9, 14), at(9, 14) + m), (at(9, 20), at(9, 20) + m)]


def test_merge_and_clip():
    s = timedelta(seconds=1)
    got = h.merge([(at(9, 1), at(9, 2)), (at(9, 2) + 30 * s, at(9, 3)), (at(9, 5), at(9, 5) + 5 * s)], gap=60 * s, shortest=60 * s)
    assert got == [(at(9, 1), at(9, 3))]
    assert h.clip(got, at(9, 2), at(9, 9)) == [(at(9, 2), at(9, 3))]


def day(d, watts=100.0, doors=()):
    start = at(d)
    return {"start": start, "end": start + timedelta(days=1), "lamps": [(start + timedelta(hours=1), start + timedelta(hours=3))], "music": [],
            "door": [(start + timedelta(hours=x), start + timedelta(hours=x, minutes=1)) for x in doors],
            "power": {"switch.desk": slots(start, start + timedelta(days=1), watts) if watts else {}}, "dust": slots(start, start + timedelta(days=1), 10.0)}


def test_usual_uses_the_same_part_of_each_day_and_skips_unrecorded_ones():
    days = [day(d, doors=(2, 20)) for d in (5, 6, 7)] + [day(8, watts=0)]
    u = h.usual(days, timedelta(hours=12))
    assert u["days"] == 3 and u["door"] == 1 and u["units"] == pytest.approx(1.2) and u["lamp_hours"] == 2
    assert h.usual(days[:2], timedelta(hours=12))["units"] is None      # two days are not a habit
    assert h.day_totals(day(8, watts=0), at(9))["door"] is None         # not recorded is not "never opened"


def test_air_finds_the_dusty_hour_only_when_there_is_one():
    dusty = slots(at(1), NOW, lambda t: 30.0 if 10 <= t.astimezone(IST).hour <= 12 else 8.0)
    r = h.air_report(dusty, "dust", "week", NOW, IST)
    assert r["peak_hour"] == 11 and r["highest"]["value"] == 30 and len(r["typical"]) == 24
    assert h.air_report(slots(at(1), NOW, 8.0), "dust", "week", NOW, IST)["peak_hour"] is None
    gap = {t: v for t, v in dusty.items() if t.astimezone(IST).date() != date(2026, 3, 8)}
    assert sum(p["value"] is None for p in h.air_report(gap, "dust", "week", NOW, IST)["points"]) == 24


def test_attention():
    states = {"fan.air_purifier": {"attributes": {"filter_life_remaining": 0}}, "sensor.printer_status": {"attributes": {"gcode_state": "FINISH"}}}
    old = {"gdrive_mirror": {"last_sync": "2026-03-05 10:00:00"}}
    got = h.attention(states, "It has shown 27° for a week or more.", old, NOW - timedelta(hours=1), NOW, IST)
    assert [i["id"] for i in got] == ["door", "printer", "filter", "thermometer", "backup"]
    assert "5:15 pm" in got[0]["detail"] and "5 days" in got[-1]["detail"]
    assert h.attention({"fan.air_purifier": {"attributes": {"filter_life_remaining": 80}}}, None, {"gdrive_mirror": {"last_sync": "2026-03-10 09:00:00"}}, NOW - timedelta(minutes=5), NOW, IST) == []


def test_a_finished_day_keeps_its_music_before_any_device_is_known(monkeypatch):
    """Days are read right after a restart and kept, so they must not depend on the live devices."""
    async def players(start, end):
        return ["media_player.spotify"]

    async def on(ids, start, end):
        return {i: [(at(9, 19), at(9, 20))] if i == "media_player.spotify" else [] for i in ids}

    async def slots_(ids, metric, start, end):
        return {i: {} for i in ids}

    monkeypatch.setattr(h.state_bus, "get_all_states", lambda: {})
    monkeypatch.setattr(h, "_players", players)
    monkeypatch.setattr(h, "_on", on)
    monkeypatch.setattr(h, "_slots", slots_)
    monkeypatch.setattr(h, "_days", {})
    monkeypatch.setattr(h, "_lock", asyncio.Lock())
    assert asyncio.run(h._day(date(2026, 3, 9), IST, NOW))["music"] == [(at(9, 19), at(9, 20))]


def test_energy_reads_only_the_live_power_value():
    import core.server as server
    for f in (server.get_energy, server.get_analytics, server.get_reports_summary):
        assert "power_w'" not in inspect.getsource(f)
