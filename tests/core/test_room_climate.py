"""The room's reading and the air purifier's are never mixed up, in any of the three paths. Fake devices, the
real shape: the room sensor under two ids, one hidden, and a name that may be missing."""

import asyncio
import json

import pytest

from core import busy_backup, quick_commands, toolbox
from core.state_bus import state_bus
from core.toolbox import now as now_tool

run = asyncio.run


def put(eid, state, name, unit):
    state_bus._states[eid] = {"entity_id": eid, "state": state, "name": name, "plugin": "x",
                              "attributes": {"unit_of_measurement": unit}}


@pytest.fixture(params=["Sensor Temperature", None, "sensor.sensor_temperature"])
def home(request, monkeypatch):
    saved = dict(state_bus._states)
    state_bus._states.clear()
    monkeypatch.setenv("HIDDEN_ENTITIES", "sensor.room_temperature,sensor.room_humidity")
    monkeypatch.setenv("COMPANION_URL", "http://127.0.0.1:9")

    def room(temperature, humidity):
        for slug in ("sensor", "room"):
            put(f"sensor.{slug}_temperature", temperature, request.param, "°C")
            put(f"sensor.{slug}_humidity", humidity, request.param and "Sensor Humidity", "%")

    put("sensor.air_purifier_temperature", "26.1", "Air Purifier Temperature", "°C")
    put("sensor.air_purifier_humidity", "55", "Air Purifier Humidity", "%")
    put("sensor.printer_bed_temperature", "60", "Bed Temperature", "°C")
    room("unavailable", "unavailable")
    yield room
    state_bus._states.clear()
    state_bus._states.update(saved)


ASKED = ["what's the temperature in my room?", "what is my room temperature", "temperature in the room",
         "room temperature", "what's the temperature?", "how hot is it in my room?", "temperature of our room"]


@pytest.mark.parametrize("text", ASKED)
def test_local_answer_names_whose_reading_it_is(home, text):
    reply, used = run(quick_commands.run(text))
    assert used == ["home_state"]
    assert reply == "Room temperature: no reading\nAir purifier's own sensor: 26.1 °C"
    home("23.4", "48")
    assert run(quick_commands.run(text))[0] == "Room temperature: 23.4 °C\nAir purifier's own sensor: 26.1 °C"


def test_humidity_too(home):
    assert run(quick_commands.run("humidity in my room"))[0] == (
        "Room humidity: no reading\nAir purifier's own sensor: 55 %")


def test_no_room_sensor_at_all_is_still_said(home):
    for eid in [e for e in state_bus._states if "sensor.sensor_" in e or "sensor.room_" in e]:
        del state_bus._states[eid]
    assert run(quick_commands.run("temperature in my room"))[0].startswith("Room temperature: no reading\n")
    assert "Room temperature: NO READING" in run(toolbox.call("home_state", {}, "chat"))
    assert run(now_tool._room())["room"]["room_temperature"] == "no reading"


def test_a_bedroom_is_not_assumed_to_be_the_room(home):
    assert quick_commands.match("what's the temperature in the bedroom") is None


def test_every_row_a_model_reads_says_whose_it_is(home):
    for channel in ("chat", "voice"):
        rows = run(toolbox.call("home_state", {}, channel)).splitlines()
        by_id = {r.split(" = ")[0]: r for r in rows}
        assert "air purifier's own sensor, NOT the room temperature" in by_id["sensor.air_purifier_temperature"]
        assert "Room temperature sensor: NO READING" in by_id["sensor.sensor_temperature"]
        assert "(" not in by_id["sensor.printer_bed_temperature"] and "sensor.room_temperature" not in by_id
    assert busy_backup._state_lines("\n".join(rows)) == "\n".join(rows)      # Gemini gets the same rows


def test_now_names_whose_reading_it_is(home):
    room = json.loads(run(toolbox.call("now", {}, "chat")))["room"]
    assert room["room_temperature"] == "no reading" and room["air_purifier_own_sensor_temperature"] == "26.1"
    assert not {"sensor_temperature", "air_purifier_temperature"} & set(room)
    sent = json.loads(busy_backup._now_fields(json.dumps({"room": room})))["room"]
    assert sent["room_temperature"] == "no reading" and sent["air_purifier_own_sensor_temperature"] == "26.1"
    home("23.4", "48")
    assert run(now_tool._room())["room"]["room_temperature"] == "23.4"
