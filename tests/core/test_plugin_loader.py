"""Plugins describe themselves; only those switched on are imported, and a broken one never stops the server."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from core import plugin_loader as pl
from core.plugin_manager import PluginManager

ROOT = Path(__file__).resolve().parents[2]
SETTINGS_ENV = {spec["env"] for m in pl.manifests() for spec in m.settings.values() if spec.get("env")}

PLUGIN = '''
from core.plugin_base import BasePlugin
class P(BasePlugin):
    id = "{id}"
    async def setup(self): return True
    async def poll(self): return []
'''


@pytest.fixture(autouse=True)
def no_settings_from_outside(monkeypatch):
    for name in SETTINGS_ENV:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(pl, "_statuses", [])


@pytest.fixture
def make(tmp_path, monkeypatch, request):
    """make("one", code, **manifest) writes a plugin; make.load(config) loads the folder."""
    package = "fake_plugins_" + "".join(c if c.isalnum() else "_" for c in request.node.name)
    folder = tmp_path / package
    folder.mkdir()
    monkeypatch.syspath_prepend(str(tmp_path))
    manager = PluginManager()

    def write(name, code=None, routes=None, **extra):
        (folder / name).mkdir()
        raw = {"id": name, "name": name.title(), "configKey": name, "entry": "plugin:P", **extra}
        (folder / name / "plugin.json").write_text(json.dumps(raw))
        (folder / name / "plugin.py").write_text(PLUGIN.format(id=name) if code is None else code)
        if routes:
            (folder / name / "routes.py").write_text(routes)

    def load(config):
        return {s.manifest.id: s for s in pl.load(manager, config, folder, package)}

    write.load, write.manager, write.folder, write.package = load, manager, folder, package
    return write


def running(make):
    return [p.id for p in make.manager.get_all_plugins()]


# --- the real plugins ---------------------------------------------------------

def test_every_plugin_folder_has_a_manifest_that_matches_its_class():
    folders = {p.parent.name for p in (ROOT / "plugins").glob("*/plugin.py")}
    found = pl.manifests()
    assert {m.folder for m in found} == folders and len({m.config_key for m in found}) == len(found)
    for m in found:
        assert m.id == m.folder
        assert pl._build(m, {}, "plugins").id == m.id
        assert m.routes == (ROOT / "plugins" / m.folder / "routes.py").is_file()


def test_the_example_config_has_every_plugin_switched_off_and_ready_to_switch_on():
    import yaml
    config = yaml.safe_load((ROOT / "config" / "plugins.example.yaml").read_text())
    for m in pl.manifests():
        assert config[m.config_key]["enabled"] is False and not pl.is_enabled(m, config), m.id
        assert not pl.missing_settings(m, config[m.config_key]), m.id


def test_the_core_names_no_plugin_module():
    for path in [ROOT / "run_server.py", *(ROOT / "core").rglob("*.py")]:
        for line in path.read_text().splitlines():
            assert not line.strip().startswith(("from plugins", "import plugins")), (path.name, line)


def test_the_server_imports_without_any_plugin_package():
    """What a new install looks like before a single device package is there."""
    code = ("import sys\n"
            "for name in ('kasa', 'pywizlight', 'miio', 'paho', 'alexapy', 'cryptography', 'aiohttp'):\n"
            "    sys.modules[name] = None\n"
            "from core.server import app\n"
            "assert not [m for m in sys.modules if m.startswith('plugins.') and m.endswith('.plugin')]\n"
            "paths = app.openapi()['paths']\n"
            "assert {'/api/network', '/api/printer/prints', '/api/spotify/status', '/api/plugins'} <= set(paths)\n")
    done = subprocess.run([sys.executable, "-c", code], cwd=ROOT, capture_output=True, text=True, timeout=45)
    assert done.returncode == 0, done.stderr[-2000:]


def test_the_requirements_command(tmp_path):
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "plugins.yaml").write_text("wiz: {devices: [10.0.0.9]}\ntapo: {enabled: false}\n")
    env = {**os.environ, "HOMEBOT_ROOT": str(tmp_path)}
    ask = lambda *a: subprocess.run([sys.executable, "-m", "core.plugin_loader", "--requirements", *a], cwd=ROOT, env=env,
                                    capture_output=True, text=True, timeout=30, check=True).stdout.split()
    assert [r.split(">")[0] for r in ask()] == ["pywizlight"]
    (tmp_path / ".env").write_text("MIIO_HOST=10.0.0.8\nMIIO_TOKEN=x\n")       # set up in .env only, like the server allows
    assert [r.split(">")[0] for r in ask()] == ["python-miio", "pywizlight"]
    assert {"python-kasa", "alexapy", "python-miio"} <= {r.split(">")[0] for r in ask("--all")}


# --- what switches a plugin on ------------------------------------------------

NEEDS = {"token": {"required": True, "env": "FAKE_PLUGIN_TOKEN", "aliases": ["key"]}, "extra": {}}


@pytest.mark.parametrize("config, state", [
    ({}, "off"),
    ({"one": {}}, "off"),
    ({"one": None}, "off"),
    ({"one": {"enabled": False, "token": "x"}}, "off"),
    ({"one": {"enabled": "false", "token": "x"}}, "off"),
    ({"one": {"token": "x"}}, "on"),
    ({"one": {"key": "x"}}, "on"),
    ({"one": {"enabled": True, "token": "x"}}, "on"),
    ({"one": {"enabled": True}}, "needs_setup"),
    ({"one": {"enabled": True, "token": " "}}, "needs_setup"),
    ({"one": ["x"]}, "needs_setup"),
])
def test_on_off_and_needs_setup(make, config, state):
    make("one", settings=NEEDS)
    status = make.load(config)["one"]
    assert status.state == state
    assert running(make) == (["one"] if state == "on" else [])


def test_the_environment_alone_can_set_a_plugin_up(make, monkeypatch):
    make("one", settings=NEEDS)
    monkeypatch.setenv("FAKE_PLUGIN_TOKEN", "x")
    assert make.load({})["one"].state == "on"
    assert make.load({"one": {"enabled": False}})["one"].state == "off"


def test_a_default_plugin_runs_without_a_section_and_can_be_switched_off(make):
    make("one", defaultEnabled=True)
    assert make.load({"one": {"enabled": False}})["one"].state == "off"
    assert make.load({})["one"].state == "on"


def test_another_platform(make):
    make("one", defaultEnabled=True, platforms=["amiga"])
    assert make.load({})["one"].state == "unsupported" and not running(make)


# --- one bad plugin is only its own problem -------------------------------------

@pytest.mark.parametrize("code, state, reason", [
    ("import a_package_nobody_has", "needs_setup", "missing package: a_package_nobody_has"),
    ("import core.no_such_module", "error", "ModuleNotFoundError"),
    ("raise RuntimeError('secret-value')", "error", "RuntimeError"),
    ("x = 1", "error", "AttributeError"),
    (PLUGIN.format(id="other"), "error", "ValueError"),
])
def test_a_broken_plugin_is_left_out_and_the_rest_run(make, code, state, reason):
    make("bad", code)
    make("good")
    got = make.load({"bad": {"enabled": True}, "good": {"enabled": True}})
    assert (got["bad"].state, got["good"].state) == (state, "on") and running(make) == ["good"]
    assert reason in got["bad"].reason and "secret-value" not in got["bad"].reason


@pytest.mark.parametrize("text", ["{", "[]", '{"id": "x"}', '{"id":"x","name":"X","configKey":"x","entry":"plugin"}'])
def test_a_bad_manifest_leaves_out_only_its_plugin(make, text):
    make("good")
    make("bad")
    (make.folder / "bad" / "plugin.json").write_text(text)
    assert list(make.load({"good": {"enabled": True}, "bad": {"enabled": True}})) == ["good"]


def test_broken_routes_leave_out_only_themselves(make):
    router = "from fastapi import APIRouter\nrouter = APIRouter()\n"
    make("bad", routes="raise RuntimeError()")
    make("good", routes=router)
    for name in ("bad", "good"):
        path = make.folder / name / "plugin.json"
        path.write_text(json.dumps({**json.loads(path.read_text()), "routes": True}))
    assert len(list(pl.routers(make.folder, make.package))) == 1


def test_an_unreadable_config_is_no_config(tmp_path):
    bad = tmp_path / "plugins.yaml"
    for text in ("a: [", "- just\n- a list\n"):
        bad.write_text(text)
        assert pl.read_config(bad) == {}
    assert pl.read_config(tmp_path / "missing.yaml") == {}


def test_describe_never_gives_a_value_away(make):
    make("one", settings=NEEDS)
    make.load({"one": {"token": "tell-nobody"}})
    [one] = pl.describe(make.manager)
    assert one["state"] == "on" and one["ready"] is False and "tell-nobody" not in json.dumps(one)
    assert [s["name"] for s in one["settings"]] == ["token", "extra"]
