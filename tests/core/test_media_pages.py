"""Music and Cinema pages: what is sent to Spotify and Cinema, and what is said when they refuse. All pretend."""

import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from core import routes_cinema as c
from core import routes_music as m


@pytest.fixture
def web():
    app = FastAPI()
    app.include_router(c.router)
    app.include_router(m.router)
    return TestClient(app)


# --- Cinema ---

@pytest.fixture
def cinema(monkeypatch):
    """A pretend Cinema. .answer is (status, body); .asked collects what it was sent."""
    class Fake:
        answer, asked, down = (200, {"ok": True}), [], False

        def handle(self, request):
            if self.down:
                raise httpx.ConnectError("no")
            self.asked.append((str(request.url), request.headers["authorization"], json.loads(request.content)))
            status, body = self.answer
            return httpx.Response(status, json=body) if isinstance(body, dict) else httpx.Response(status, text=body)
    fake = Fake()
    fake.asked = []
    real = httpx.AsyncClient
    monkeypatch.setattr(c.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(fake.handle), **k))
    monkeypatch.setenv("CINEMA_MCP_TOKEN", "test")
    monkeypatch.setenv("CINEMA_MCP_URL", "http://cinema.test:3002/api/mcp")
    c.kept.clear()
    return fake


def test_requests_reach_cinema_as_its_plugin_expects(web, cinema):
    assert web.post("/api/cinema/play", json={"screen": "mac", "id": "tt1", "type": "series", "season": 0, "episode": 5, "from_start": True}).status_code == 200
    assert cinema.asked.pop() == ("http://cinema.test:3002/api/homebot", "Bearer test",
                                  {"do": "play", "screen": "mac", "id": "tt1", "type": "series", "season": 0, "episode": 5, "fromStart": True})
    web.post("/api/cinema/control", json={"screen": "mac", "action": "seek", "seconds": 0})
    assert cinema.asked.pop()[2] == {"do": "control", "screen": "mac", "action": "seek", "seconds": 0}
    for query, body in (("mood=scary&type=series", {"do": "foryou", "mood": "scary", "type": "series"}), ("mood=saved", {"do": "saved"}),
                        ("q=dune", {"do": "search", "query": "dune"}), ("q=d", {"do": "foryou", "mood": "all"})):
        web.get(f"/api/cinema/titles?{query}")
        assert cinema.asked.pop()[2] == body


def test_only_real_titles_and_buttons_are_passed_on(web, cinema):
    for path, body in (("play", {"screen": "mac", "id": "../x", "type": "movie"}), ("play", {"screen": "mac", "id": "tt1", "type": "channel"}),
                       ("control", {"screen": "mac", "action": "navigate"}), ("control", {"screen": "mac", "action": "volume", "volume": 300})):
        assert web.post(f"/api/cinema/{path}", json=body).status_code == 422
    assert web.get("/api/cinema/title/movie/nope").status_code == 422
    assert not cinema.asked


@pytest.mark.parametrize("answer, status, said", [
    ((401, {"error": "unauthorized"}), 503, c.OLD), ((404, "<h1>404</h1>"), 503, c.OLD),
    ((403, {"error": "not_allowed", "message": "Turn it on"}), 409, "Turn it on"),
    ((409, {"error": "screen_closed", "message": "Not open"}), 409, "Not open"), ((502, "bad"), 502, "Cinema could not do that")])
def test_refusals_say_why_and_never_look_like_a_wrong_homebot_key(web, cinema, answer, status, said):
    cinema.answer = answer
    r = web.get("/api/cinema/screens")
    assert (r.status_code, r.json()["detail"]) == (status, said)


def test_cinema_off(web, cinema, monkeypatch):
    cinema.down = True
    assert web.get("/api/cinema/home").json()["detail"] == "Cinema isn’t answering"
    monkeypatch.delenv("CINEMA_MCP_TOKEN")
    assert web.get("/api/cinema/home").status_code == 503


# --- Music ---

def track(name, artist="Someone", album="Album", uri=None):
    return {"uri": uri or f"spotify:track:{name}", "name": name, "duration_ms": 61_000, "artists": [{"name": artist}],
            "album": {"name": album, "images": [{"url": "big", "width": 640}, {"url": "mid", "width": 300}, {"url": "small", "width": 64}]}}


class Spotify:
    is_ready = True

    def __init__(self):
        self.did, self.fail, self.calls = [], False, []

    async def _make_api_request(self, method, endpoint, params=None):
        self.calls.append(endpoint)
        if self.fail:
            return None
        p = params or {}
        if endpoint == "/me/top/tracks":
            items = {"short_term": [track("A"), track("Tum Hi Ho", album="Aashiqui 2 (Original Motion Picture Soundtrack)")], "medium_term": [track("A")],
                     "long_term": [track("B"), track('Kun Faya Kun (From "Rockstar")')]}[p["time_range"]]
        elif endpoint == "/me/player/recently-played":
            items = [{"track": track("C")}, {"track": track("C", uri="spotify:track:other")}, {"track": {"uri": "spotify:episode:1"}}]
        elif endpoint == "/me/playlists":
            items = [{"uri": f"spotify:playlist:{i}", "name": f"P{i}", "owner": {"display_name": "me"}, "tracks": {"total": i}, "images": None} for i in range(69)][p["offset"]:p["offset"] + 50]
            return httpx.Response(200, json={"items": items, "next": "more" if p["offset"] == 0 else None})
        elif endpoint == "/search":
            hit = {"Real Song Known": track("Real Song", "Known"), "Wrong Song Known": track("Karaoke", "Tribute")}.get(p["q"])
            return httpx.Response(200, json={"tracks": {"items": [hit] if hit else []}})
        elif endpoint == "/me/player/queue":
            return httpx.Response(200, json={"queue": [track("N")]})
        else:
            items = []
        return httpx.Response(200, json={"items": items, "next": None})

    async def handle_action(self, entity, action, params):
        self.did.append((entity, action, params))


@pytest.fixture
def spotify(monkeypatch):
    fake = Spotify()
    monkeypatch.setattr(m, "spotify", lambda: fake)

    async def no_db():
        raise ConnectionError      # the page must do without the hours
    monkeypatch.setattr(m, "get_db_pool", no_db)
    m._kept.clear()
    return fake


def test_crates_tapes_and_no_invented_hours(web, spotify):
    d = web.get("/api/music").json()
    got = {x["id"]: [s["title"] for s in x["songs"]] for x in d["crates"]}
    assert got == {"repeat": ["A", "Tum Hi Ho"], "film": ["Tum Hi Ho", 'Kun Faya Kun (From "Rockstar")'],
                   "always": ["B", 'Kun Faya Kun (From "Rockstar")'], "recent": ["C"]}      # once each, no podcasts
    assert len(d["tapes"]) == 69 and d["tapes"][0]["art"] is None
    assert d["crates"][0]["songs"][0] == {"uri": "spotify:track:A", "title": "A", "artist": "Someone", "album": "Album", "art": "big", "seconds": 61}
    assert d["hours"] == {"minutes": [], "since": None}


def test_shelves_are_kept_and_survive_spotify_going_quiet(web, spotify, monkeypatch):
    web.get("/api/music")
    n = len(spotify.calls)
    web.get("/api/music")
    assert len(spotify.calls) == n
    spotify.fail = True
    kept = m._kept.values["crates"]
    m._kept.values["crates"] = (kept[0] - 7200, kept[1])
    assert web.get("/api/music").status_code == 200
    m._kept.clear()
    assert web.get("/api/music").status_code == 502


def test_listening_minutes_skip_gaps():
    t = datetime(2026, 12, 1, 4, 30, tzinfo=timezone.utc)
    s = timedelta(seconds=1)
    on = m.by_hour([(t, 1), (t + 30 * s, 1), (t + 60 * s, 0), (t + 90 * s, 1), (t + timedelta(hours=3), 0)], timezone.utc)
    assert on[4] == 2.0 and sum(on) == 2.0        # a minute of music, a pause, then one reading before a three hour gap


def test_a_mood_plays_only_songs_spotify_really_has(web, spotify, monkeypatch):
    async def pick(text, artists):
        return {"line": "Slow ones.", "songs": [{"title": "Real Song", "artist": "Known"}, {"title": "Wrong Song", "artist": "Known"}, {"title": "Nothing", "artist": "X"}, "junk"]}
    monkeypatch.setattr(m, "choose", pick)
    d = web.post("/api/music/mood", json={"text": "late night drive"}).json()
    assert d["line"] == "Slow ones." and [s["title"] for s in d["songs"]] == ["Real Song"]
    assert spotify.did == [(m.PLAYER, "play", {"uris": ["spotify:track:Real Song"]})]

    async def none(text, artists):
        return {"line": "", "songs": [{"title": "Nothing", "artist": "X"}]}
    monkeypatch.setattr(m, "choose", none)
    assert web.post("/api/music/mood", json={"text": "late"}).status_code == 409

    async def broken(text, artists):
        raise asyncio.TimeoutError
    monkeypatch.setattr(m, "choose", broken)
    assert web.post("/api/music/mood", json={"text": "late"}).status_code == 502
    assert len(spotify.did) == 1


def test_next_songs(web, spotify):
    assert [s["title"] for s in web.get("/api/music/next").json()["songs"]] == ["N"]
