"""StateBus writes metrics on change plus a heartbeat. Nothing here touches the database."""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from core import state_bus as sb


@pytest.fixture
def bus(monkeypatch):
    clock = [datetime(2026, 1, 1, tzinfo=timezone.utc)]

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0]

    monkeypatch.setattr(sb, "datetime", Clock)
    b = sb.StateBus()

    def push(eid, state, after=10, **attrs):
        """Set a state `after` seconds later and return the rows it queued."""
        clock[0] += timedelta(seconds=after)
        asyncio.run(b.set_state(eid, state, attrs))
        rows = []
        while not b._metric_queue.empty():
            row = b._metric_queue.get_nowait()
            rows.append((row["metric_name"], row["value"]))
        return rows

    b.push = push
    return b


def test_changes_and_heartbeats_only(bus):
    assert bus.push("sensor.a", "26", temperature=26.0) == [("state", 26.0), ("temperature", 26.0)]
    assert bus.push("sensor.a", "26", temperature=26.0) == []
    assert bus.push("sensor.a", "27", temperature=27.0) == [("state", 27.0), ("temperature", 27.0)]
    assert bus.push("sensor.a", "27", after=299, temperature=27.0) == []
    assert bus.push("sensor.a", "27", after=1, temperature=27.0) == [("state", 27.0), ("temperature", 27.0)]


@pytest.mark.parametrize("eid", ["switch.workstation", "switch.desk", *sorted(sb.NETWORK_SPEED)])
def test_averaged_entities_keep_every_sample(bus, eid):
    for _ in range(3):
        assert bus.push(eid, "5") == [("state", 5.0)]
    assert bus.push(eid, "unavailable") == []


def test_outage_is_recorded_once_and_recovery_is_written(bus):
    bus.push("sensor.a", "26")
    assert bus.push("sensor.a", "unavailable") == [("available", 0.0)]
    assert bus.push("sensor.a", "unavailable") == []
    assert bus.push("sensor.a", "26") == [("available", 1.0), ("state", 26.0)]


def test_text_states_do_not_defeat_attribute_dedup(bus):
    bus.push("sensor.printer", "finish", progress=100)
    assert bus.push("sensor.printer", "finish", progress=100) == []


def test_old_entries_are_pruned(bus):
    for i in range(50):
        bus.push(f"sensor.client_{i}", "1", after=0)
    bus.push("sensor.other", "1", after=900)
    assert list(bus._last_written) == [("sensor.other", "state")]
