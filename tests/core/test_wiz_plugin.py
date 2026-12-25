"""Unit tests for the multi-device WiZ plugin (smart bulbs + smart sockets)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from pywizlight.bulblibrary import BulbClass, Features, KelvinRange

from plugins.lan_wiz.plugin import WizPlugin


def _fake_pilot(state=False, brightness=None, colortemp=None, rgb=(None, None, None), mac="aa11bb22cc33"):
    pilot = MagicMock()
    pilot.get_state.return_value = state
    pilot.get_brightness.return_value = brightness
    pilot.get_colortemp.return_value = colortemp
    pilot.get_rgb.return_value = rgb
    pilot.pilotResult = {"mac": mac, "state": state}
    return pilot


def _rgb_bulbtype():
    return SimpleNamespace(
        name="ESP25_SHRGB_01",
        bulb_type=BulbClass.RGB,
        features=Features(
            color=True,
            color_tmp=True,
            effect=True,
            brightness=True,
            dual_head=False,
            fan=False,
            fan_breeze_mode=False,
            fan_reverse=False,
        ),
        kelvin_range=KelvinRange(min=2200, max=6500),
    )


def _socket_bulbtype():
    return SimpleNamespace(
        name="ESP25_SOCKET_01",
        bulb_type=BulbClass.SOCKET,
        features=Features(
            color=False,
            color_tmp=False,
            effect=False,
            brightness=False,
            dual_head=False,
            fan=False,
            fan_breeze_mode=False,
            fan_reverse=False,
        ),
        kelvin_range=None,
    )


def _make_fake_wizlight(pilot, bulbtype):
    dev = MagicMock()
    dev.state = pilot
    dev.updateState = AsyncMock(return_value=pilot)
    dev.get_bulbtype = AsyncMock(return_value=bulbtype)
    dev.turn_on = AsyncMock()
    dev.turn_off = AsyncMock()
    dev.async_close = AsyncMock()
    return dev


class WizPluginTest(unittest.IsolatedAsyncioTestCase):
    async def test_multi_device_setup_registers_light_and_socket(self):
        bulb = _make_fake_wizlight(
            _fake_pilot(state=True, brightness=200, colortemp=2700, rgb=(None, None, None), mac="9877d5d79a7a"),
            _rgb_bulbtype(),
        )
        socket = _make_fake_wizlight(
            _fake_pilot(state=False, mac="9877d53d8eec"),
            _socket_bulbtype(),
        )
        by_ip = {"192.168.1.51": bulb, "192.168.1.52": socket}

        plugin = WizPlugin({
            "devices": [
                {"host": "192.168.1.51", "entity_id": "light.table_lamp", "name": "Table Lamp", "domain": "light"},
                {"host": "192.168.1.52", "entity_id": "switch.corner_lamp", "name": "Corner Lamp", "domain": "switch"},
            ]
        })

        with patch("plugins.lan_wiz.plugin.wizlight", side_effect=lambda ip: by_ip[ip]):
            ok = await plugin.setup()

        self.assertTrue(ok)
        entities = {e["entity_id"]: e for e in plugin.get_entities()}
        self.assertEqual(set(entities.keys()), {"light.table_lamp", "switch.corner_lamp"})

        lamp = entities["light.table_lamp"]
        self.assertEqual(lamp["domain"], "light")
        self.assertEqual(lamp["state"], "on")
        self.assertEqual(lamp["attributes"]["brightness"], 200)
        self.assertEqual(lamp["attributes"]["color_temp_kelvin"], 2700)
        self.assertEqual(lamp["attributes"]["colortemp"], 2700)
        self.assertIsNone(lamp["attributes"]["rgb"])     # sent as None, or the last colour would stay on show
        self.assertEqual(lamp["attributes"]["supported_features"], ["brightness", "color_temp", "rgb"])

        plug = entities["switch.corner_lamp"]
        self.assertEqual(plug["domain"], "switch")
        self.assertEqual(plug["state"], "off")
        self.assertEqual(plug["attributes"]["supported_features"], [])
        self.assertNotIn("brightness", plug["attributes"])
        self.assertNotIn("color_temp_kelvin", plug["attributes"])
        self.assertEqual(plug["attributes"]["model"], "WiZ Smart Socket")

    async def test_socket_ignores_dimming_and_bulb_clamps_values(self):
        bulb = _make_fake_wizlight(
            _fake_pilot(state=True, brightness=100, colortemp=2200),
            _rgb_bulbtype(),
        )
        socket = _make_fake_wizlight(
            _fake_pilot(state=False),
            _socket_bulbtype(),
        )
        by_ip = {"192.168.1.51": bulb, "192.168.1.52": socket}

        plugin = WizPlugin({
            "devices": [
                {"host": "192.168.1.51", "entity_id": "light.table_lamp", "name": "Table Lamp", "domain": "light"},
                {"host": "192.168.1.52", "entity_id": "switch.corner_lamp", "name": "Corner Lamp", "domain": "switch"},
            ]
        })

        with patch("plugins.lan_wiz.plugin.wizlight", side_effect=lambda ip: by_ip[ip]):
            await plugin.setup()

        await plugin.handle_action("switch.corner_lamp", "turn_on", {"brightness": 128, "color_temp": 4000})
        socket.turn_on.assert_awaited_once_with()

        await plugin.handle_action("light.table_lamp", "turn_on", {"brightness": 500, "color_temp_kelvin": 1000})
        builder = bulb.turn_on.await_args.args[0]
        self.assertEqual(builder.pilot_params["dimming"], 100)
        self.assertEqual(builder.pilot_params["temp"], 2200)

        tool_names = [fn.__name__ for fn in plugin.get_tools()]
        self.assertEqual(tool_names, ["control_table_lamp", "control_corner_lamp"])

        bulb.state = _fake_pilot(state=True)
        res = await plugin.handle_action("light.table_lamp", "toggle")
        self.assertEqual(res, {"is_on": False})
        bulb.turn_off.assert_awaited_once()
        self.assertGreaterEqual(bulb.updateState.await_count, 2)

    async def test_a_pale_colour_counts_as_set_when_the_lamp_mixes_in_white(self):
        shown = {}

        async def turn_on(builder):
            shown.update(builder.pilot_params)

        pilot = _fake_pilot(state=True, brightness=200, mac="9877d5d79a7a")
        pilot.get_rgb.side_effect = lambda: tuple(shown.get(c) for c in "rgb")
        bulb = _make_fake_wizlight(pilot, _rgb_bulbtype())
        bulb.turn_on = AsyncMock(side_effect=turn_on)
        plugin = WizPlugin({"devices": [{"host": "192.168.1.51", "entity_id": "light.table_lamp", "name": "Table Lamp", "domain": "light"}]})
        with patch("plugins.lan_wiz.plugin.wizlight", side_effect=lambda ip: bulb):
            await plugin.setup()
        done = await plugin.handle_action("light.table_lamp", "turn_on", {"rgb": [154, 95, 255]})
        self.assertTrue(done["confirmed"])
        bulb.turn_on = AsyncMock()      # the lamp keeps its old colour: that is still a failure
        with self.assertRaises(RuntimeError):
            await plugin.handle_action("light.table_lamp", "turn_on", {"rgb": [0, 255, 0]})

    async def test_partial_setup_succeeds_and_poll_retries_missing_device(self):
        bulb = _make_fake_wizlight(_fake_pilot(state=True, brightness=150, colortemp=3000), _rgb_bulbtype())
        socket = _make_fake_wizlight(_fake_pilot(state=True), _socket_bulbtype())
        calls = {"192.168.1.52": 0}

        def factory(ip):
            if ip == "192.168.1.51":
                return bulb
            calls[ip] += 1
            if calls[ip] == 1:
                bad = _make_fake_wizlight(_fake_pilot(), _socket_bulbtype())
                bad.updateState = AsyncMock(side_effect=TimeoutError("offline"))
                return bad
            return socket

        plugin = WizPlugin({
            "devices": [
                {"host": "192.168.1.51", "entity_id": "light.table_lamp", "name": "Table Lamp", "domain": "light"},
                {"host": "192.168.1.52", "entity_id": "switch.corner_lamp", "name": "Corner Lamp", "domain": "switch"},
            ]
        })

        with patch("plugins.lan_wiz.plugin.wizlight", side_effect=factory):
            self.assertTrue(await plugin.setup())
            updates = await plugin.poll()

        self.assertEqual({u["entity_id"] for u in updates}, {"light.table_lamp", "switch.corner_lamp"})
        lamp_update = next(u for u in updates if u["entity_id"] == "light.table_lamp")
        self.assertEqual(lamp_update["attributes"]["color_temp_kelvin"], 3000)
        self.assertEqual(lamp_update["attributes"]["colortemp"], 3000)

    async def test_legacy_single_host_config_still_works(self):
        bulb = _make_fake_wizlight(_fake_pilot(state=False, brightness=255, colortemp=2700), _rgb_bulbtype())
        plugin = WizPlugin({"host": "192.168.1.51"})

        with patch("plugins.lan_wiz.plugin.wizlight", return_value=bulb):
            self.assertTrue(await plugin.setup())

        self.assertIn("light.table_lamp", {e["entity_id"] for e in plugin.get_entities()})
        self.assertEqual([fn.__name__ for fn in plugin.get_tools()], ["control_table_lamp"])


if __name__ == "__main__":
    unittest.main()
