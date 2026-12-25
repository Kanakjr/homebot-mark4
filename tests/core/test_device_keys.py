"""Limited per-device keys: every route is classified, each role gets exactly its routes, and the full key and
the public paths behave as before. No lifespan, no plugins, nothing on the network or in live data."""

from __future__ import annotations

import asyncio
import io
import logging
import os
import re
import stat
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import device_keys as cli  # noqa: E402  (scripts/device_keys.py)

from core import device_keys as dk  # noqa: E402
from core import server  # noqa: E402
from core.auth import make_ws_ticket  # noqa: E402

MAIN = "main-" + os.urandom(12).hex()


def registered() -> list[tuple[str, str]]:
    out = []
    for template, methods in dk.flat_routes(server.app.routes):
        out += [(m, template) for m in methods if not (m == "HEAD" and "GET" in methods)]
    return out


def sample(template: str, domain: str = "light") -> str:
    path = template.replace("{entity_id}", f"{domain}.zz_test")
    return re.sub(r"\{[^}]+\}", "zz", path)


@pytest.fixture
def keys(tmp_path, monkeypatch):
    """A key file holding one device per role; returns {role: key}. The device is called '<role>-dev'."""
    path = tmp_path / "device_keys.json"
    monkeypatch.setenv("HOMEBOT_DEVICE_KEYS_FILE", str(path))
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", MAIN)
    made = {role: dk.new_key() for role in dk.ROLES}
    dk.write_json(path, {"keys": {f"{r}-dev": {"role": r, "sha256": dk.digest(k)} for r, k in made.items()}})
    return made


@pytest.fixture
def client():
    return TestClient(server.app, raise_server_exceptions=False)  # never "with": that would start the house


def h(key: str) -> dict:
    return {"X-API-Key": key}


def device(role: str) -> dk.Device:
    return dk.Device(f"{role}-dev", role, "0")


# --- the table ---------------------------------------------------------------

def test_every_registered_route_is_classified():
    routes = registered()
    missing = sorted(set(routes) - set(dk.ROUTES))
    assert not missing, f"add these to core/device_keys.ROUTES (FULL when in doubt): {missing}"
    stale = sorted(set(dk.ROUTES) - set(routes))
    assert not stale, f"no longer registered: {stale}"


def test_every_route_resolves_to_itself():
    for method, template in registered():
        assert dk.resolve(server.app.routes, method, sample(template))[0] == template, (method, template)


def test_only_these_routes_need_no_key():
    public = {t for (_, t), s in dk.ROUTES.items() if s == dk.PUBLIC}
    assert public == {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc", "/api/health",
                      "/api/spotify/callback"}


# What each role is for, spelled out so that widening a role is a visible change here.
EXPECTED = {
    "home-check": {"GET /api/entities", "GET /api/events", "GET /api/energy", "GET /api/scenes", "GET /api/modes",
                   "GET /api/colours", "GET /api/home-layout", "GET /api/skills",
                   "GET /api/home-check", "GET /api/tools", "GET /api/models", "GET /api/ui-config",
                   "WS /ws/events", "WS /api/ws/events"},
    "cinema": {"POST /api/entities/{entity_id}/toggle", "POST /api/entities/{entity_id}/action",
               "POST /api/entities/{entity_id}/light", "POST /api/entities/{entity_id}/climate",
               "POST /api/modes/{mode_id}"},
    "voice": {"GET /api/assistant/context", "POST /api/assistant/log", "GET /api/assistant/tools",
              "POST /api/assistant/tools/{name}"},
}
EXPECTED["desk-screen"] = EXPECTED["home-check"] | EXPECTED["cinema"] | {
    "POST /api/scenes/{scene_id}/activate", "POST /api/skills/{skill_id}/execute"}
EXPECTED["app"] = EXPECTED["home-check"] | EXPECTED["cinema"] | {
    "GET /api/cameras/{entity_id}/frame.jpeg", "GET /api/cameras/{entity_id}/stream",
    "POST /api/cameras/{entity_id}/snapshot", "GET /api/snapshots/{filename}", "POST /api/webrtc",
    "POST /api/webrtc/{camera_id}", "GET /api/spotify/status", "GET /api/spotify/devices",
    "POST /api/spotify/transfer", "POST /api/chat", "POST /api/chat/stream", "POST /api/transcribe",
    "GET /api/transcribe/status"}


@pytest.mark.parametrize("role", sorted(dk.ROLES))
def test_each_role_is_allowed_exactly_its_routes(role):
    got = {f"{m} {t}" for m, t in registered()
           if dk.ROUTES[(m, t)] != dk.PUBLIC and dk.allowed(device(role), server.app.routes, m, sample(t))[0]}
    assert got == EXPECTED[role]


@pytest.mark.parametrize("role", sorted(dk.ROLES))
def test_refusals_over_http_are_clear_403s(role, keys, client):
    for method, template in registered():
        if method == dk.WS or dk.ROUTES[(method, template)] == dk.PUBLIC or f"{method} {template}" in EXPECTED[role]:
            continue
        r = client.request(method, sample(template), headers=h(keys[role]))
        assert r.status_code == 403, (method, template, r.status_code)
        assert f"'{role}' key" in r.json()["detail"]


def test_unknown_and_future_routes_are_refused(keys, client):
    for method, path in [("GET", "/api/nothing"), ("POST", "/api/entities"), ("GET", "/api/entities/")]:
        assert client.request(method, path, headers=h(keys["app"])).status_code == 403
    before = len(server.app.router.routes)

    @server.app.get("/api/zz_new_route")
    async def zz_new_route():
        return {"ok": True}

    try:
        assert client.get("/api/zz_new_route", headers=h(keys["app"])).status_code == 403
        assert client.get("/api/zz_new_route", headers=h(MAIN)).status_code == 200
    finally:
        del server.app.router.routes[before:]


def test_allowed_calls_reach_the_handler(keys, client, monkeypatch):
    did = []

    async def execute(entity_id, action, params=None):
        did.append((entity_id, action))
        return "ok"

    monkeypatch.setattr(server.plugin_manager, "execute_action", execute)
    for role in ("desk-screen", "cinema", "app"):
        assert client.post("/api/entities/light.zz/light", json={"state": "on"}, headers=h(keys[role])).status_code == 200
    for role in ("desk-screen", "home-check", "app"):
        assert client.get("/api/entities", headers=h(keys[role])).status_code == 200
    bearer = {"Authorization": f"Bearer {keys['home-check']}"}
    assert client.get("/api/entities", headers=bearer).status_code == 200
    assert len(did) == 3


# The requests each caller really makes (firmware homebot_api.cpp, companion.py, the voice plugin,
# scripts/home_check.py, apple/HomeBot). A change to a role must keep all of these working.
CALLS = {
    "desk-screen": [
        "GET /api/entities", "GET /api/scenes", "GET /api/skills", "GET /api/health",
        "POST /api/entities/light.bedside/light", "POST /api/entities/switch.desk/action",
        "POST /api/entities/fan.air_purifier/climate", "POST /api/entities/media_player.spotify/action",
        "POST /api/scenes/1/activate", "POST /api/skills/1/execute"],
    "cinema": ["POST /api/entities/light.table_lamp/light", "POST /api/entities/fan.air_purifier/climate"],
    "voice": ["GET /api/assistant/tools", "GET /api/assistant/context", "POST /api/assistant/log",
              "POST /api/assistant/tools/routine"],
    "home-check": ["GET /api/entities", "GET /api/health"],
    "app": [
        "GET /api/entities", "GET /api/energy", "WS /ws/events", "GET /api/cameras/camera.printer/frame.jpeg",
        "GET /api/spotify/devices", "POST /api/spotify/transfer", "POST /api/webrtc/bedroom_camera",
        "POST /api/chat", "POST /api/entities/light.bedside/action", "POST /api/entities/light.bedside/light",
        "POST /api/entities/fan.air_purifier/climate", "POST /api/entities/media_player.spotify/action",
        "POST /api/entities/sensor.printer_status/action", "POST /api/entities/switch.printer_chamber_light/action"],
}


@pytest.mark.parametrize("role", sorted(CALLS))
def test_each_caller_can_still_do_its_job(role):
    for call in CALLS[role]:
        method, path = call.split(" ")
        assert dk.allowed(device(role), server.app.routes, method, path)[0], call


def test_control_keys_cannot_reboot_routers_or_stop_the_printer(keys, client, monkeypatch):
    async def execute(*a, **k):
        raise AssertionError("must not run")

    monkeypatch.setattr(server.plugin_manager, "execute_action", execute)
    for role in ("desk-screen", "cinema", "app"):
        for entity in ("device_tracker.zz_router", "sensor.deco_download_speed", "camera.zz", "nodot"):
            r = client.post(f"/api/entities/{entity}/action", json={"action": "reboot_node"}, headers=h(keys[role]))
            assert r.status_code == 403, (role, entity)
    for role in ("desk-screen", "cinema"):
        r = client.post("/api/entities/sensor.printer_status/action", json={"action": "stop"}, headers=h(keys[role]))
        assert r.status_code == 403, role


def test_the_chamber_light_switch_cannot_stop_a_print(monkeypatch):
    """"control" reaches this printer entity because it is a switch: it must only ever work the light."""
    from plugins.lan_bambu.plugin import BambuPrinterPlugin

    plugin = BambuPrinterPlugin({})
    lit = []
    monkeypatch.setattr(plugin, "set_chamber_light", lit.append)
    for name in ("stop_print", "pause_print", "resume_print", "set_speed"):
        monkeypatch.setattr(plugin, name, lambda *a, n=name: pytest.fail(n))
    for action in ("stop", "stop_print", "pause", "resume", "set_speed"):
        asyncio.run(plugin.handle_action("switch.printer_chamber_light", action))
    assert lit == [False] * 5


def test_protected_plugs_stay_protected_for_every_control_role(keys, client, monkeypatch):
    monkeypatch.setattr(server.plugin_manager, "_plugins", {})
    for role in ("desk-screen", "cinema", "app"):
        r = client.post("/api/entities/switch.desk/action", json={"action": "turn_off"}, headers=h(keys[role]))
        assert r.status_code == 500 and "Protected infrastructure" in r.json()["detail"]


def test_a_limited_key_has_conversations_of_its_own(keys, client, monkeypatch):
    seen = []

    async def chat(message, session, person=False):
        seen.append(session)
        return {"response": "ok"}

    monkeypatch.setattr(server, "run_chat", chat)
    body = {"message": "yes", "session_id": "telegram-1"}
    client.post("/api/chat", json=body, headers=h(keys["app"]))
    client.post("/api/chat", json=body, headers=h(MAIN))
    assert seen == ["device-app-dev:telegram-1", "telegram-1"]


def test_refusals_are_logged_by_name_and_route_never_the_key(keys, client, caplog):
    with caplog.at_level(logging.WARNING, logger="homebot.device_keys"):
        client.delete("/api/memory/private-fact", headers=h(keys["voice"]))
    assert "voice-dev" in caplog.text and "DELETE /api/memory/{key:path}" in caplog.text
    assert "private-fact" not in caplog.text and keys["voice"] not in caplog.text


# --- the full key and the exemptions, as before ------------------------------

@pytest.mark.parametrize("content", [None, "not json", '{"keys": []}', '{"keys": {"a": {"role": "app"}}}',
                                     "[" * 100000, "loose-mode"])
def test_missing_or_damaged_file_refuses_limited_keys_only(content, keys, client):
    path = dk.key_file()
    if content is None:
        path.unlink()
    elif content == "loose-mode":
        path.chmod(0o644)
    else:
        path.write_text(content)
    assert client.get("/api/entities", headers=h(keys["app"])).status_code == 401
    assert client.get("/api/entities", headers=h(MAIN)).status_code == 200


def test_wrong_and_missing_keys_get_the_old_401(keys, client):
    for headers in ({}, h("wrong"), h(dk.new_key()), h(dk.digest(keys["app"]))):
        r = client.get("/api/entities", headers=headers)
        assert r.status_code == 401 and r.json() == {"detail": "Unauthorized: Invalid or missing API Key"}


def test_public_paths_and_camera_urls_behave_as_before(keys, client):
    for key in ({}, h("wrong"), h(keys["voice"])):
        for path in ("/docs", "/redoc", "/openapi.json", "/api/health"):
            assert client.get(path, headers=key).status_code == 200, path
        assert client.get("/api/spotify/callback", headers=key).status_code not in (401, 403)
        for path in ("/api/spotify/auth-url", "/api/spotify/login", "/api/plugins"):
            assert client.get(path, headers=key).status_code in (401, 403), path
        assert client.options("/api/entities", headers=key).status_code not in (401, 403)
    camera = "/api/cameras/camera.zz/frame.jpeg"
    assert client.head(camera).status_code == 401
    assert client.head(camera, headers=h(MAIN)).status_code == 200
    assert client.head(camera, headers=h(keys["app"])).status_code == 200
    assert client.head(camera, headers=h(keys["desk-screen"])).status_code == 403
    for key in (MAIN, keys["app"], make_ws_ticket(MAIN)):  # nothing in the query string opens a picture
        assert client.head(camera, params={"key": key, "ticket": key, "api_key": key}).status_code == 401


def test_a_crafted_host_header_cannot_pose_as_a_public_path(keys, client):
    for host in ("x/api/health?", "x/api/health#"):
        assert client.get("/api/memory", headers={"host": host}).status_code == 401


# --- websocket ---------------------------------------------------------------

WS_PATHS = ("/ws/events", "/api/ws/events")


@pytest.mark.parametrize("path", WS_PATHS)
def test_websocket_full_key_and_ticket_as_before(path, keys, client):
    with client.websocket_connect(path, headers=h(MAIN)) as ws:
        assert ws.receive_json()["type"] == "init"
    with client.websocket_connect(f"{path}?ticket={make_ws_ticket(MAIN)}") as ws:
        assert ws.receive_json()["type"] == "init"


@pytest.mark.parametrize("path", WS_PATHS)
def test_websocket_refuses(path, keys, client):
    attempts = [(path, {}), (path, h("wrong")), (path, h(keys["cinema"])), (path, h(keys["voice"])),
                (f"{path}?ticket={make_ws_ticket(keys['app'])}", {}), (f"{path}?ticket={keys['app']}", {})]
    for url, headers in attempts:
        with pytest.raises(WebSocketDisconnect) as e:
            with client.websocket_connect(url, headers=headers) as ws:
                ws.receive_json()
        assert e.value.code == 1008


@pytest.mark.parametrize("role,entity,ok", [("home-check", "light.zz", False), ("desk-screen", "light.zz", True),
                                            ("app", "fan.zz", True), ("app", "device_tracker.zz", False),
                                            ("app", "sensor.printer_status", True),
                                            ("desk-screen", "sensor.printer_status", False)])
def test_websocket_call_service_needs_control(role, entity, ok, keys, client, monkeypatch):
    did = []

    async def execute(entity_id, action, params=None):
        did.append(entity_id)

    monkeypatch.setattr(server.plugin_manager, "execute_action", execute)
    with client.websocket_connect("/ws/events", headers=h(keys[role])) as ws:
        ws.receive_json()
        ws.send_json({"type": "call_service", "entity_id": entity, "service": "toggle"})
        ack = ws.receive_json()
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"
    assert ack["status"] == ("ok" if ok else "error")
    assert did == ([entity] if ok else [])


@pytest.mark.parametrize("send", [False, True])
def test_revoking_closes_an_open_socket(send, keys, client, monkeypatch):
    monkeypatch.setattr(server, "DEVICE_RECHECK_S", 0.05 if not send else 30)

    async def execute(*a, **k):
        raise AssertionError("must not run after revoke")

    monkeypatch.setattr(server.plugin_manager, "execute_action", execute)
    with client.websocket_connect("/ws/events", headers=h(keys["app"])) as ws:
        ws.receive_json()
        assert cli.main(["revoke", "app-dev"]) == 0
        if send:
            ws.send_json({"type": "call_service", "entity_id": "light.zz", "service": "toggle"})
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
        assert e.value.code == 1008


# --- the command -------------------------------------------------------------

class Terminal(io.StringIO):
    def isatty(self):
        return True


def run(monkeypatch, *args) -> tuple[int, str]:
    out = Terminal()
    with monkeypatch.context() as m:
        m.setattr(sys, "stdout", out)
        code = cli.main(list(args))
    return code, out.getvalue()


def key_in(text: str) -> str:
    return re.search(r"hbk_[\w-]+", text).group()


def test_add_list_rotate_revoke(tmp_path, monkeypatch, client):
    path = tmp_path / "sub" / "device_keys.json"
    monkeypatch.setenv("HOMEBOT_DEVICE_KEYS_FILE", str(path))
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", MAIN)

    code, out = run(monkeypatch, "add", "desk", "desk-screen")
    key = key_in(out)
    assert code == 0 and len(key) < 80  # the desk screen's key buffer is 80 bytes
    assert stat.S_IMODE(path.stat().st_mode) == 0o600 and key not in path.read_text()
    assert "never" in run(monkeypatch, "list")[1]

    assert client.get("/api/entities", headers=h(key)).status_code == 200
    listing = run(monkeypatch, "list")[1]
    assert "desk" in listing and "desk-screen" in listing and "never" not in listing and key not in listing
    assert stat.S_IMODE(dk.seen_file(path).stat().st_mode) == 0o600

    new = key_in(run(monkeypatch, "rotate", "desk")[1])
    assert client.get("/api/entities", headers=h(key)).status_code == 401
    assert "never" in run(monkeypatch, "list")[1]  # the new key has not been used yet
    assert client.get("/api/entities", headers=h(new)).status_code == 200

    assert run(monkeypatch, "add", "desk", "app")[0] == 1
    assert run(monkeypatch, "revoke", "desk")[0] == 0
    assert client.get("/api/entities", headers=h(new)).status_code == 401
    assert run(monkeypatch, "revoke", "desk")[0] == 1
    assert run(monkeypatch, "add", "Bad Name", "app")[0] == 1


def test_a_key_is_never_made_for_a_pipe(tmp_path, capsys):
    path = tmp_path / "device_keys.json"
    assert cli.main(["--file", str(path), "add", "desk", "desk-screen"]) == 2
    assert not path.exists() and "hbk_" not in "".join(capsys.readouterr())


def test_the_command_never_overwrites_a_file_it_cannot_read(tmp_path, monkeypatch):
    path = tmp_path / "device_keys.json"
    path.write_text("damaged")
    path.chmod(0o600)
    assert run(monkeypatch, "--file", str(path), "add", "desk", "app")[0] == 1
    assert path.read_text() == "damaged"
