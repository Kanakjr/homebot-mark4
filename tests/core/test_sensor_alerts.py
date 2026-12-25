"""Sensor health alerts: once per transition, never repeated. Telegram and the state bus are faked."""

import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from core import proactive_monitor as pm

MIN, HOUR = 60, 3600
TEMP, DOOR = "sensor.t", "binary_sensor.d"


@pytest.fixture
def world(monkeypatch, tmp_path):
    w = SimpleNamespace(now=1_000_000.0, states={}, sent=[], hour=12, deliver=True, polled=True)

    def get_state(eid):
        if eid not in w.states:
            return None
        stamp = w.now if w.polled else 1_000_000.0
        return {"state": w.states[eid], "last_updated": datetime.fromtimestamp(stamp, timezone.utc).isoformat()}

    async def send(text):
        if w.deliver:
            w.sent.append(text)
        return w.deliver

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 1, 1, w.hour, tzinfo=tz)

    monkeypatch.setattr(pm, "state_bus", SimpleNamespace(get_state=get_state))
    monkeypatch.setattr(pm, "send_telegram_notification", send)
    monkeypatch.setattr(pm, "time", SimpleNamespace(time=lambda: w.now))
    monkeypatch.setattr(pm, "datetime", Clock)
    monkeypatch.setattr(pm, "_get_tz", lambda: timezone.utc)
    monkeypatch.setattr(pm, "_SENSOR_STATE_FILE", str(tmp_path / "alerts.json"))
    monkeypatch.setattr(pm, "_watched_sensors", lambda: [(TEMP, "Temp", True), (DOOR, "Door", False)])

    def run(seconds, vary=False):
        """Poll every 5 minutes for this long; `vary` keeps the temperature moving."""
        for i in range(int(seconds // (5 * MIN))):
            w.now += 5 * MIN
            if vary:
                w.states[TEMP] = "26" if i % 2 else "27"
            asyncio.run(pm.check_sensor_health())

    w.run = run
    return w


def test_unavailable_then_recovered_is_one_message_each(world):
    world.states = {TEMP: "unavailable", DOOR: "unavailable"}
    world.run(30 * MIN)
    assert world.sent == []                     # not yet 30 minutes
    world.run(5 * HOUR)
    assert len(world.sent) == 1                 # both in one message, not repeated
    assert "Temp is unavailable" in world.sent[0] and "Door is unavailable" in world.sent[0]
    world.states = {TEMP: "26", DOOR: "off"}
    world.run(2 * HOUR, vary=True)
    assert len(world.sent) == 2 and "Temp is reporting again" in world.sent[1]


def test_brief_dropout_is_quiet(world):
    world.states = {TEMP: "26", DOOR: "off"}
    world.run(HOUR)
    world.states[DOOR] = "unavailable"
    world.run(20 * MIN)
    world.states[DOOR] = "off"
    world.run(HOUR)
    assert world.sent == []


def test_only_temperature_and_humidity_go_stale(world):
    world.states = {TEMP: "26.0", DOOR: "off"}
    world.run(47 * HOUR)
    assert world.sent == []
    world.run(10 * HOUR)
    assert len(world.sent) == 1 and "Temp has read 26.0" in world.sent[0] and "Door" not in world.sent[0]
    world.states[TEMP] = "26.5"
    world.run(HOUR)
    assert len(world.sent) == 2 and "reporting again" in world.sent[1]


def test_a_plugin_that_stops_answering_counts_as_unavailable(world):
    world.states = {DOOR: "off"}
    world.run(HOUR)
    world.polled = False
    world.run(HOUR)
    assert len(world.sent) == 1 and "Door is unavailable" in world.sent[0]


def test_quiet_hours_and_failed_sends_are_retried(world):
    world.states = {DOOR: "unavailable"}
    world.hour = 2
    world.run(2 * HOUR)
    assert world.sent == []
    world.hour, world.deliver = 9, False
    world.run(10 * MIN)
    world.deliver = True
    world.run(HOUR)
    assert len(world.sent) == 1


def test_nothing_is_repeated_after_a_restart(world):
    world.states = {DOOR: "unavailable"}
    world.run(HOUR)
    del world.states[DOOR]                      # core restarted, plugin not up yet
    world.run(10 * MIN)
    world.states[DOOR] = "unavailable"
    world.run(HOUR)
    assert len(world.sent) == 1                 # state comes from the file


def test_a_sensor_never_seen_is_ignored(world):
    world.run(2 * HOUR)
    assert world.sent == []
