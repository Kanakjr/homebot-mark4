"""Play on a speaker that is asleep, against a pretend Spotify."""

import asyncio

import httpx
import pytest

from plugins.media_spotify import plugin as spotify
from plugins.media_spotify.plugin import SpotifyPlugin

ECHO = {"id": "echo", "name": "Echo", "is_active": False}


class Fake:
    """Refuses Play until playback was moved to the speaker, as a sleeping Echo does."""

    def __init__(self, devices=(ECHO,), wakes_after=0, active=None, playing=False, refuse=0, asleep=0):
        self.devices, self.wakes_after, self.active, self.playing = list(devices), wakes_after, active, playing
        self.refuse, self.asleep = refuse, asleep
        self.moved, self.log, self.delay = None, [], 0.0

    async def __call__(self, method, endpoint, params=None, json_data=None):
        await asyncio.sleep(self.delay)
        if method == "PUT":
            self.log.append((endpoint, json_data))
        if endpoint == "/me/player/devices":
            return httpx.Response(200, json={"devices": self.devices})
        if endpoint == "/me/player" and method == "PUT":
            if json_data["play"] or self.asleep > 0:      # a real Echo Dot refuses to be moved to and played in one step
                self.asleep -= 1
                return httpx.Response(404, json={"error": {"message": "Not found."}})
            self.moved = json_data["device_ids"][0]
            return httpx.Response(204)
        if endpoint == "/me/player":
            if self.moved and self.moved != self.active:
                if self.wakes_after == 0:
                    self.active, self.playing = self.moved, False
                self.wakes_after -= 1
            if not self.active:
                return httpx.Response(204)
            return httpx.Response(200, json={"is_playing": self.playing, "device": {"id": self.active, "is_active": True}})
        if endpoint.startswith("/me/player/play"):
            if not self.active or self.refuse > 0:
                self.refuse -= 1
                return httpx.Response(404, json={"error": {"message": "Not found."}})
            self.playing = True
            return httpx.Response(204)
        raise AssertionError(endpoint)


def run(fake, *calls, before=None):
    async def go():
        p = SpotifyPlugin({})
        p._make_api_request = fake
        if before:
            before(p)
        return await asyncio.gather(*(p.handle_action("media_player.spotify", a, q) for a, q in calls))
    return asyncio.run(go())


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    monkeypatch.setattr(spotify, "WAKE_PAUSE", 0.01)


PLAY = ("play", {})
MOVE = ("/me/player", {"device_ids": ["echo"], "play": False})
START = ("/me/player/play?device_id=echo", None)


@pytest.mark.parametrize("action", ["play", "toggle"])
def test_a_sleeping_speaker_is_woken_by_the_first_press(action):
    f = Fake(wakes_after=2)
    run(f, (action, {}))
    assert f.playing and f.log == [MOVE, START]


def test_a_speaker_that_is_slow_to_answer_is_asked_again():
    f = Fake(asleep=2)
    run(f, PLAY)
    assert f.playing and f.log == [MOVE, MOVE, MOVE, START]


def test_a_wrong_idea_of_what_is_active_does_not_matter():
    f = Fake()
    run(f, PLAY, before=lambda p: p._latest_playback.update(device={"id": "old", "is_active": True}))
    assert f.playing


def test_an_active_speaker_is_not_moved_unless_it_refuses():
    f = Fake(active="echo")
    run(f, PLAY)
    assert f.log == [("/me/player/play", None)]
    f = Fake(active="echo", refuse=1)
    run(f, PLAY)
    assert f.playing and MOVE in f.log


def test_two_quick_presses_start_it_once():
    f = Fake(wakes_after=1)
    assert len(run(f, PLAY, PLAY)) == 2
    assert f.log == [MOVE, START]


def test_a_chosen_song_waits_for_the_speaker():
    f = Fake(wakes_after=1)
    run(f, ("play", {"uris": ["spotify:track:x"]}))
    assert f.log == [("/me/player", {"device_ids": ["echo"], "play": False}),
                     ("/me/player/play?device_id=echo", {"uris": ["spotify:track:x"]})]


def test_a_named_speaker_is_used_even_when_another_is_active():
    f = Fake(active="mac")
    run(f, ("play", {"device_id": "echo"}))
    assert f.active == "echo" and f.playing


def test_the_last_used_speaker_is_preferred_and_unusable_ones_are_skipped():
    devices = [{"id": None}, {"id": "tv", "is_restricted": True}, {"id": "mac"}, ECHO]
    f = Fake(devices)
    run(f, PLAY)
    assert f.active == "mac"
    f = Fake(devices)
    run(f, PLAY, before=lambda p: setattr(p, "_last_device", "echo"))
    assert f.active == "echo"


@pytest.mark.parametrize("fake, words", [
    (Fake(devices=[]), "No Spotify speaker"),
    (Fake(wakes_after=99), "did not wake up"),
    (Fake(refuse=99), "refused"),
])
def test_a_failure_is_reported(fake, words):
    with pytest.raises(RuntimeError, match=words):
        run(fake, PLAY)


def test_it_gives_up_before_the_app_does(monkeypatch):
    monkeypatch.setattr(spotify, "WAKE_LIMIT", 0.05)
    f = Fake()
    f.delay = 0.04
    with pytest.raises(RuntimeError, match="in time"):
        run(f, PLAY)
