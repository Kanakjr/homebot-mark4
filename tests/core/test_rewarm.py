"""The loop that keeps what the pages open with ready. Pretend readings, Spotify, Cinema and database."""
import asyncio
import types

import httpx
import pytest
from fastapi import FastAPI, HTTPException

from core import home_check, rewarm
from core import routes_cinema as c
from core import routes_history as h
from core import routes_music as m

web = FastAPI()
for r in (c.router, m.router, h.router):
    web.include_router(r)


@pytest.fixture
def clock(monkeypatch):
    """Time that passes only when the loop sleeps. run(jobs, seconds) lets the loop go for that long."""
    now, hour = [0.0], ["10"]
    real = asyncio.sleep

    class Done(BaseException):
        pass

    until = [0.0]

    async def sleep(seconds):
        now[0] += seconds
        for _ in range(20):
            await real(0)
        if now[0] >= until[0]:
            raise Done

    # only the loop's own clock: the event loop's timers stay real
    monkeypatch.setattr(rewarm, "time", types.SimpleNamespace(monotonic=lambda: now[0]))
    monkeypatch.setattr(rewarm, "asyncio", types.SimpleNamespace(sleep=sleep, wait_for=asyncio.wait_for))
    monkeypatch.setattr(rewarm, "_hour", lambda: hour[0])

    async def run(todo, seconds):
        until[0] = now[0] + seconds
        with pytest.raises(Done):
            await rewarm.run(todo)

    run.now, run.hour = now, hour
    return run


def reader(log, name, clock, fail=()):
    async def read():
        log.append((name, round(clock.now[0])))
        if len([x for x in log if x[0] == name]) in fail:
            raise RuntimeError("down")
    return read


def test_one_at_a_time_with_a_pause_and_again_before_it_is_old(clock):
    log = []
    todo = [rewarm.Job(n, 600, reader(log, n, clock)) for n in "abc"]
    asyncio.run(clock(todo, 1300))
    assert [x for x in log if x[1] < 60] == [("a", 0), ("b", 3), ("c", 6)]
    times = [t for n, t in log if n == "a"]
    assert len(times) == 3 and all(600 <= b - a <= 620 for a, b in zip(times, times[1:]))


def test_a_failure_is_tried_again_soon_and_stops_nothing(clock):
    log = []
    todo = [rewarm.Job("down", 600, reader(log, "down", clock, fail=(1, 2, 3))), rewarm.Job("fine", 600, reader(log, "fine", clock))]
    asyncio.run(clock(todo, 300))
    down = [t for n, t in log if n == "down"]
    assert len(down) == 4 and down[1] - down[0] < down[2] - down[1] < down[3] - down[2] < 60
    assert [n for n, _ in log].count("fine") == 1


def test_a_new_hour_reads_what_is_filed_by_the_hour_at_once(clock, monkeypatch):
    log = []
    todo = [rewarm.Job("chart", 600, reader(log, "chart", clock), hourly=True), rewarm.Job("music", 600, reader(log, "music", clock))]

    async def go():
        async def turn():
            clock.hour[0] = "11"

        # the hour turns between two rounds
        todo.append(rewarm.Job("turn", 10_000, turn, after=60))
        await clock(todo, 120)

    asyncio.run(go())
    assert [n for n, _ in log].count("chart") == 2 and [n for n, _ in log].count("music") == 1


def test_one_that_hangs_does_not_stop_the_rest(clock, monkeypatch):
    log = []
    monkeypatch.setattr(rewarm, "LIMIT_S", 0.05)

    async def hang():
        await asyncio.Event().wait()
    asyncio.run(clock([rewarm.Job("hang", 600, hang), rewarm.Job("next", 600, reader(log, "next", clock))], 20))
    assert [n for n, _ in log] == ["next"]


def test_after_a_round_every_page_answers_without_reading(monkeypatch, tmp_path):
    reads, gate = [], []

    def note(name, value):
        async def read(*a, **k):
            reads.append(name)
            if gate:
                await gate[0].wait()
            return value
        return read

    script = tmp_path / "home_check.py"
    script.write_text("")
    monkeypatch.setenv("HOME_CHECK_SCRIPT", str(script))
    monkeypatch.setenv("CINEMA_MCP_TOKEN", "test")
    monkeypatch.setattr(home_check, "_run", note("check", {"state": "ok", "checked": "now"}))
    monkeypatch.setattr(home_check, "_failed", None)
    monkeypatch.setattr(c, "ask", note("cinema", {"titles": []}))
    monkeypatch.setattr(m, "spotify", lambda: None)
    monkeypatch.setattr(m, "crates", note("crates", {"crates": []}))
    monkeypatch.setattr(m, "hours", note("hours", {}))
    monkeypatch.setattr(h, "_slots", note("slots", {}))
    monkeypatch.setattr(h, "_day", note("day", {"start": h.datetime(2026, 12, 1, tzinfo=h.timezone.utc), "end": h.datetime(2026, 12, 2, tzinfo=h.timezone.utc),
                                                "lamps": [], "door": [], "music": [], "power": {}, "dust": {}}))
    monkeypatch.setattr(h, "_stuck_thermometer", note("thermometer", None))
    monkeypatch.setattr(h, "_on", note("door", {h.roles.sensor("room_door"): []}))
    for kept in (h._kept, c.kept, m._kept, home_check._kept):
        kept.clear()

    async def go():
        for job in rewarm.jobs():
            await job.read()
        reads.clear()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=web), base_url="http://test") as web_:
            for path in ("history/day", "history/energy", "history/energy?range=day", "history/air", "history/air?range=day",
                         "history/attention", "cinema/home", "cinema/titles", "cinema/titles?mood=all", "music"):
                assert (await web_.get(f"/api/{path}")).status_code == 200, path
        assert (await home_check.report(oldest=home_check.OLDEST_S))["checked"] == "now"
        assert [r for r in reads if r != "door"] == []       # the door is looked at live

        # ten minutes on (hours, for music), each job reads again and is not done until it has: one at a time
        for kept, older in ((h._kept, 660), (c.kept, 660), (home_check._kept, 660), (m._kept, 2 * 3600)):
            for key, (at, value) in list(kept.values.items()):
                kept.values[key] = (at - (1900 if key == "thermometer" else older), value)
        for job in rewarm.jobs():
            gate[:] = [asyncio.Event()]
            task = asyncio.create_task(job.read())
            for _ in range(50):
                await asyncio.sleep(0)
            assert not task.done(), job.name
            gate[0].set()
            await asyncio.wait_for(task, 2)

    asyncio.run(go())


def test_music_waits_for_spotify_and_cinema_is_left_alone_without_a_key(monkeypatch):
    def not_yet():
        raise HTTPException(503, "not yet")
    monkeypatch.setattr(m, "spotify", not_yet)
    monkeypatch.delenv("CINEMA_MCP_TOKEN", raising=False)
    monkeypatch.setattr(c, "ask", None)             # would fail if called

    async def go():
        with pytest.raises(HTTPException):
            await m.renew_shelves()
        await c.renew_home()
        await c.renew_titles()

    asyncio.run(go())


@pytest.mark.parametrize("state, again", [("failed", True), ("ok", False), ("not_set_up", False)])
def test_a_failed_home_check_is_tried_again_soon(clock, monkeypatch, state, again):
    runs = []

    async def report():
        runs.append(1)
        return {"state": state}
    monkeypatch.setattr(home_check, "report", report)
    job = next(j for j in rewarm.jobs() if j.name == "home check")
    asyncio.run(clock([rewarm.Job(job.name, job.every, job.read)], 60))
    assert (len(runs) > 1) is again
