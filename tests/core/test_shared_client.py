"""Calls made all the time go over one kept client. Pretend go2rtc and Cinema."""
import asyncio
import types

import httpx
import pytest

from core import routes_cinema, server
from core.shared_client import SharedClient

REAL = httpx.AsyncClient          # for the test's own client, before httpx is patched


@pytest.fixture
def made(monkeypatch, tmp_path):
    """Every client made from now on answers like go2rtc or Cinema, and is collected."""
    real, made = httpx.AsyncClient, []

    def answer(request):
        if request.url.path.endswith("frame.jpeg"):
            return httpx.Response(200, content=b"j" * 2000)
        return httpx.Response(200, json={"ok": True})

    def new(**options):
        made.append(real(transport=httpx.MockTransport(answer), **options))
        return made[-1]
    monkeypatch.setattr(httpx, "AsyncClient", new)
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", "")
    monkeypatch.setattr(server, "SNAPSHOT_PATH", str(tmp_path / "shot.jpg"))
    monkeypatch.setenv("CINEMA_MCP_TOKEN", "test")
    return made


def test_camera_frames_and_cinema_each_reuse_one_client(made):
    async def go():
        async with REAL(transport=httpx.ASGITransport(app=server.app), base_url="http://test") as web:
            for _ in range(3):
                assert (await web.get("/api/cameras/camera.bedroom_camera/frame.jpeg")).content == b"j" * 2000
            assert (await web.post("/api/cameras/camera.bedroom_camera/snapshot")).json()["source"] == "go2rtc"
            assert len(made) == 1
            for _ in range(3):
                await routes_cinema.ask("screens")
            assert len(made) == 2
        await server.go2rtc.close()
        await routes_cinema.client.close()
        assert all(c.is_closed for c in made)

    asyncio.run(go())


def test_another_event_loop_gets_its_own_client():
    shared = SharedClient(timeout=1)

    async def get():
        return shared.get(), shared.get()

    first, again = asyncio.run(get())
    second, _ = asyncio.run(get())
    assert first is again and second is not first


# --- Spotify ---

@pytest.fixture
def spotify(monkeypatch, tmp_path):
    """The plugin over a pretend Spotify. .fail(n, error) makes the next n requests raise."""
    from plugins.media_spotify.plugin import SpotifyPlugin
    real, made, sent, failing = httpx.AsyncClient, [], [], []

    def answer(request):
        sent.append(request.method)
        if failing:
            raise failing.pop()
        return httpx.Response(204)

    def new(**options):
        made.append((real(transport=httpx.MockTransport(answer), **options), options["limits"].keepalive_expiry))
        return made[-1][0]
    monkeypatch.setattr(httpx, "AsyncClient", new)
    plugin = SpotifyPlugin({"data_dir": str(tmp_path)})

    async def token():
        return "t"
    monkeypatch.setattr(plugin, "get_valid_access_token", token)

    async def ask(method="GET"):
        return await plugin._make_api_request(method, "/me/player")
    return types.SimpleNamespace(plugin=plugin, ask=ask, made=made, sent=sent,
                                 fail=lambda n, error: failing.extend([error("closed")] * n))


def test_spotify_keeps_one_client_for_reads_and_briefly_one_for_commands(spotify):
    async def go():
        for method in ("GET", "GET", "PUT", "POST", "GET"):
            assert (await spotify.ask(method)).status_code == 204
        assert [keep for _, keep in spotify.made] == [30.0, 2.0]
        await spotify.plugin.teardown()
        assert all(client.is_closed for client, _ in spotify.made)

    asyncio.run(go())


@pytest.mark.parametrize("error", [httpx.RemoteProtocolError, httpx.ConnectError, httpx.ReadError, httpx.WriteError])
def test_a_read_is_tried_once_more_on_a_dropped_connection(spotify, error):
    async def go():
        spotify.fail(1, error)
        assert (await spotify.ask()).status_code == 204 and len(spotify.sent) == 2
        spotify.fail(2, error)
        assert await spotify.ask() is None and len(spotify.sent) == 4       # once, not for ever

    asyncio.run(go())


@pytest.mark.parametrize("method, error", [("POST", httpx.RemoteProtocolError), ("PUT", httpx.ReadError), ("GET", httpx.ReadTimeout)])
def test_a_command_or_a_slow_answer_is_never_sent_twice(spotify, method, error):
    async def go():
        spotify.fail(1, error)
        assert await spotify.ask(method) is None and spotify.sent == [method]

    asyncio.run(go())
