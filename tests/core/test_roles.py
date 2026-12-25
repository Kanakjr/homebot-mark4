"""A home is what its config says: other names, fewer devices or none, and plugs that stay on whatever is wrong with the file."""
import asyncio
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from core import colours, fades, modes, personas, protected, roles, routines, server, telegram_bot, turbo_boost
from core import routes_history as h
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from core.toolbox import home

ROOT = Path(__file__).resolve().parents[2]
run = asyncio.run

OTHER = """
room: Studio
protected: [switch.rack]
roles: {main_light: light.ceiling, bedside_light: light.floor_lamp, accent_light: light.shelf, air_purifier: fan.fresh}
energy_plugs: [switch.rack, switch.coffee_machine]
monitored_entities: {room_temperature: sensor.studio_temperature}
"""


class Devices:
    id, camera = "fake", ""

    def __init__(self, bus):
        self.bus, self.calls = bus, []

    def get_entities(self):
        return [{"entity_id": e} for e in self.bus]

    async def poll(self):
        return []

    async def handle_action(self, eid, action, params):
        self.calls.append((eid, action, params))
        return {"confirmed": True}


@pytest.fixture
def devices(monkeypatch):
    def make(**plugin_of):
        bus = {eid: {"entity_id": eid, "name": roles.title(eid), "state": "on", "plugin": plugin, "attributes": {"brightness": 50}}
               for eid, plugin in ((k.replace("__", "."), v) for k, v in plugin_of.items())}
        fake = Devices(bus)
        monkeypatch.setattr(state_bus, "_states", bus)
        monkeypatch.setattr(plugin_manager, "_plugins", {"fake": fake})
        monkeypatch.setattr(plugin_manager, "_entity_plugin_map", {})
        monkeypatch.setattr(modes, "_active", None)
        monkeypatch.setattr(modes, "_lock", asyncio.Lock())
        monkeypatch.setattr(home, "hidden", lambda: set())
        return fake
    return make


async def act(eid, action, params=None):
    await plugin_manager.execute_action(eid, action, params)
    await asyncio.sleep(0.02)


# --- Protected plugs ---------------------------------------------------------

@pytest.mark.parametrize("text", [
    None,                                       # no file
    "",                                         # an empty one
    "owner_name: A",                            # nothing said about plugs
    "protected:",                               # said nothing after the colon
    "protected: switch.desk",                   # not a list
    "protected: [switch.desk, desk]",           # not an entity id
    "protected: [switch.desk, 3]",
    "protected: {switch.desk: true}",
    "protected: [switch.desk\nroles: {",        # cannot be read
    "- protected",
])
def test_every_plug_stays_on_until_the_list_is_right(home_config, text):
    assert home_config(text).protected is None
    for eid in ("switch.desk", "switch.anything", "SWITCH.Desk "):
        for action in ("turn_off", "toggle", "switch.turn_off", "off", "set_state"):
            with pytest.raises(PermissionError, match="protected"):
                protected.check(eid, action)
        protected.check(eid, "turn_on")
    protected.check("light.lamp", "turn_off")
    assert "cannot turn any smart plug off" in personas.get_persona_prompt()


def test_a_file_with_no_permission_to_read_protects_every_plug(home_config, monkeypatch):
    home_config("protected: []")
    monkeypatch.setattr(personas, "_HOME_CONFIG", None)
    monkeypatch.setattr("builtins.open", lambda *a, **k: (_ for _ in ()).throw(PermissionError("no")))
    assert personas.get_home_config().protected is None


def test_only_an_empty_list_protects_nothing(home_config):
    home_config("protected: []")
    protected.check("switch.desk", "turn_off")
    assert "PROTECTION" not in personas.get_persona_prompt()


def test_the_default_file_never_says_which_plugs_are_protected():
    text = (ROOT / "config" / "home_devices.default.yaml").read_text()
    assert not re.search(r"^(protected|roles|energy_plugs):", text, re.M)


def test_the_listed_plugs_are_protected_and_named(home_config, devices):
    home_config(OTHER)
    fake = devices(switch__rack="lan_tapo", switch__coffee_machine="lan_tapo")
    with pytest.raises(PermissionError):
        run(act("switch.rack", "turn_off"))
    run(act("switch.coffee_machine", "turn_off"))
    assert fake.calls == [("switch.coffee_machine", "turn_off", {})]
    prompt = personas.get_persona_prompt()
    assert "The smart plug 'switch.rack' (Rack) powers" in prompt and "workstation" not in prompt.lower()


def test_wiz_checks_its_own_tools_too(home_config):
    from plugins.lan_wiz.plugin import WizPlugin
    home_config("protected: [switch.corner_lamp]")
    plugin, touched = WizPlugin({}), object()
    entry = SimpleNamespace(entity_id="switch.corner_lamp", device=touched, name="Corner", domain="switch")
    plugin._entries["switch.corner_lamp"] = entry
    tool = next(t for t in plugin.get_tools() if t.__name__ == "control_corner_lamp")
    assert "FAILED" in run(tool("turn_off")) and "Protected" in run(tool("toggle"))


def test_a_wiz_socket_known_as_a_light_is_a_plug(home_config):
    from plugins.lan_wiz.plugin import WizPlugin
    home_config(None)
    plugin = WizPlugin({})
    plugin._entries["light.table_lamp"] = SimpleNamespace(entity_id="light.table_lamp", device=object(), name="Lamp", domain="switch")
    with pytest.raises(PermissionError):
        run(plugin.handle_action("light.table_lamp", "turn_off"))


def test_a_plug_with_an_odd_name_can_be_listed(home_config):
    done = home_config("""protected: ["switch.mum's_plug_(2)", switch.लैंप]""")
    assert done.protected == ("switch.mum's_plug_(2)", "switch.लैंप")
    with pytest.raises(PermissionError):
        protected.check("switch.mum's_plug_(2)", "turn_off")
    protected.check("switch.other", "turn_off")


def test_a_tapo_plug_is_protected_under_every_name(home_config):
    from plugins.lan_tapo.plugin import TapoPlugin
    home_config("protected: [switch.rack]")
    off = []

    async def turn_off():
        off.append(1)
    plugin = TapoPlugin({})
    plugin._devices = {"x": SimpleNamespace(alias="Rack", is_bulb=False, is_light_strip=False, is_on=True, turn_off=turn_off, modules={})}
    for eid in ("switch.rack", "light.rack"):
        for action in ("turn_off", "toggle"):
            with pytest.raises(PermissionError):
                run(plugin.handle_action(eid, action))
    tool = next(t for t in plugin.get_tools() if t.__name__ == "control_tapo_device")
    for action in ("turn_off", "toggle", "off"):
        assert run(tool("rack", action)).startswith("REFUSED")
    assert off == []


# --- Another home ------------------------------------------------------------

def test_modes_and_colours_use_the_lamps_of_this_home(home_config, devices):
    home_config(OTHER)
    fake = devices(light__ceiling="lan_wiz", light__floor_lamp="lan_tapo", light__shelf="lan_tapo", fan__fresh="lan_miio")
    study = next(m for m in modes.describe()["modes"] if m["id"] == "study")
    assert study["detail"] == "Ceiling full, floor 40%, shelf on"
    assert run(modes.say("study")).startswith("Study mode is on")
    assert ("light.ceiling", "turn_on", {"brightness": 255, "color_temp": 2700}) in fake.calls       # WiZ counts to 255
    assert ("light.floor_lamp", "turn_on", {"brightness": 40, "color_temp": 2700}) in fake.calls
    assert ("fan.fresh", "set_mode", {"mode": "silent"}) in fake.calls
    assert [x["entity_id"] for x in colours.describe()["colours"][0]["lamps"]] == ["light.ceiling", "light.floor_lamp"]


def test_an_accent_lamp_that_has_colours_keeps_the_one_it_is_given(home_config, devices):
    home_config(OTHER)
    fake = devices(light__ceiling="lan_tapo", light__shelf="lan_tapo")
    run(act("light.shelf", "turn_on", {"rgb": [255, 0, 0]}))
    assert ("light.shelf", "turn_off", {}) not in fake.calls
    run(act("light.ceiling", "turn_on", {"rgb": [255, 0, 0]}))
    assert ("light.shelf", "turn_off", {}) in fake.calls


def test_a_main_light_on_a_plug_is_only_switched(home_config, devices):
    home_config("protected: []\nroles: {main_light: switch.lamp}")
    fake = devices(switch__lamp="lan_tapo")
    run(modes.apply("bright"))
    assert fake.calls == [("switch.lamp", "turn_on", {})]
    assert colours.describe() == {"colours": []} and roles.dimmable() == ()


def test_one_lamp_is_enough(home_config, devices):
    home_config("protected: []\nroles: {bedside_light: light.bed}")
    fake = devices(light__bed="lan_tapo")
    details = {m["id"]: m["detail"] for m in modes.describe()["modes"]}
    assert details == {"bright": "Everything on, warm white", "study": "Bed 40%", "relax": "Low candle light",
                       "movie": "Bed 10%", "goodnight": "All lamps off"}
    assert all(m["purifier"] is None and len(m["lamps"]) == 1 for m in modes.describe()["modes"])
    assert run(modes.apply("goodnight"))["status"] == "ok" and fake.calls == [("light.bed", "turn_off", {})]
    assert [r["id"] for r in routines.describe()["routines"]] == ["forgotten_lamps"]


def test_boost_switches_on_the_protected_plugs_and_no_other(home_config, devices):
    home_config(OTHER)
    fake = devices(switch__rack="lan_tapo", switch__coffee_machine="lan_tapo", light__floor_lamp="lan_tapo", fan__fresh="lan_miio")
    run(turbo_boost.apply_turbo_boost("workstation"))
    assert {e for e, _, _ in fake.calls} == {"switch.rack", "light.floor_lamp", "fan.fresh"}


def test_screens_show_this_home(home_config, devices):
    home_config(OTHER)
    devices(switch__rack="lan_tapo")
    first = server.default_dashboard()
    assert [w["id"] for w in first["widgets"]] == ["w_room", "w_lights", "w_air", "w_rack", "w_coffee_machine"]
    assert first["widgets"][0]["title"] == "Studio Environment"
    said = str(telegram_bot._build_devices_keyboard().to_dict())
    assert "🔒 Rack" in said and "Workstation" not in said


# --- An empty home -----------------------------------------------------------

def test_a_home_without_devices_makes_nothing_up(home_config, devices):
    home_config(None)
    fake = devices()
    assert modes.describe() == {"active": None, "modes": []} and colours.describe() == {"colours": []}
    assert modes.find("goodnight mode") is None
    assert run(modes.say("goodnight")).startswith("FAILED") and run(modes.apply("goodnight"))["status"] == "failed"
    assert routines.describe()["routines"] == [] and "NOT DONE" in fades.fade_out(600) and "NOT DONE" in fades.wake(3600)
    assert server.default_dashboard() == {"widgets": []} and server.default_floorplan() == {"devices": []}
    assert run(server.get_dashboard_summary())["summary"] == "All local systems normal."
    run(routines.tick())
    run(turbo_boost.apply_turbo_boost("workstation"))
    assert fake.calls == []


@pytest.mark.parametrize("hour", [9, 13, 20])
def test_the_plan_only_speaks_of_what_is_there(home_config, devices, monkeypatch, hour):
    from datetime import datetime
    from core import routines_planner

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 25, hour, tzinfo=tz)
    monkeypatch.setattr(routines_planner, "datetime", Clock)
    devices()
    full = run(routines_planner.generate_plan("today"))["text"]
    home_config(None)
    for scope in ("today", "tomorrow", "print"):
        text = run(routines_planner.generate_plan(scope))["text"].lower()
        assert not re.search(r"bedside|purif|wiz|workstation|bedroom|none|climate|draw: ", text), text
    assert "WiZ" not in full and {9: "Bedside light set", 13: "Hydration", 20: "the bedside light"}[hour] in full


def test_a_day_without_metered_plugs_still_counts_doors_and_lamps():
    from datetime import datetime, timedelta, timezone
    start = datetime(2026, 12, 24, tzinfo=timezone.utc)
    day = {"start": start, "end": start + timedelta(days=1), "power": {}, "music": [],
           "dust": {start + i * h.SLOT: 8.0 for i in range(48)},
           "lamps": [(start + timedelta(hours=18), start + timedelta(hours=20))], "door": [(start + timedelta(hours=9), start + timedelta(hours=10))]}
    done = h.day_totals(day, day["end"])
    assert (done["units"], done["door"], done["lamp_hours"], done["dust"]) == (None, 1, 2, 8.0)
    assert h.usual([day] * 3, timedelta(days=1))["lamp_hours"] == 2
    assert h.day_totals({**day, "dust": {}}, day["end"])["door"] is None      # nobody was looking
    assert run(h._slots([], "power", start, start)) == {} and run(h._on(["", ""], start, start)) == {}


# --- The core knows no home --------------------------------------------------

def test_no_device_of_one_home_is_named_in_the_core():
    named = re.compile(r"""["'](?:light\.(?:table_lamp|bedside)|switch\.(?:workstation|desk|corner_lamp|monitor)|fan\.air_purifier"""
                       r"""|sensor\.(?:sensor_\w+|workstation_power|desk_power)|binary_sensor\.(?:room_door|bathroom_sensor))["']"""
                       r"""|["']lan_\w+["']|(?:[0-9a-f]{2}[:_-]){5}[0-9a-f]{2}""", re.I)
    found = [f"{path.relative_to(ROOT)}:{n}" for path in sorted((ROOT / "core").rglob("*.py"))
             for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1) if named.search(line)]
    assert found == []


def test_the_example_can_be_used_as_it_is(home_config):
    done = home_config((ROOT / "config" / "home_devices.example.yaml").read_text())
    assert done.protected == ("switch.server_plug",) and len(done.roles) == 4 and done.energy_plugs and done.room == "Bedroom"


def test_a_plug_is_not_called_plug_twice():
    from core import roles
    assert [roles.plug_title(e) for e in ("switch.desk", "switch.desk_plug")] == ["Desk Plug", "Desk Plug"]
