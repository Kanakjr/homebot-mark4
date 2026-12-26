"""The live socket (/ws/events) and event stream, with a pretend client. No server, devices or database."""
import asyncio
import json

import pytest

from core import server
from core.state_bus import StateBus


class Socket:
    """A pretend app. stuck=True: it has stopped reading, so a send never returns after the snapshot."""

    def __init__(self, stuck=False):
        self.headers, self.query_params, self.scope = {}, {}, {"path": "/ws/events"}
        self.sent, self.closed, self.stuck = [], None, stuck
        self.incoming: asyncio.Queue = asyncio.Queue()

    async def accept(self):
        pass

    async def send_json(self, data):
        if self.stuck and data["type"] != "init":
            await asyncio.Event().wait()
        self.sent.append(data)

    async def receive_json(self):
        got = await self.incoming.get()
        if isinstance(got, Exception):
            raise got
        return got

    async def close(self, code=1000):
        self.closed = code


@pytest.fixture
def bus(monkeypatch):
    bus = StateBus()
    bus._running = True
    monkeypatch.setattr(server, "state_bus", bus)
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", "")
    return bus


async def settle():
    for _ in range(20):
        await asyncio.sleep(0)


async def change(bus, n):
    for i in range(n):
        await bus.set_state("sensor.x", str(i), persist_metrics=False)


@pytest.mark.parametrize("stuck", [True, False])
def test_a_client_that_falls_behind_is_disconnected(bus, stuck):
    async def go():
        ws = Socket(stuck)
        endpoint = asyncio.create_task(server.websocket_events_endpoint(ws))
        await settle()
        await change(bus, 500)          # all at once: more than its queue holds
        await asyncio.wait_for(endpoint, 3)
        assert ws.closed == 1013        # "try again": the app reconnects and gets a new snapshot
        assert not bus._subscribers

    asyncio.run(go())


def test_a_client_that_leaves_is_cleaned_up(bus):
    async def go():
        ws = Socket()
        before = len(asyncio.all_tasks())
        endpoint = asyncio.create_task(server.websocket_events_endpoint(ws))
        await settle()
        ws.incoming.put_nowait(RuntimeError("gone"))
        await asyncio.wait_for(endpoint, 3)
        await settle()      # the cancelled loops take a turn to finish
        assert not bus._subscribers and len(asyncio.all_tasks()) == before

    asyncio.run(go())


def test_the_event_stream_ends_when_it_falls_behind(bus):
    async def go():
        got = []

        async def read():
            async for event in bus.subscribe():
                got.append(event)

        reader = asyncio.create_task(read())
        await settle()
        await change(bus, 500)
        await asyncio.wait_for(reader, 3)       # it ends, so the client reconnects
        assert not bus._subscribers

    asyncio.run(go())


# --- Unchanged updates are not sent again ---

async def lamp(bus, state="on", **attrs):
    await bus.set_state("light.a", state, attrs, persist_metrics=False)


def heard(ws):
    return [(m["entity"]["entity_id"], m["entity"]["state"]) for m in ws.sent if m["type"] == "state_changed"]


@pytest.fixture
def clock(monkeypatch):
    from core import repeats
    now = [1000.0]
    monkeypatch.setattr(repeats.time, "monotonic", lambda: now[0])
    return now


def live(bus, steps):
    """Connect two apps to a lamp that is on, run the steps, and return what each was sent."""
    async def go():
        await lamp(bus, brightness=10)
        apps = [Socket(), Socket()]
        tasks = [asyncio.create_task(server.websocket_events_endpoint(a)) for a in apps]
        await settle()
        await steps()
        await settle()
        for a in apps:
            a.incoming.put_nowait(RuntimeError("gone"))
        await asyncio.wait(tasks, timeout=3)
        assert heard(apps[0]) == heard(apps[1])
        return heard(apps[0])

    return asyncio.run(go())


def test_an_unchanged_update_is_not_sent_but_a_change_is(bus, clock):
    async def steps():
        await lamp(bus, brightness=10)      # as in the snapshot
        await lamp(bus, "off")
        await settle()
        await lamp(bus, "off")
        await lamp(bus, "off", brightness=20)

    assert live(bus, steps) == [("light.a", "off"), ("light.a", "off")]
    assert bus.get_state("light.a")["attributes"] == {"brightness": 20}


def test_an_unchanged_entity_is_still_reported_now_and_then(bus, clock):
    async def steps():
        clock[0] += 30
        await lamp(bus)                 # nothing new, and not a minute yet
        await settle()
        clock[0] += 29
        await lamp(bus)
        await settle()
        clock[0] += 2
        await lamp(bus)
        await settle()
        await lamp(bus)

    assert live(bus, steps) == [("light.a", "on")]


def test_the_first_update_after_an_action_is_always_sent(bus, clock):
    bus.aliases["light.a"] = ["light.alias"]

    async def steps():
        bus.mark_action("light.a")
        await lamp(bus)
        await settle()
        await lamp(bus)

    assert live(bus, steps) == [("light.alias", "on"), ("light.a", "on")]


def test_an_action_marks_the_entity_before_and_after_even_when_it_fails(bus, monkeypatch):
    from core import plugin_manager as pm
    seen = []

    class Plugin:
        async def handle_action(self, entity_id, action, params):
            seen.append(bus.acted.get(entity_id))
            raise RuntimeError("no answer")

    monkeypatch.setattr(pm, "state_bus", bus)
    manager = pm.PluginManager()
    manager._plugins["p"], manager._entity_plugin_map["light.a"] = Plugin(), "p"
    with pytest.raises(RuntimeError):
        asyncio.run(manager.execute_action("light.a", "turn_on"))
    assert seen[0] and bus.acted["light.a"] > seen[0]


def test_the_event_stream_skips_repeats_too_and_cleans_up(bus, clock):
    class Request:
        headers = {"accept": "text/event-stream"}

        async def is_disconnected(self):
            return False

    async def go():
        response = await server.get_or_stream_events(Request())
        body, got = response.body_iterator, []

        async def read():
            async for event in body:
                got.append(json.loads(event["data"])["new_state"]["state"])

        reader = asyncio.create_task(read())
        await settle()
        for state in ("on", "on", "off"):
            await lamp(bus, state)
        await settle()
        assert got == ["on", "off"]
        reader.cancel()
        await asyncio.gather(reader, return_exceptions=True)
        await body.aclose()
        await settle()
        assert not bus._subscribers

    asyncio.run(go())


def test_spotify_actions_outside_the_usual_path_are_noted(bus, monkeypatch):
    from core import routes_music
    from plugins.media_spotify import routes as spotify_routes

    class Plugin:
        async def handle_action(self, *a):
            return {}

    async def pick(text, artists):
        return {"songs": [{"title": "T", "artist": "A"}]}

    async def found(wanted):
        return {"uri": "spotify:track:t", "name": "T"}

    async def artists(*a):
        return {}
    monkeypatch.setattr(routes_music, "state_bus", bus)
    monkeypatch.setattr(spotify_routes, "state_bus", bus)
    monkeypatch.setattr(routes_music, "spotify", Plugin)
    monkeypatch.setattr(routes_music, "choose", pick)
    monkeypatch.setattr(routes_music, "find", found)
    monkeypatch.setattr(routes_music, "keep", artists)
    monkeypatch.setattr(server.plugin_manager, "get_plugin", lambda _id: Plugin())

    asyncio.run(spotify_routes.spotify_transfer(spotify_routes.SpotifyTransferRequest(device_id="d")))
    first = bus.acted["media_player.spotify"]
    asyncio.run(routes_music.mood(routes_music.Mood(text="calm")))
    assert bus.acted["media_player.spotify"] > first
