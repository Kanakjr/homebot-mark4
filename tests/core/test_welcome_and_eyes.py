"""The door is noticed within a second or two, and the camera's pictures reach Gemini safely."""
import asyncio
import base64
import time
from types import SimpleNamespace as N

from core import live, spend
from core.state_bus import state_bus
from plugins.lan_tapo.plugin import TapoPlugin

JPEG = b"\xff\xd8\xff" + b"x" * 50


def test_a_door_is_seen_long_before_the_next_full_round(monkeypatch):
    contact, heard = N(is_open=False), []

    async def update():
        pass

    async def set_state(eid, state, attributes=None, **k):
        heard.append((eid, state, attributes))
    monkeypatch.setattr(state_bus, "set_state", set_state)
    real = asyncio.sleep
    monkeypatch.setattr("plugins.lan_tapo.plugin.asyncio.sleep", lambda s: real(s / 100))
    plugin = TapoPlugin({})
    child = N(modules={"ContactSensor": contact}, update=update, alias="Room Door", sys_info={"status": "online"})
    plugin._devices = {"hub": N(children=[child])}

    async def go():
        plugin._door_task = asyncio.create_task(plugin._watch_doors())
        await real(0.05)
        assert heard == []              # nothing to say until it changes
        contact.is_open = True
        await real(0.05)
        child.sys_info["status"] = "offline"
        contact.is_open = False         # what an offline sensor says is not news
        await real(0.05)
        await plugin.teardown()
    asyncio.run(go())
    assert heard == [("binary_sensor.room_door", "on", {"open": True, "available": True})]


def test_only_real_pictures_and_one_a_second():
    sent = []

    async def send(**k):
        sent.append(k["video"].data)
    talk = live.Talk.__new__(live.Talk)
    talk.last_look = 0.0
    session, good = N(send_realtime_input=send), base64.b64encode(JPEG).decode()

    async def go():
        for bad in (None, 5, "not base64!", base64.b64encode(b"GIF89a").decode(), "A" * 700_000):
            await talk._look(session, bad)
        assert sent == []
        await talk._look(session, good)
        await talk._look(session, good)             # too soon
        talk.last_look = time.monotonic() - 1
        await talk._look(session, good)
    asyncio.run(go())
    assert sent == [JPEG, JPEG]


def test_the_new_voice_model_has_a_price():
    assert spend.price("gemini-live-1", {"in_audio": 1_000_000}) == 3


def test_she_is_told_in_words_what_the_room_camera_shows(monkeypatch):
    order, talk = [], live.Talk.__new__(live.Talk)
    talk.spoken = talk.owed = 0

    async def picture():
        return JPEG

    async def words(p):
        assert p == JPEG
        return "A figure in a red jacket."

    async def app(kind, **k):
        order.append((kind, k.get("card", {}).get("kind") or k.get("state")))

    async def frame(**k):
        order.append(("picture", k["video"].data))

    async def answer(function_responses):
        order.append(("answer", function_responses[0].response["result"]))
    monkeypatch.setattr(live, "room_picture", picture)
    monkeypatch.setattr(live, "describe", words)
    talk.send = app
    session = N(send_realtime_input=frame, send_tool_response=answer)
    call = N(id="1", name="room_camera", args={})
    asyncio.run(talk._tool(session, call))
    assert order == [("tool", "running"), ("card", "camera"), ("picture", JPEG), ("tool", "done"),
                     ("answer", "The room camera shows this right now: A figure in a red jacket.")]

    async def broken():
        raise OSError
    monkeypatch.setattr(live, "room_picture", broken)
    order.clear()
    asyncio.run(talk._tool(session, call))
    assert order == [("tool", "running"), ("tool", "failed"), ("answer", "FAILED: OSError")]
