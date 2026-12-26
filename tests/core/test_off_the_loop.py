"""Slow calls that cannot be awaited must not run on the event loop, or everything else waits for them."""
import asyncio
import sys
import types

import pytest

from core import routes_history as h
from core import routes_server
from plugins.lan_miio.plugin import XiaomiAirPurifierPlugin


def off_the_loop():
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return True
    return False


class Purifier:
    """A pretend python-miio device: each call notes where it ran."""

    def __init__(self):
        self.ran = []

    def status(self):
        self.ran.append(off_the_loop())
        return types.SimpleNamespace(is_on=True, mode=None, temperature=25, humidity=50, aqi=10, filter_life_remaining=50)

    def on(self):
        self.ran.append(off_the_loop())

    off = on

    def set_mode(self, mode):
        self.ran.append(off_the_loop())


def test_the_purifier_is_asked_from_a_thread(monkeypatch):
    from plugins.lan_miio import plugin as miio

    async def go():
        dev = Purifier()
        monkeypatch.setattr(miio, "AirPurifierMiot", lambda **k: dev)
        plugin = XiaomiAirPurifierPlugin({"host": "h", "token": "t"})
        assert await plugin.setup()
        assert await plugin.poll()
        for action in ("toggle", "turn_on", "turn_off"):
            await plugin.handle_action("fan.air_purifier", action)
        for mode in ("auto", "silent", "favorite"):
            await plugin.handle_action("fan.air_purifier", "set_mode", {"mode": mode})
        for tool in plugin.get_tools():
            if tool.__name__ == "get_indoor_air_quality":
                assert (await tool())["pm2_5_aqi"] == 10
        assert len(dev.ran) == 10 and all(dev.ran)

    asyncio.run(go())


@pytest.mark.parametrize("name, endpoint", [("energy_report", lambda: h.energy("month")), ("air_report", lambda: h.air("dust", "month"))])
def test_reports_are_added_up_in_a_thread(monkeypatch, name, endpoint):
    async def slots(ids, metric, start, end):
        return {i: {} for i in ids}
    ran = []
    monkeypatch.setattr(h, "_slots", slots)
    monkeypatch.setattr(h, name, lambda *a: ran.append(off_the_loop()) or {})
    h._kept.clear()
    asyncio.run(endpoint())
    h._kept.clear()
    assert ran == [True]


def test_docker_is_asked_from_a_thread(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    ran = []

    def from_env():
        ran.append(off_the_loop())
        return types.SimpleNamespace(containers=types.SimpleNamespace(list=lambda all: []))
    monkeypatch.setitem(sys.modules, "docker", types.SimpleNamespace(from_env=from_env))
    app = FastAPI()
    app.include_router(routes_server.router)
    assert TestClient(app).get("/api/server/containers").json() == {"containers": []}
    assert ran == [True]
