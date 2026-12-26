"""Slow answers are handed out as they were and renewed behind the request. Pretend Spotify, Cinema and database."""
import asyncio
import json
import time

import httpx
import pytest
from fastapi import FastAPI, HTTPException

from core import home_check
from core import routes_cinema as c
from core import routes_history as h
from core import routes_music as m
from core.toolbox import cinema as tool

web = FastAPI()
for r in (c.router, m.router, h.router):
    web.include_router(r)


def client():
    # one event loop for the whole test, as in the server, so what runs behind a request lives on
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=web), base_url="http://test")


async def settle():
    for _ in range(50):
        await asyncio.sleep(0)


def age(kept, seconds):
    for key, (at, value) in list(kept.values.items()):
        kept.values[key] = (at - seconds, value)


class Source:
    """Something slow to read. Each read gives the next number; hold() makes reads wait, fail makes them raise."""

    def __init__(self):
        self.reads, self.fail = 0, False
        self.gate = asyncio.Event()
        self.gate.set()

    def hold(self):
        self.gate.clear()

    async def read(self):
        self.reads += 1
        n = self.reads
        await self.gate.wait()
        if self.fail:
            raise RuntimeError("no")
        return n


def test_old_at_once_renewed_once_and_kept_when_renewing_fails():
    from core.kept import Kept

    async def go():
        kept, src = Kept(), Source()
        get = lambda: kept.get("k", src.read, fresh=10, oldest=100)
        assert await get() == 1 and await get() == 1 and src.reads == 1
        age(kept, 20)
        src.hold()
        assert [await asyncio.wait_for(get(), 1), await asyncio.wait_for(get(), 1)] == [1, 1]      # nobody waits
        await settle()
        assert src.reads == 2                           # and only one renewal runs
        src.gate.set()
        await settle()
        assert await get() == 2
        age(kept, 20)
        src.fail = True
        assert await get() == 2
        await settle()
        assert await get() == 2
        await settle()
        assert src.reads == 3                           # not tried again at once
        age(kept, 200)
        with pytest.raises(RuntimeError):               # too old to pass as current
            await get()

    asyncio.run(go())


def test_music_does_not_wait_for_old_shelves(monkeypatch):
    async def go():
        src = Source()

        async def crates():
            return {"crates": await src.read()}

        async def hours():
            return {}
        monkeypatch.setattr(m, "crates", crates)
        monkeypatch.setattr(m, "hours", hours)
        m._kept.clear()
        async with client() as web_:
            assert (await web_.get("/api/music")).json()["crates"] == 1
            age(m._kept, 2 * 3600)
            src.hold()
            assert (await asyncio.wait_for(web_.get("/api/music"), 1)).json()["crates"] == 1
            src.gate.set()
            await settle()
            assert (await web_.get("/api/music")).json()["crates"] == 2
            age(m._kept, 25 * 3600)                     # more than a day: made again first
            assert (await web_.get("/api/music")).json()["crates"] == 3

    asyncio.run(go())


@pytest.mark.parametrize("path, report", [("/api/history/energy", "energy_report"), ("/api/history/air", "air_report")])
def test_charts_are_shown_as_they_were_for_half_an_hour_only(monkeypatch, path, report):
    async def go():
        src = Source()

        async def slots(ids, metric, start, end):
            await src.read()
            return {i: {} for i in ids}
        monkeypatch.setattr(h, "_slots", slots)
        monkeypatch.setattr(h, report, lambda *a: {"n": src.reads})
        monkeypatch.setattr(h, "_period", lambda kind, tz: "now")
        h._kept.clear()
        async with client() as web_:
            assert (await web_.get(path)).json() == {"n": 1}
            age(h._kept, 10 * 60)
            src.hold()
            assert (await asyncio.wait_for(web_.get(path), 1)).json() == {"n": 1}
            src.gate.set()
            await settle()
            age(h._kept, 31 * 60)
            assert (await web_.get(path)).json() == {"n": 3}
            monkeypatch.setattr(h, "_period", lambda kind, tz: "next")      # a new day has begun
            assert (await web_.get(path)).json() == {"n": 4}

    asyncio.run(go())


def test_home_check_pages_get_the_last_one_at_once_but_a_spoken_check_waits(monkeypatch, tmp_path):
    script = tmp_path / "home_check.py"
    script.write_text("")
    monkeypatch.setenv("HOME_CHECK_SCRIPT", str(script))

    async def go():
        src = Source()

        async def run(path):
            return {"state": "ok", "checked": str(await src.read())}
        monkeypatch.setattr(home_check, "_run", run)
        monkeypatch.setattr(home_check, "_failed", None)
        home_check._kept.clear()
        page = lambda: home_check.report(oldest=home_check.OLDEST_S)
        assert (await page())["checked"] == "1"
        age(home_check._kept, 600)
        src.hold()
        assert (await asyncio.wait_for(page(), 1))["checked"] == "1"
        src.gate.set()
        await settle()
        assert (await page())["checked"] == "2"
        age(home_check._kept, 600)
        assert (await home_check.report())["checked"] == "3"       # morning brief and "home check" wait
        age(home_check._kept, 600)
        src.fail = True
        assert (await page())["checked"] == "3"                    # a failed renewal keeps the last good one
        await settle()
        assert (await page())["checked"] == "3" and src.reads == 4
        age(home_check._kept, home_check.OLDEST_S)
        assert (await page())["state"] == "failed"

    asyncio.run(go())


@pytest.fixture
def cinema(monkeypatch):
    class Fake:
        def __init__(self):
            self.asked, self.version, self.gate = [], 1, None

        async def ask(self, do, **args):
            self.asked.append(do)
            version = self.version
            if self.gate and do == "home":
                await self.gate.wait()
            if do in ("save", "dismiss", "play", "control"):
                self.version += 1
            return {"v": version}
    fake = Fake()
    monkeypatch.setattr(c, "ask", fake.ask)
    c.kept.clear()
    return fake


def test_cinema_shelves_are_kept_but_not_screens_or_search(cinema):
    async def go():
        async with client() as web_:
            for path in ("home", "titles", "titles?mood=saved", "screens", "titles?q=dune"):
                await web_.get(f"/api/cinema/{path}")
                await web_.get(f"/api/cinema/{path}")
        assert cinema.asked == ["home", "foryou", "saved", "screens", "screens", "search", "search"]

    asyncio.run(go())


@pytest.mark.parametrize("path, body", [("save", {"id": "tt1", "type": "movie"}), ("dismiss", {"id": "tt1", "type": "movie"}),
                                        ("play", {"id": "tt1", "type": "movie", "screen": "tv"}),
                                        ("control", {"screen": "tv", "action": "stop"})])
def test_a_change_is_never_followed_by_what_was_there_before(cinema, path, body):
    async def go():
        async with client() as web_:
            home = lambda: asyncio.wait_for(web_.get("/api/cinema/home"), 1)
            assert (await home()).json() == {"v": 1}
            age(c.kept, 60)
            before = cinema.gate = asyncio.Event()
            await home()                        # a renewal starts, and reads Cinema as it is before the change
            await settle()
            cinema.gate = None
            await web_.post(f"/api/cinema/{path}", json=body)
            assert (await home()).json() == {"v": 2}
            before.set()                        # the old renewal comes back last
            await settle()
            assert (await home()).json() == {"v": 2}

    asyncio.run(go())


def test_a_request_after_a_change_does_not_join_a_renewal_from_before_it(cinema):
    async def go():
        async with client() as web_:
            home = lambda: asyncio.wait_for(web_.get("/api/cinema/home"), 1)
            await home()
            age(c.kept, 60)
            before = cinema.gate = asyncio.Event()
            await home()
            await settle()
            cinema.gate = None
            await web_.post("/api/cinema/dismiss", json={"id": "tt1", "type": "movie"})
            assert (await home()).json() == {"v": 2}       # not held up by, or given, the old one
            before.set()

    asyncio.run(go())


def test_a_save_by_voice_clears_the_shelves_too(cinema, monkeypatch):
    async def go():
        async def mcp(name, **args):
            return "Saved."
        monkeypatch.setattr(tool, "mcp", mcp)
        async with client() as web_:
            await web_.get("/api/cinema/home")
            await tool.cinema_get("save", "tt1")
            await web_.get("/api/cinema/home")
        assert cinema.asked == ["home", "home"]

    asyncio.run(go())


def test_the_server_warms_the_pages_without_waiting_for_them(monkeypatch):
    from core import server

    async def go():
        started, stopped = [], []

        def slow(name):
            async def warm(*a):
                started.append(name)
                try:
                    await asyncio.Event().wait()
                finally:
                    stopped.append(name)
            return warm

        async def nothing(*a, **k):
            pass
        for name in ("get_db_pool", "close_db_pool", "start_telegram_bot", "stop_telegram_bot", "warm_activity_counts", "warm_history"):
            monkeypatch.setattr(server, name, nothing)
        monkeypatch.setattr(server.plugin_manager, "register", lambda p: None)
        monkeypatch.setattr(server.plugin_manager, "start", nothing)
        monkeypatch.setattr(server.plugin_manager, "stop", nothing)
        monkeypatch.setattr(server.routines, "start", lambda: None)
        monkeypatch.setattr(server.routines, "stop", lambda: None)
        monkeypatch.setattr(server, "start_proactive_monitor", lambda: None)
        monkeypatch.setattr(server, "stop_proactive_monitor", lambda: None)
        monkeypatch.setattr(server, "GO2RTC_BIN", "/nonexistent")
        monkeypatch.setattr(server, "HOMEBOT_API_KEY", "test-key")
        monkeypatch.setattr(server.rewarm, "run", slow("pages"))
        monkeypatch.setattr(server.watchdog, "start", lambda: started.append("watchdog"))
        monkeypatch.setattr(server.watchdog, "stop", lambda task: stopped.append("watchdog"))
        monkeypatch.setattr(server.plugin_loader, "load", lambda manager: None)
        monkeypatch.setattr(server, "state_bus", type("Bus", (), {"aliases": {}, "get_state": lambda self, e: None})())
        async with server.lifespan(server.app):
            await settle()
            assert sorted(started) == ["pages", "watchdog"]
        await settle()
        assert stopped == ["watchdog", "pages"]          # the watchdog is disarmed first

    asyncio.run(go())


@pytest.mark.parametrize("path, report, ask", [("/api/history/energy", "energy_report", lambda: h.energy("week")),
                                               ("/api/history/air", "air_report", lambda: h.air("dust", "week"))])
def test_a_spoken_question_waits_where_the_page_does_not(monkeypatch, path, report, ask):
    async def go():
        src = Source()

        async def slots(ids, metric, start, end):
            await src.read()
            return {i: {} for i in ids}
        monkeypatch.setattr(h, "_slots", slots)
        monkeypatch.setattr(h, report, lambda *a: {"n": src.reads})
        monkeypatch.setattr(h, "_period", lambda kind, tz: "now")
        h._kept.clear()
        async with client() as web_:
            await web_.get(path)
            age(h._kept, 10 * 60)
            src.hold()
            assert (await asyncio.wait_for(web_.get(path), 1)).json() == {"n": 1}
            said = asyncio.create_task(ask())
            await settle()
            assert not said.done()
            src.gate.set()
            assert await asyncio.wait_for(said, 1) == {"n": 2}

    asyncio.run(go())


def test_a_reading_that_never_returns_is_given_up(monkeypatch):
    from core import kept as module

    async def go():
        monkeypatch.setattr(module, "LIMIT_S", 0.05)
        kept, src = module.Kept(), Source()
        get = lambda: asyncio.wait_for(kept.get("k", src.read, fresh=10, oldest=100), 2)
        src.hold()
        with pytest.raises(TimeoutError):
            await get()
        await settle()
        src.gate.set()
        assert await get() == 2             # a new reading, not the stuck one

    asyncio.run(go())
