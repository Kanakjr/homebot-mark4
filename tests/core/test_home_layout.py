"""What the dashboard and the iPad may show: from the config and the plugins that are on, never from live readings."""
import json
from pathlib import Path

import pytest

from core import home_layout, plugin_loader as pl
from core.plugin_manager import PluginManager

OTHER = Path(__file__).with_name("home_devices.other.yaml")


@pytest.fixture
def plugins(monkeypatch):
    """plugins(room={}, bambu={...}) switches plugins on without starting any."""
    monkeypatch.delenv("CINEMA_MCP_TOKEN", raising=False)
    monkeypatch.delenv("TRANSMISSION_URL", raising=False)
    monkeypatch.setattr(pl, "_statuses", [])
    for m in pl.manifests():
        for spec in m.settings.values():
            if spec.get("env"):
                monkeypatch.delenv(spec["env"], raising=False)

    def use(**config):
        manager = PluginManager()
        monkeypatch.setattr(home_layout, "plugin_manager", manager)
        pl.load(manager, config)
        return manager
    use()
    return use


TAPO = {"username": "x", "password": "x", "devices": ["127.0.0.1"]}


def test_the_sample_home(plugins):
    plugins(tapo={**TAPO, "camera_ip": "127.0.0.1"}, bambu={"enabled": True}, deco={"enabled": True},
            spotify={"client_id": "x"}, transmission={"enabled": True}, monitor={"enabled": True})
    got = home_layout.describe()
    assert got["room"] == "Bedroom" and got["purifier"] == "fan.air_purifier"
    assert [(l["role"], l["entity_id"], l["name"], l["dims"]) for l in got["lamps"]] == [
        ("bedside_light", "light.bedside", "Bedside", True), ("main_light", "light.table_lamp", "Table", True),
        ("accent_light", "switch.corner_lamp", "Corner", False)]
    assert got["plugs"] == [{"entity_id": "switch.desk", "name": "Desk", "protected": True},
                            {"entity_id": "switch.workstation", "name": "Workstation", "protected": True}]
    assert got["sensors"] == {"temperature": "sensor.sensor_temperature", "humidity": "sensor.sensor_humidity",
                              "door": "binary_sensor.room_door", "motion": "binary_sensor.bathroom_sensor", "presence": "person.owner",
                              "air_dust": "sensor.air_purifier_pm25", "air_temperature": "sensor.air_purifier_temperature",
                              "air_humidity": "sensor.air_purifier_humidity"}
    assert [(c["kind"], c["name"]) for c in got["cameras"]] == [("room", "Bedroom Cam"), ("printer", "3D Printer Cam")]
    # A plugin that still lacks a setting or a package was switched on all the same: its device is shown as not answering.
    assert {"printer", "wifi", "music", "downloads"} <= set(got["parts"]) and "cinema" not in got["parts"]


def test_an_empty_home(plugins, home_config):
    home_config(None)
    assert home_layout.describe() == {"room": "Room", "lamps": [], "purifier": None, "plugs": [], "sensors": {}, "cameras": [], "parts": []}


def test_another_home(plugins, home_config):
    home_config(OTHER.read_text())
    plugins(tapo=TAPO)       # no camera
    got = home_layout.describe()
    assert [(l["name"], l["dims"]) for l in got["lamps"]] == [("Reading spot", True), ("Shelf", False)]
    assert got["plugs"] == [{"entity_id": "switch.kettle", "name": "Kettle", "protected": False}]
    assert got["sensors"] == {"temperature": "sensor.window_temperature", "door": "binary_sensor.front_entrance"}
    assert got["cameras"] == [] and got["parts"] == [] and got["purifier"] is None and got["room"] == "Studio"


def test_nobody_said_which_plugs_are_protected(plugins, home_config):
    home_config("energy_plugs: [switch.kettle]\n")
    assert home_layout.describe()["plugs"][0]["protected"] is True


def test_one_lamp_in_two_roles_is_one_lamp(plugins, home_config):
    home_config("roles: {main_light: light.only_lamp, bedside_light: light.only_lamp}\n")
    assert [l["role"] for l in home_layout.lamps()] == ["main_light"]


def test_a_monitor_nobody_set_up_is_shown_once_it_is_found(plugins, monkeypatch):
    monkeypatch.setattr(pl.sys, "platform", "darwin")
    manager = plugins()
    assert "monitor" not in home_layout.describe()["parts"]
    manager.get_plugin("lan_monitor").is_ready = True
    assert "monitor" in home_layout.describe()["parts"]
    plugins(monitor={"enabled": True})
    assert "monitor" in home_layout.describe()["parts"], "asked for, so it is shown even when it does not answer"
    plugins(monitor={"enabled": False})
    assert "monitor" not in home_layout.describe()["parts"]


def test_downloads_without_the_plugin(plugins, monkeypatch):
    monkeypatch.setenv("TRANSMISSION_URL", "http://127.0.0.1:1")
    assert home_layout.describe()["parts"] == ["downloads"]


def test_it_holds_nothing_private(plugins, monkeypatch):
    monkeypatch.setenv("CINEMA_MCP_TOKEN", "secret-token")
    plugins(tapo={**TAPO, "username": "someone@example.com", "camera_ip": "127.0.0.9"})
    got = home_layout.describe()
    assert "cinema" in got["parts"]
    assert not [w for w in ("secret", "someone", "127.0", "Owner", "device_tracker") if w in json.dumps(got)]
