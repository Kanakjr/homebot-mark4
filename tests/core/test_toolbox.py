"""The shared tool list: marks, arguments, confirmations and the protected plugs. No hardware, database or model."""
import asyncio

import pytest

from core import protected, toolbox
from core.guardrails import begin_turn, reset_for_tests
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from core.toolbox import home

run = asyncio.run


def put(eid, state, name, plugin="lan_tapo"):
    state_bus._states[eid] = {"entity_id": eid, "state": state, "name": name, "plugin": plugin, "attributes": {}}


@pytest.fixture(autouse=True)
def devices(monkeypatch):
    saved = dict(state_bus._states)
    state_bus._states.clear()
    put("switch.workstation", "on", "workstation")
    put("switch.desk", "on", "Desk")
    put("switch.corner_lamp", "off", "Corner Lamp", "lan_wiz")
    put("light.table_lamp", "off", "Table Lamp", "lan_wiz")
    put("light.bedside", "off", "Bedside")
    sent = []

    async def execute(eid, action, params=None):
        protected.check(eid, action)
        sent.append((eid, action, params or {}))
        return {"confirmed": True}

    monkeypatch.setattr(plugin_manager, "execute_action", execute)
    reset_for_tests()
    yield sent
    state_bus._states.clear()
    state_bus._states.update(saved)


@pytest.mark.parametrize("eid", ["switch.workstation", "switch.desk"])
@pytest.mark.parametrize("action", ["turn_off", "toggle", "OFF", "switch.toggle", "set_brightness", "anything_new"])
def test_protected_plugs_only_turn_on(eid, action):
    with pytest.raises(PermissionError):
        protected.check(eid, action)
    protected.check(eid, "turn_on")


@pytest.mark.parametrize("device", ["workstation", "desk", "Desk", "switch.desk"])
@pytest.mark.parametrize("channel", ["voice", "chat"])
def test_no_tool_call_switches_a_protected_plug_off(devices, device, channel):
    answer = run(toolbox.call("home_control", {"device": device, "action": "off"}, channel))
    assert answer.startswith("FAILED: Protected") and devices == []


def test_the_real_action_path_asks_the_same_rule():
    with pytest.raises(PermissionError):
        run(type(plugin_manager).execute_action(plugin_manager, "switch.desk", "turn_off"))


def test_brightness_is_percent_for_every_lamp(devices):
    run(toolbox.call("home_control", {"device": "table lamp", "action": "on", "brightness": "40"}))
    run(toolbox.call("home_control", {"device": "bedside", "action": "on", "brightness": 40}))
    assert [c[2]["brightness"] for c in devices] == [102, 40]


def test_an_unclear_name_changes_nothing(devices):
    answer = run(toolbox.call("home_control", {"device": "lamp", "action": "on"}))
    assert answer.startswith("NOTHING CHANGED") and devices == []
    assert [s["entity_id"] for s in home.find("the corner lamp")] == ["switch.corner_lamp"]


def test_bad_arguments_are_explained_and_nothing_runs(devices):
    answer = run(toolbox.call("home_control", {"device": "bedside", "action": "toggle"}))
    assert answer.startswith("FAILED: bad arguments") and devices == []


def test_voice_cannot_cancel_a_print_and_is_not_told_it_can():
    printer = next(t for t in toolbox.describe("voice") if t["name"] == "printer")
    assert "stop" not in printer["schema"]["properties"]["action"]["enum"] and printer["confirm"] == []
    assert run(toolbox.call("printer", {"action": "stop"}, "voice", confirmed=True)).startswith("REFUSED")


def test_voice_can_ask_who_is_on_the_network():
    assert "network_clients" in [t["name"] for t in toolbox.describe("voice")]


def test_chat_cancel_needs_a_yes_from_the_person(monkeypatch):
    done = []

    async def stop():
        done.append(True)
        return {"success": True}

    monkeypatch.setattr("core.toolbox.printer.plugin_fn", lambda name: stop)
    tool = next(t for t in toolbox.chat_tools() if t.__name__ == "printer")

    async def turn(said, action="stop"):
        begin_turn("telegram-1", said)
        return await tool(action=action)

    assert "CONFIRMATION REQUIRED" in run(turn("cancel the print")) and not done
    assert "CONFIRMATION REQUIRED" in run(turn("what is left?")) and not done
    run(turn("yes"))
    assert done == [True]


def test_an_offline_plugin_is_reported_not_hidden():
    assert "printer" in [t["name"] for t in toolbox.describe("voice")]
    assert "offline" in run(toolbox.call("printer", {"action": "status"}))


@pytest.mark.parametrize("said", ["lights", "all the lights", "all lamps"])
def test_the_lights_means_every_lamp_and_no_other_plug(devices, said):
    run(toolbox.call("home_control", {"device": said, "action": "off"}))
    assert sorted(c[0] for c in devices) == ["light.bedside", "light.table_lamp", "switch.corner_lamp"]


def test_an_unreachable_router_is_not_an_empty_house(monkeypatch):
    async def nobody():
        return []

    monkeypatch.setattr(plugin_manager, "get_all_tools", lambda: [nobody])
    nobody.__name__ = "get_network_clients"
    assert run(toolbox.call("network_clients", {})).startswith("FAILED")


def test_spotify_says_so_when_it_refuses():
    from plugins.media_spotify.plugin import SpotifyPlugin

    async def refused(*_, **__):
        class Response:
            status_code = 404

            def json(self):
                return {"error": {"message": "No active device found"}}
        return Response()

    plugin = SpotifyPlugin.__new__(SpotifyPlugin)
    plugin._make_api_request = refused
    plugin._latest_playback = {}
    with pytest.raises(RuntimeError, match="No active device"):
        run(plugin.handle_action("media_player.spotify", "pause"))


def test_a_colour_for_all_lights_leaves_the_plug_lamp_alone(devices):
    answer = run(toolbox.call("home_control", {"device": "all lights", "action": "on", "colour": "red"}))
    assert sorted(c[0] for c in devices) == ["light.bedside", "light.table_lamp"]
    assert "switch.corner_lamp" in answer and "Left as it was" in answer
