"""The talk screen's server side, against a pretend Gemini and a pretend toolbox."""

import asyncio
import json
import time
from contextlib import asynccontextmanager
from types import SimpleNamespace as N

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from core import live, toolbox

KEY = {"X-API-Key": "k"}


def msg(**k):
    c = {f: None for f in ("interrupted", "input_transcription", "output_transcription", "model_turn", "turn_complete")}
    content = {f: k.pop(f) for f in list(k) if f in c}
    return N(usage_metadata=None, go_away=k.get("go_away"), tool_call_cancellation=None, server_content=N(**{**c, **content}) if content else None,
             tool_call=N(function_calls=k["calls"]) if "calls" in k else None)


VOICE = msg(model_turn=N(parts=[N(inline_data=N(data=b"12" * 5000))]))


def call(name, id="c1", **args):
    return N(id=id, name=name, args=args)


class Gemini:
    """Plays each reply when something reaches it; records what it was sent."""

    def __init__(self, *replies):
        self.replies, self.got, self.inbox = list(replies), [], asyncio.Queue()

    async def send_realtime_input(self, **k):
        self.got.append(k)
        await self.inbox.put(1)

    async def send_tool_response(self, function_responses):
        self.got.append(function_responses[0])
        await self.inbox.put(1)

    async def receive(self):
        await self.inbox.get()
        for m in self.replies.pop(0) if self.replies else []:
            yield m
        yield msg(turn_complete=True)


@pytest.fixture
def talk(monkeypatch, tmp_path):
    monkeypatch.setenv("HOMEBOT_API_KEY", "k")
    monkeypatch.setenv("GEMINI_API_KEY", "g")
    monkeypatch.setattr(live, "USAGE", tmp_path / "u.json")
    monkeypatch.setenv("CINEMA_MCP_TOKEN", "x")      # the film tools leave themselves out without it
    monkeypatch.setattr(toolbox, "_specs", None)
    monkeypatch.setattr(live, "settings", lambda: {**live.DEFAULTS, "memory": False, "name": "Nova"})
    done = []

    async def run(name, args, channel, confirmed):
        done.append((name, args, confirmed))
        return {"home_control": "Confirmed: light.table is on, 40%", "cinema_find": json.dumps({"titles": [{"title": "Heat", "year": 1995, "overview": "x"}]})}.get(name, "ok")
    monkeypatch.setattr(toolbox, "call", run)
    monkeypatch.setattr(live.state_bus, "get_all_states", lambda: {"light.table": {}, "light.table_two": {}, "switch.desk": {}})
    app = FastAPI()
    app.include_router(live.router)

    def start(*replies):
        g = Gemini(*replies)

        @asynccontextmanager
        async def connect(model, config):
            g.config = config
            yield g
        monkeypatch.setattr(live, "make_client", lambda: N(aio=N(live=N(connect=connect))))
        return g, TestClient(app).websocket_connect("/api/live", headers=KEY)
    return N(start=start, done=done, app=app)


def until(ws, kind):
    seen = []
    while True:
        m = ws.receive()
        if m["type"] == "websocket.close":
            raise AssertionError(f"closed before {kind}: {seen}")
        d = json.loads(m["text"]) if m.get("text") else {"type": "sound", "size": len(m["bytes"])}
        seen.append(d)
        if d["type"] == kind:
            return d, seen


def until_turns(ws, n, seen):
    """Go on until n turns in all have ended: a turn may end before or after what its tool sends."""
    seen = list(seen)
    while sum(d["type"] == "turn" for d in seen) < n:
        seen += until(ws, "turn")[1]


def say(ws, text):
    ws.send_json({"type": "text", "text": text})


def test_no_key_no_talk(talk):
    with pytest.raises(WebSocketDisconnect):
        with TestClient(talk.app).websocket_connect("/api/live") as ws:
            ws.receive_json()


def test_sound_and_words_go_both_ways(talk):
    reply = [msg(output_transcription=N(text="Hi.")), msg(model_turn=N(parts=[N(inline_data=N(data=b"12"))]))]
    g, ws = talk.start(reply)
    with ws:
        assert until(ws, "ready")[0]["name"] == "Nova"
        ws.send_bytes(b"\0\1")
        _, seen = until(ws, "turn")
        assert [d["type"] for d in seen] == ["said", "sound", "turn"]
    assert g.got[0]["audio"].data == b"\0\1" and g.got[0]["audio"].mime_type == "audio/pcm;rate=16000"


def test_a_lamp_change_brings_its_own_card(talk):
    g, ws = talk.start([msg(calls=[call("home_control", device="table", action="on", brightness=40)])])
    with ws:
        until(ws, "ready")
        say(ws, "dim the table lamp")
        card, seen = until(ws, "card")
        assert card["card"] == {"kind": "devices", "entities": ["light.table"]}
        assert [d["state"] for d in seen if d["type"] == "tool"] == ["running", "done"]


def test_films_become_a_card_without_their_long_texts(talk):
    _, ws = talk.start([msg(calls=[call("cinema_find", action="search", query="heat")])])
    with ws:
        until(ws, "ready")
        say(ws, "find heat")
        assert until(ws, "card")[0]["card"]["titles"] == [{"title": "Heat", "year": 1995}]


def test_a_card_shown_before_a_word_still_gets_an_answer(talk):
    show = call("show", title="Tea", layout="list", items=[{"label": "Boil"}])
    for reply, wanted in (([msg(calls=[show])], "WHEN_IDLE"), ([msg(output_transcription=N(text="Sure.")), VOICE, msg(calls=[show])], "SILENT")):
        g, ws = talk.start(reply)
        with ws:
            until(ws, "ready")
            say(ws, "tea?")
            _, seen = until(ws, "card")
            until_turns(ws, 2, seen)
        assert g.got[-1].scheduling.value == wanted


def test_let_me_check_is_not_the_answer(talk, monkeypatch):
    async def history(*a):
        return "6.9 kWh", None
    monkeypatch.setattr(live, "history", history)
    show = call("show", title="Power", layout="list", items=[{"label": "Desk"}])
    late = msg(output_transcription=N(text="Let me check."))        # the words of the sound before the lookup
    g, ws = talk.start([VOICE, msg(calls=[call("home_history", what="power", range="week")])], [late, VOICE, msg(calls=[show])], [], [VOICE], [])
    with ws:
        until(ws, "ready")
        say(ws, "power?")
        until(ws, "card")
        assert until(ws, "sound")       # silence after the lookup: it is asked once more, and answers
        time.sleep(3)
    assert [r.scheduling.value for r in g.got if getattr(r, "name", "") == "show"] == ["WHEN_IDLE"]
    assert sum("say it now" in str(r) for r in g.got) == 1


@pytest.mark.parametrize("said,checking", [
    ("", True), ("Let me check the energy logs for you.", True), ("Checking on those power numbers for you.", True), ("I'll check those power logs for you.", True),
    ("Let me pull up ", True), ("Ek minute, dekhti hoon.", True), ("Let me check. It is quite clean today.", False), ("Let me check.You used 6.9 units.", False),
    ("Let me check your energy usage. the stats for you.", True), ("I cannot check the air quality right now.", False), ("Let me know if you need more.", False),
    ("The bedside lamp is on.", False), ("It's 26 degrees.", False), ("The printer is offline.", False)])
def test_what_counts_as_only_checking(said, checking):
    assert live.only_checking(said) is checking


def test_a_shown_card_is_cleaned(talk):
    items = [{"label": "Rice", "value": "1 cup", "symbol": "bomb", "evil": 1}, {"value": "no label"}, "junk"]
    g, ws = talk.start([msg(calls=[call("show", title="Khichdi", layout="bars", items=items)])])
    with ws:
        until(ws, "ready")
        say(ws, "recipe")
        card = until(ws, "card")[0]
        assert card["id"] == "show:khichdi" and card["card"]["layout"] == "list"
        assert card["card"]["items"] == [{"label": "Rice", "value": "1 cup"}]


GET = dict(action="download", imdb_id="tt1")


def test_a_download_waits_for_a_tapped_yes(talk):
    ask = [msg(calls=[call("cinema_get", **GET)])]
    g, ws = talk.start(ask, [], ask, [])
    with ws:
        until(ws, "ready")
        say(ws, "download it")
        c, seen = until(ws, "confirm")
        assert "download" in c["text"] and talk.done == []
        until_turns(ws, 2, seen)
        ws.send_json({"type": "confirm", "id": c["id"], "yes": True})
        until(ws, "confirmed")
        while until(ws, "tool")[0]["state"] != "done":
            pass
    assert talk.done == [("cinema_get", GET, True)]


def test_the_model_cannot_say_yes_for_the_person(talk):
    ask = [msg(calls=[call("cinema_get", **GET)])]
    _, ws = talk.start(ask, ask, [])         # it simply calls again
    with ws:
        until(ws, "ready")
        say(ws, "download it")
        for _ in range(3):
            until(ws, "turn")
    assert talk.done == []


def test_a_no_is_a_no(talk):
    ask = [msg(calls=[call("cinema_get", **GET)])]
    _, ws = talk.start(ask, [], ask, [])
    with ws:
        until(ws, "ready")
        say(ws, "download it")
        c, seen = until(ws, "confirm")
        until_turns(ws, 2, seen)
        ws.send_json({"type": "confirm", "id": c["id"], "yes": False})
        again, _ = until(ws, "confirm")
        assert again["id"] != c["id"]
    assert talk.done == []


def test_goodbye_and_silence_close_it(talk, monkeypatch):
    _, ws = talk.start([msg(calls=[call("end_conversation")])])
    with ws:
        until(ws, "ready")
        say(ws, "bye")
        assert until(ws, "closed")[0]["why"] == "goodbye"
    monkeypatch.setattr(live, "settings", lambda: {**live.DEFAULTS, "memory": False, "idle_seconds": 0.1})
    _, ws = talk.start()
    with ws:
        assert until(ws, "closed")[0]["why"] == "quiet"
    assert live.used_today() > 0


def test_old_talks_are_looked_up_not_carried(monkeypatch):
    from core import routes_assistant as ra

    async def facts():
        return [{"key": "city", "value": "Oslo"}]

    async def turns(prefix, *a, **k):
        return [{"role": "assistant", "content": "Sleep well", "at": "2026-12-24T03:17:00+05:30"}] if prefix == ra.VOICE_SESSION else []
    monkeypatch.setattr(ra, "visible_facts", facts)
    monkeypatch.setattr(ra, "recent_turns", turns)
    told = asyncio.run(live.background())
    assert "Oslo" in told and "Sleep well" not in told
    assert "24 Dec" in asyncio.run(live.earlier_talks())


def test_trimming_leaves_room_for_the_talk():
    assert live.TRIM_TO >= 18000 and live.TRIM_AT > live.TRIM_TO     # the instructions alone are about 10,000


def test_only_their_own_goodbye_closes_it(talk, monkeypatch):
    """25 Dec 2026: "suggest a good Hindi horror movie" was answered with "Sleep well" and a closed screen."""
    monkeypatch.setattr(live, "settings", lambda: {**live.DEFAULTS, "memory": False, "idle_seconds": 3})
    g, ws = talk.start([msg(calls=[call("end_conversation")])])
    with ws:
        until(ws, "ready")
        say(ws, "Can you suggest a good Hindi horror movie?")
        assert until(ws, "closed")[0]["why"] == "quiet"
    assert next(x for x in g.got if getattr(x, "name", "") == "end_conversation").response["result"].startswith("NOT CLOSED")


@pytest.mark.parametrize("text,yes", [
    ("Okay, good night Nova.", True), ("bye bye", True), ("That's all for now, thanks", True), ("Talk to you later", True), ("close the talk", True), ("शुभ रात्रि", True),
    ("Awesome.", False), ("Thank you", False), ("Can you suggest me a good Hindi horror movie?", False), ("Stop the music", False), ("Turn off the lamp", False), ("", False),
    ("Suggest a film with bye in its title that came out last year and is good for a group of friends at home", False)])
def test_what_counts_as_goodbye(text, yes):
    assert live.is_goodbye(text) is yes


def test_the_daily_limit_and_a_missing_gemini_are_said(talk, monkeypatch):
    live.note_use(60 * 60)
    _, ws = talk.start()
    with ws:
        assert "60 minutes" in until(ws, "error")[0]["text"]
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    monkeypatch.setattr(live, "used_today", lambda: 0)
    _, ws = talk.start()

    def broken():
        raise OSError("secret detail")
    monkeypatch.setattr(live, "make_client", broken)
    with ws:
        assert until(ws, "error")[0]["text"] == "Gemini didn’t answer. Try again in a moment."


def test_history_says_what_it_covers(monkeypatch):
    from core import routes_history

    async def energy(range):
        return {"buckets": [{"start": 0, "units": 1.5}], "units": 1.5, "previous_units": None, "plugs": {}, "cost": 11.2, "currency": "EUR"}
    monkeypatch.setattr(routes_history, "energy", energy)
    text, card = asyncio.run(live.history("power", "week"))
    assert "only the desk and workstation" in text and card["points"] == [{"at": 0, "value": 1.5}]
    assert asyncio.run(live.history("gold", "week"))[1] is None


def test_the_settings_file_builds_a_valid_config():
    cfg = asyncio.run(live.build_config({**live.DEFAULTS, "memory": False, "google_search": True}))
    names = [f.name for f in cfg.tools[0].function_declarations]
    assert {"show", "home_history", "home_control", "end_conversation"} <= set(names) and cfg.tools[1].google_search is not None
