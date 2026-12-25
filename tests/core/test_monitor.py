"""The monitor plugin with a mocked helper: nothing here can reach the real monitor, pmset or caffeinate."""

import asyncio
import json

import pytest

from core import quick_commands, routes_skills, toolbox
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from plugins.lan_monitor import plugin as monitor

run = asyncio.run
real_sleep = asyncio.sleep


class Mac:
    """The helper, pmset and caffeinate, and a clock the test moves."""

    def __init__(self):
        self.now = 1000.0
        self.commands = []
        self.status = {"asleep": False, "power": 1, "input": 19, "brightness": 60, "contrast": 50,
                       "volume": 30, "mute": 2}
        self.hang = False
        self.set_fails = False
        self.killed = 0

    async def exec(self, program, *args, **kwargs):
        mac = self
        name = program.rsplit("/", 1)[-1]
        assert name in ("ddc", "pmset", "caffeinate"), program
        command = (name, *args)
        self.commands.append(command)

        class Proc:
            returncode = None

            async def communicate(self):
                if mac.hang:
                    await real_sleep(60)
                out, self.returncode = b"", 0
                if command == ("ddc", "status"):
                    if mac.status is None:
                        self.returncode = 3
                    else:
                        out = json.dumps(mac.status).encode()
                elif command[:2] == ("ddc", "set"):
                    if mac.set_fails:
                        self.returncode = 1
                    elif mac.status:
                        key = {"10": "brightness", "12": "contrast", "62": "volume", "8d": "mute",
                               "60": "input", "d6": "power"}[command[2]]
                        mac.status[key] = int(command[3])
                return out, b""

            async def wait(self):
                self.returncode = self.returncode or 0
                return 0

            def kill(self):
                mac.killed += 1

        return Proc()

    def changes(self):
        return [c for c in self.commands if c != ("ddc", "status")]


@pytest.fixture(autouse=True)
def mac(monkeypatch):
    fake = Mac()
    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake.exec)

    async def built(self):
        return True

    monkeypatch.setattr(monitor.MonitorPlugin, "_build", built)
    monkeypatch.setattr(monitor.sys, "platform", "darwin")
    return fake


def make(mac, **config):
    plugin = monitor.MonitorPlugin(config or None)
    plugin._clock = lambda: mac.now
    return plugin


def poll(plugin, mac, after=20):
    mac.now += after
    return run(plugin.poll())[0]


def act(plugin, action, **params):
    return run(plugin.handle_action(monitor.ENTITY, action, params))


def test_setup_registers_one_switch_with_readings(mac):
    plugin = make(mac)
    assert run(plugin.setup())
    [entity] = plugin.get_entities()
    assert (entity["entity_id"], entity["name"], entity["state"]) == ("switch.monitor", "Monitor", "on")
    a = entity["attributes"]
    assert (a["brightness"], a["contrast"], a["volume"], a["muted"]) == (60, 50, 30, False)
    assert (a["input"], a["mac_input"], a["inputs"]) == ("USB-C", "USB-C", ["DisplayPort", "HDMI", "USB-C"])
    assert mac.changes() == []


def test_other_machines_and_disabled_do_nothing(mac, monkeypatch):
    assert not run(make(mac, enabled=False).setup())
    monkeypatch.setattr(monitor.sys, "platform", "linux")
    assert not run(make(mac).setup())
    assert mac.commands == []


def test_off_when_asleep_or_powered_down_and_on_when_power_is_silent(mac):
    plugin = make(mac)
    mac.status["power"] = 4
    assert poll(plugin, mac)["state"] == "off"
    mac.status.update(power=None)
    assert poll(plugin, mac)["state"] == "on"
    mac.status.update(power=1, asleep=True)
    row = poll(plugin, mac)
    assert (row["state"], row["value"]) == ("off", 0.0)


@pytest.mark.parametrize("silent", [None, {"asleep": False, "power": None, "input": None, "brightness": None,
                                           "contrast": None, "volume": None, "mute": None}])
def test_unavailable_only_after_three_silent_polls_and_values_are_kept(mac, silent):
    plugin = make(mac)
    poll(plugin, mac)
    mac.status = silent
    assert [poll(plugin, mac)["state"] for _ in range(3)] == ["on", "on", "unavailable"]
    assert plugin.get_entities()[0]["attributes"]["brightness"] == 60


def test_input_is_not_read_while_asleep_or_just_after_waking(mac):
    plugin = make(mac)
    poll(plugin, mac)
    mac.status.update(asleep=True, input=17)
    assert poll(plugin, mac)["attributes"]["input"] == "USB-C"
    mac.status.update(asleep=False, input=15)
    assert poll(plugin, mac)["attributes"]["input"] == "USB-C"
    assert poll(plugin, mac, after=11)["attributes"]["input"] == "DisplayPort"


def test_off_and_on_with_the_macs_own_input_use_the_mac(mac):
    plugin = make(mac)
    act(plugin, "switch.turn_off")
    assert mac.changes() == [("pmset", "displaysleepnow")]
    mac.commands.clear()
    mac.status.update(asleep=True, input=17)        # hunting: must not matter
    act(plugin, "turn_on")
    assert mac.changes() == [("caffeinate", "-u", "-t", "3")]


def test_off_and_on_with_another_input_use_ddc(mac):
    plugin = make(mac)
    mac.status["input"] = 17
    act(plugin, "turn_off")
    assert mac.changes() == [("ddc", "set", "d6", "4")]
    mac.commands.clear()
    act(plugin, "turn_on")
    assert mac.changes() == [("caffeinate", "-u", "-t", "3"), ("ddc", "set", "d6", "1")]


def test_off_value_and_mac_input_come_from_config(mac):
    plugin = make(mac, mac_input="hdmi", off_value=5, name="Desk screen")
    assert run(plugin.setup())
    act(plugin, "turn_off")
    assert mac.changes() == [("ddc", "set", "d6", "5")]
    assert plugin.get_entities()[0]["name"] == "Desk screen"


def test_the_wanted_state_is_trusted_for_ten_seconds(mac):
    plugin = make(mac)
    poll(plugin, mac)
    act(plugin, "turn_off")
    assert plugin.get_entities()[0]["state"] == "off"       # macOS has not slept it yet
    assert poll(plugin, mac, after=1)["state"] == "off"
    assert poll(plugin, mac, after=10)["state"] == "on"


def test_toggle(mac):
    plugin = make(mac)
    act(plugin, "toggle")
    assert mac.changes() == [("pmset", "displaysleepnow")]
    mac.commands.clear()
    act(plugin, "toggle")           # still inside the ten seconds: toggles what was published
    assert mac.changes() == [("caffeinate", "-u", "-t", "3")]


def test_the_level_and_mute_actions(mac):
    plugin = make(mac)
    assert act(plugin, "set_brightness", brightness=0)["confirmed"]
    assert act(plugin, "set_contrast", contrast="70")["confirmed"]
    assert act(plugin, "set_volume", volume=100)["confirmed"]
    assert act(plugin, "set_mute", muted=True)["confirmed"]
    assert mac.changes() == [("ddc", "set", "10", "0"), ("ddc", "set", "12", "70"), ("ddc", "set", "62", "100"),
                             ("ddc", "set", "8d", "1")]
    assert plugin.get_entities()[0]["attributes"]["muted"] is True


@pytest.mark.parametrize("action,params", [
    ("set_brightness", {"brightness": 101}), ("set_brightness", {"brightness": -1}), ("set_brightness", {}),
    ("set_volume", {"volume": "loud"}), ("set_contrast", {"contrast": 1.5}), ("set_mute", {"muted": "maybe"}),
    ("set_input", {"input": "vga"}), ("explode", {}),
])
def test_bad_values_are_refused_in_a_sentence(mac, action, params):
    with pytest.raises(ValueError) as error:
        act(make(mac), action, **params)
    assert str(error.value).endswith(".") and mac.changes() == []


def test_a_refused_command_is_an_error(mac):
    mac.set_fails = True
    with pytest.raises(RuntimeError):
        act(make(mac), "set_brightness", brightness=10)


def test_a_hung_helper_is_killed(mac):
    plugin = make(mac)
    mac.hang = True
    with pytest.raises(asyncio.TimeoutError):
        run(plugin._exec("/x/ddc", "status", timeout=0.01))
    assert mac.killed == 1


@pytest.mark.parametrize("came_back", [True, False])
def test_switching_input_reports_a_monitor_that_goes_back(mac, monkeypatch, came_back):
    plugin = make(mac)
    gate = asyncio.Event

    async def scenario():
        waited = gate()

        async def sleep(seconds):
            if seconds == monitor.SETTLE:
                await waited.wait()
            else:                       # the second try: it answers now
                mac.status["input"] = 19 if came_back else 17

        monkeypatch.setattr(monitor.asyncio, "sleep", sleep)
        await plugin.handle_action(monitor.ENTITY, "set_input", {"input": "hdmi"})
        assert plugin.get_entities()[0]["attributes"]["input"] == "HDMI"
        mac.status["input"] = 15                            # hunting: ignored
        mac.now += 2
        assert (await plugin.poll())[0]["attributes"]["input"] == "HDMI"
        mac.status["input"] = None                          # still looking at the first try
        mac.now += 9
        waited.set()
        await plugin._check
        return plugin.get_entities()[0]["attributes"]

    after = run(scenario())
    if came_back:
        assert after["input"] == "USB-C"
        assert after["input_note"] == "HDMI has no signal, so the monitor went back to USB-C"
        mac.status["input"] = 17
        assert poll(plugin, mac)["attributes"]["input_note"] is None        # cleared by the next change
    else:
        assert (after["input"], after["input_note"]) == ("HDMI", None)


def test_a_bad_config_leaves_the_monitor_out_without_raising(mac):
    for config in ({"mac_input": "usb"}, {"off_value": 7}, {"off_value": "four"}):
        assert not run(make(mac, **config).setup())
    assert mac.commands == []


def test_a_hunting_reading_just_after_switching_off_is_ignored(mac):
    plugin = make(mac)
    poll(plugin, mac)
    act(plugin, "turn_off")
    mac.status["input"] = 17
    assert poll(plugin, mac, after=1)["attributes"]["input"] == "USB-C"


# --- the rest of HomeBot -----------------------------------------------------

@pytest.fixture
def home(mac, monkeypatch):
    saved = dict(state_bus._states)
    state_bus._states.clear()
    sent = []

    def put(eid, state, name, plugin="lan_monitor", **attrs):
        state_bus._states[eid] = {"entity_id": eid, "state": state, "name": name, "plugin": plugin,
                                  "attributes": attrs}

    async def execute(eid, action, params=None):
        sent.append((eid, action, params or {}))
        return {"success": True}

    put("switch.monitor", "on", "Monitor", brightness=60)
    put("light.bedside", "on", "Bedside", "lan_tapo", brightness=50)
    put("switch.corner_lamp", "on", "Corner Lamp", "lan_wiz")
    monkeypatch.setattr(plugin_manager, "execute_action", execute)
    monkeypatch.delenv("HIDDEN_ENTITIES", raising=False)
    monkeypatch.delenv("HOMEBOT_GUARDED_TOOLS", raising=False)
    sent_and_put = type("Home", (), {"sent": sent, "put": staticmethod(put)})
    yield sent_and_put
    state_bus._states.clear()
    state_bus._states.update(saved)


def test_all_lights_never_includes_the_monitor(home):
    for extra in ({"action": "off"}, {"action": "on", "brightness": 30}):
        run(toolbox.call("home_control", {"device": "all lamps", **extra}))
    assert "switch.monitor" not in [c[0] for c in home.sent]


def test_home_control_sets_brightness_and_input(home):
    answer = run(toolbox.call("home_control", {"device": "monitor", "action": "on", "brightness": 0,
                                               "input": "HDMI"}))
    assert home.sent == [("switch.monitor", "set_brightness", {"brightness": 0}),
                         ("switch.monitor", "set_input", {"input": "HDMI"})]
    assert "brightness 0%" in answer and "input HDMI" in answer


def test_an_off_monitor_is_switched_on_first(home):
    home.put("switch.monitor", "off", "Monitor")
    run(toolbox.call("home_control", {"device": "monitor", "action": "on", "brightness": 40}))
    assert [c[1] for c in home.sent] == ["turn_on", "set_brightness"]


@pytest.mark.parametrize("said,expected", [
    ("turn off the monitor", [("switch.monitor", "turn_off", {})]),
    ("monitor on", [("switch.monitor", "turn_on", {})]),
    ("monitor brightness 40", [("switch.monitor", "set_brightness", {"brightness": 40})]),
    ("set the monitor brightness to 0%", [("switch.monitor", "set_brightness", {"brightness": 0})]),
    ("set monitor to 70%", [("switch.monitor", "set_brightness", {"brightness": 70})]),
    ("switch the monitor to HDMI", [("switch.monitor", "set_input", {"input": "hdmi"})]),
    ("change monitor input to usb c", [("switch.monitor", "set_input", {"input": "usb-c"})]),
])
def test_chat_commands(home, said, expected):
    assert run(quick_commands.run(said)) is not None
    assert home.sent == expected


@pytest.mark.parametrize("said", ["monitor brightness 140", "switch the bedside to hdmi",
                                  "switch the monitor to vga", "corner lamp brightness 40"])
def test_chat_falls_through(home, said):
    assert quick_commands.match(said) is None


def test_a_scene_saved_while_unavailable_does_not_switch_it_off(home, monkeypatch):
    async def scene(_):
        return {"name": "Evening", "entities": [{"entity_id": "switch.monitor", "state": "unavailable"}]}

    monkeypatch.setattr(routes_skills, "get_scene", scene)
    assert run(routes_skills.activate_saved_scene("evening"))["restored"] == 0
    assert home.sent == []
