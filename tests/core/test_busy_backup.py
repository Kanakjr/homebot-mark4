"""The Gemini backup: when it is used, exactly what leaves the Mac, and how it fails. The network is fake."""

import ast
import asyncio
import fcntl
import json
import time
from pathlib import Path

import httpx
import pytest

import test_quick_commands as quick
from core import agent, busy_backup
from core.toolbox import cinema
from test_quick_commands import home, put  # noqa: F401  (fake devices and plugins)

run = asyncio.run
ROOT = Path(__file__).resolve().parents[2]
SECRETS = ("PERSONA-SECRET", "MEMORY-SECRET", "OLD-LOCAL-CHAT", "192.168.9.9", "Someone's", "telegram-777123456",
           "secret-job-name", "10.1.2.3", "me@example.org")


def said(text):
    return {"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}, "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": 11, "candidatesTokenCount": 3, "totalTokenCount": 14}}


def wants(name, args):
    return {"candidates": [{"content": {"role": "model", "parts": [{"functionCall": {"name": name, "args": args}}]},
                            "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": 11, "candidatesTokenCount": 3, "totalTokenCount": 14}}


@pytest.fixture
def google(monkeypatch, tmp_path, home):
    """A fake Google, a fake history store, and Splash paused by a training."""
    state = tmp_path / "heavy"
    (state / "queue").mkdir(parents=True)
    monkeypatch.setenv("HEAVY_STATE_DIR", str(state))
    ticket = open(state / "queue" / "00000001.json", "w")
    json.dump({"kind": "training", "name": "secret-job-name"}, ticket)
    ticket.flush()
    fcntl.flock(ticket, fcntl.LOCK_EX)
    (state / "holder.json").write_text(json.dumps({"seq": 1, "since": time.time(), "phase": "active"}))

    class Google:
        requests, keys, replies, saved = [], [], [], []
        status = 200

        def pause_over(self):
            ticket.close()

    g = Google()

    async def handler(request):
        g.requests.append(json.loads(request.content))
        g.keys.append(request.headers.get("x-goog-api-key"))
        assert request.url.host == "generativelanguage.googleapis.com" and "test-key" not in str(request.url)
        if g.status != 200:
            return httpx.Response(g.status, json={"error": {"code": g.status, "message": "no test-key"}})
        reply = g.replies.pop(0) if g.replies else said("Hello.")
        if callable(reply):
            reply = await reply()
        return httpx.Response(200, json=reply)

    async def history(session_id, limit=10):
        return [{"role": "user", "content": "OLD-LOCAL-CHAT"}, {"role": "assistant", "content": "OLD-LOCAL-CHAT"}]

    async def save(session_id, role, content):
        g.saved.append((session_id, role, content))

    monkeypatch.setattr(busy_backup, "_transport", httpx.MockTransport(handler))
    monkeypatch.setattr(busy_backup, "USAGE_FILE", tmp_path / "usage.json")
    monkeypatch.setattr(busy_backup, "_history", {})
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    for name in ("BUSY_BACKUP", "BUSY_BACKUP_MODEL", "BUSY_BACKUP_DAILY_CAP", "CINEMA_MCP_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(agent, "get_chat_turns", history)
    monkeypatch.setattr(agent, "save_chat_turn", save)
    monkeypatch.setattr(agent, "get_persona_prompt", lambda: "PERSONA-SECRET")

    def local_model(*a, **k):
        raise AssertionError("the local model was used")

    monkeypatch.setattr(agent, "Agent", local_model)
    yield g
    if not ticket.closed:
        ticket.close()


def ask(text, session="telegram-777123456", **kw):
    kw.setdefault("person", True)
    return run(agent.run_chat(text, session_id=session, **kw))


def texts(body):
    return [(c["role"], p.get("text")) for c in body["contents"] for p in c["parts"]]


def test_exactly_what_is_sent(google):
    google.replies = [said("Paris."), said("About two million.")]
    first = ask("What is the capital of France?")
    ask("How many people live there?")
    assert first["source"] == "gemini" and first["response"] == f"Paris.\n\n{busy_backup.MARKER_BUSY}"
    assert first["usage"] == {"input_tokens": 11, "output_tokens": 3}
    body = google.requests[1]
    assert texts(body) == [("user", "What is the capital of France?"), ("model", "Paris."),
                           ("user", "How many people live there?")]
    assert body["systemInstruction"]["parts"] == [{"text": busy_backup.SYSTEM}]
    assert sorted(d["name"] for t in body["tools"] for d in t["functionDeclarations"]) == [
        "home_control", "home_state", "music", "now", "printer", "timer"]
    assert set(body) <= {"contents", "systemInstruction", "tools", "toolConfig", "generationConfig"}
    assert body["generationConfig"]["maxOutputTokens"] == 500
    sent = json.dumps(google.requests)
    for secret in SECRETS + ("test-key", '"stop"', '"devices"', '"remember"', "selfie_"):
        assert secret not in sent, secret
    assert google.keys == ["test-key", "test-key"]
    assert [s[1] for s in google.saved] == ["user", "assistant"] * 2


def test_cinema_tools_are_read_only(google, monkeypatch):
    from core import toolbox
    monkeypatch.setattr(toolbox, "_specs", {**toolbox.specs(), "cinema_find": cinema.cinema_find.__toolbox__,
                                            "cinema_mine": cinema.cinema_mine.__toolbox__,
                                            "cinema_get": cinema.cinema_get.__toolbox__})
    ask("hello there")
    names = {d["name"] for t in google.requests[0]["tools"] for d in t["functionDeclarations"]}
    assert {"cinema_find", "cinema_mine"} <= names and "cinema_get" not in names


def test_history_is_six_messages_of_its_own_and_can_be_cleared(google):
    for i in range(6):
        ask(f"question {i}")
    assert len(texts(google.requests[-1])) == 7
    assert texts(google.requests[-1])[0] == ("user", "question 2")
    ask("other chat", session="dash-1")
    assert texts(google.requests[-1]) == [("user", "other chat")]
    busy_backup.forget("telegram-777123456")
    ask("again")
    assert texts(google.requests[-1]) == [("user", "again")]


def test_identifiers_in_the_message_are_removed(google):
    ask("ping 10.1.2.3 and mail me@example.org at /Users/someone/file")
    assert texts(google.requests[0])[0][1] == "ping [ip] and mail [email] at [path]"


def test_a_tool_call_runs_through_the_toolbox_and_results_are_trimmed(google, home):
    home.replies["get_3d_printer_status"]["ams_trays"] = ["192.168.9.9"]
    google.replies = [wants("printer", {"action": "status"}), wants("now", {}), wants("music", {"action": "what"}),
                      said("All good.")]
    result = ask("how are things going")
    assert result["tools_used"] == ["printer", "now", "music"]
    sent = json.dumps(google.requests)
    assert "progress_percent" in sent and "Band" in sent
    for secret in ("192.168.9.9", "Someone's", "lan_host", "job_name", "vase", "mac_front_app"):
        assert secret not in sent, secret


def test_gemini_cannot_switch_a_protected_plug_off(google, home):
    google.replies = [wants("home_control", {"device": "desk", "action": "off"}), said("I could not.")]
    ask("please power down that thing by the window")
    assert home.sent == []
    assert "REFUSED" in json.dumps(google.requests[1])


def test_gemini_cannot_stop_a_print(google, home):
    google.replies = [wants("printer", {"action": "stop"}), said("I cannot.")]
    result = ask("abandon whatever is on the bed")
    assert home.calls == []
    assert result["source"] == "gemini" and "I cannot." in result["response"]


def test_local_commands_never_reach_google(google, home):
    result = ask("turn on the table lamp")
    assert result["source"] == "local" and result["tools_used"] == ["home_control"]
    assert google.requests == [] and [s[1] for s in google.saved] == ["user", "assistant"]


@pytest.mark.parametrize("text", [
    "send me a selfie", "take a photo of you", "draw a cat picture", "remember that I like tea",
    "what do you remember about me", "create a routine called reading", "show the camera",
    "Can you send me a selfie from a different cute angle?",
    "Can you surprise me with a spontaneous, candid photo of whatever you're doing right now?",
])
def test_excluded_things_wait_without_asking_google(google, text):
    result = ask(text)
    assert result["busy"] and "has to wait" in result["response"] and "secret-job-name" in result["response"]
    assert busy_backup.MARKER_BUSY not in result["response"] and google.requests == []


def test_a_photo_gets_the_busy_message(google):
    result = ask("what is this", image_data_uri="data:image/jpeg;base64,AAAA")
    assert result["busy"] and google.requests == []


@pytest.mark.parametrize("session,person", [
    ("skill_briefing", False), ("skill_briefing", True), ("telegram-1", False), ("voice-assistant", True),
])
def test_background_and_voice_model_messages_never_reach_google(google, home, session, person):
    for text in ("brief me", "turn on the table lamp"):
        result = ask(text, session=session, person=person)
        assert result["busy"] and "source" not in result
    assert google.requests == [] and home.sent == []


def test_person_is_off_unless_said(google):
    assert run(agent.run_chat("hello", session_id="x"))["busy"] and google.requests == []


def test_only_messages_a_person_sent_are_marked_so():
    marked, plain = [], []
    for path in sorted((ROOT / "core").rglob("*.py")):
        for fn in ast.walk(ast.parse(path.read_text())):
            if not isinstance(fn, ast.AsyncFunctionDef):
                continue
            for node in ast.walk(fn):
                if isinstance(node, ast.Call) and getattr(node.func, "id", "") in ("run_chat", "stream_chat"):
                    person = any(k.arg == "person" for k in node.keywords)
                    (marked if person else plain).append((path.name, fn.name))
    assert set(marked) == {("server.py", "chat_endpoint"), ("server.py", "chat_stream_endpoint"),
                           ("server.py", "_event_generator"), ("telegram_bot.py", "handle_photo"),
                           ("telegram_bot.py", "handle_text"), ("telegram_bot.py", "handle_voice")}
    assert {p for p, _ in plain} == {"routes_skills.py"}      # what is left: routines
    assert not any("run_chat" in p.read_text() or "busy_backup" in p.read_text() for p in (ROOT / "plugins").rglob("*.py"))


def test_stream_and_api_say_who_answered(google, home):
    from core import server

    async def go():
        google.replies.append(said("Hi."))
        chunks = [c async for c in agent.stream_chat("hello", session_id="d", person=True)]
        local = [c async for c in agent.stream_chat("turn on the table lamp", session_id="d", person=True)]
        api = await server.chat_endpoint(server.ChatRequest(message="hello", session_id="d"))
        stream = await server.chat_stream_endpoint(server.ChatRequest(message="hello", session_id="d"))
        return chunks, local, api, "".join([x async for x in stream.body_iterator])

    chunks, local, api, events = run(go())
    assert chunks == [f"Hi.\n\n{busy_backup.MARKER_BUSY}"] and chunks[0].source == "gemini"
    assert local == ["Table Lamp is on."] and local[0].source == "local"
    assert api["source"] == "gemini" and api["response"].endswith(busy_backup.MARKER_BUSY)
    assert '"source": "gemini"' in events and busy_backup.MARKER_BUSY in events


def test_the_marker_is_not_fed_to_the_local_model(monkeypatch):
    async def turns(session_id, limit=10):
        return [{"role": "assistant", "content": f"Paris.\n\n{busy_backup.MARKER_BUSY}"}]

    monkeypatch.setattr(agent, "get_chat_turns", turns)
    _, history = run(agent._load_message_history("x"))
    assert history[0].parts[0].content == "Paris."


@pytest.mark.parametrize("env", [{"BUSY_BACKUP": "off"}, {"GEMINI_API_KEY": ""}])
def test_off_or_no_key_is_todays_busy_message(google, monkeypatch, env):
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    for text in ("hello", "send me a selfie"):
        result = ask(text)
        assert result["busy"] and result["response"] == agent.chat_busy_message()
    assert google.requests == [] and google.saved == []


def test_not_used_when_splash_is_not_paused(google, monkeypatch):
    google.pause_over()        # asleep, slow or stopped by hand look like this: nothing from heavy

    async def never(*a):
        raise AssertionError("backup used")

    monkeypatch.setattr(busy_backup, "answer", never)
    with pytest.raises(AssertionError, match="local model was used"):
        ask("hello")
    assert google.requests == []
    assert ask("turn on the table lamp")["source"] == "local"      # local commands work either way


@pytest.mark.parametrize("status", [429, 500, 503, 400])
def test_an_error_is_the_busy_message_after_one_try(google, caplog, status):
    google.status = status
    result = ask("hello")
    assert result["busy"] and result["response"] == agent.chat_busy_message()
    assert len(google.requests) == 1 and "test-key" not in caplog.text


def test_timeout(google, monkeypatch):
    monkeypatch.setattr(busy_backup, "TIMEOUT_S", 0.3)

    async def slow():
        await asyncio.sleep(5)

    google.replies = [slow]
    assert ask("hello")["response"] == agent.chat_busy_message()


def test_after_a_tool_acted_it_does_not_say_nothing_happened(google, home, monkeypatch):
    monkeypatch.setattr(busy_backup, "TIMEOUT_S", 0.5)

    async def slow():
        await asyncio.sleep(5)

    google.replies = [wants("home_control", {"device": "table lamp", "action": "on"}), slow]
    result = ask("make the reading corner nice")
    assert home.sent and result["source"] == "gemini"
    assert "table lamp on: Confirmed: light.table_lamp is on" in result["response"]
    assert "can't think" not in result["response"] and result["response"].endswith(busy_backup.MARKER_BUSY)


def test_a_command_cut_off_by_the_timeout_is_reported_as_unconfirmed(google, monkeypatch):
    from core.plugin_manager import plugin_manager
    monkeypatch.setattr(busy_backup, "TIMEOUT_S", 0.3)
    done = []

    async def slow_bulb(*a, **k):
        await asyncio.sleep(0.6)
        done.append(1)
        return {"confirmed": True}

    monkeypatch.setattr(plugin_manager, "execute_action", slow_bulb)
    google.replies = [wants("home_control", {"device": "table lamp", "action": "on"})]

    async def go():
        result = await agent.run_chat("make it cosy", session_id="d", person=True)
        await asyncio.sleep(0.5)
        return result

    result = run(go())
    assert "sent, not confirmed" in result["response"] and done == [1]


def test_the_daily_cap_counts_every_request(google, monkeypatch):
    monkeypatch.setenv("BUSY_BACKUP_DAILY_CAP", "3")
    google.replies = [wants("home_state", {}), said("Fine.")]
    ask("how is the house")
    google.replies = [wants("home_state", {})] * 5
    looped = ask("how is the house again")
    assert looped["busy"] and len(google.requests) == 3
    assert ask("once more")["busy"] and len(google.requests) == 3
    google.replies = []
    busy_backup.USAGE_FILE.write_text(json.dumps({"date": "2000-01-01", "count": 99}))
    assert ask("a new day")["source"] == "gemini"


def test_a_model_stuck_in_a_loop_stops_at_four_requests(google):
    google.replies = [wants("home_state", {})] * 20
    assert ask("loop")["busy"] and len(google.requests) == 4


def test_a_broken_counter_sends_nothing(google):
    busy_backup.USAGE_FILE.write_text("{junk")
    assert ask("hello")["busy"] and google.requests == []


def test_voice_notes_while_busy(google, home, monkeypatch, tmp_path):
    from core import stt, telegram_bot
    model = tmp_path / "ggml.bin"
    model.write_bytes(b"x")
    replies, spoken = [], []
    heard = ["Turn on the table lamp."]

    class Message:
        voice = type("V", (), {"get_file": lambda self: _file()})()

        async def reply_text(self, text, **kw):
            replies.append(text)

    async def _file():
        class F:
            async def download_to_drive(self, custom_path):
                pass
        return F()

    async def transcribe(path):
        return stt.Transcription(heard[0], 1)

    class Typing:
        def __init__(self, *a):
            pass

        async def __aenter__(self):
            pass

        async def __aexit__(self, *a):
            pass

    async def speak(**kw):
        spoken.append(kw)

    update = type("U", (), {"effective_user": type("P", (), {"id": 1, "first_name": "T"})(), "message": Message(),
                            "effective_chat": type("C", (), {"id": 5})()})()
    context = type("X", (), {"bot": None})()
    monkeypatch.setattr(telegram_bot, "_is_authorized", lambda i: True)
    monkeypatch.setattr(telegram_bot, "transcribe_file", transcribe)
    monkeypatch.setattr(telegram_bot, "TypingContext", Typing)
    monkeypatch.setattr(telegram_bot, "generate_and_send_voice_note", speak)
    monkeypatch.setattr(telegram_bot, "whisper_model", lambda: str(model))

    run(telegram_bot.handle_voice(update, context))
    assert "Table Lamp is on." in replies[-1] and home.sent and spoken == []

    heard[0] = ""
    run(telegram_bot.handle_voice(update, context))
    assert replies[-1] == agent.chat_busy_message() and google.requests == []

    monkeypatch.setattr(telegram_bot.os.path, "getsize", lambda p: 1_600_000_000)
    heard[0] = "hello"
    run(telegram_bot.handle_voice(update, context))
    assert replies[-1] == agent.chat_busy_message() and google.requests == []

    # the "(Gemini)" line is read on screen, not spoken: a full answer and a cut-off one
    for marked in (f"All quiet.\n\n{busy_backup.MARKER_ALWAYS}",
                   busy_backup._partial([{"what": "home_control", "result": "done"}])):
        async def answered(*a, **kw):
            return {"response": marked}

        async def voice():
            await telegram_bot.handle_voice(update, context)
            await asyncio.sleep(0)          # the voice note is queued as a task

        monkeypatch.setattr(telegram_bot, "chat_busy_message", lambda: None)
        monkeypatch.setattr(telegram_bot, "run_chat", answered)
        run(voice())
        assert "(Gemini" in replies[-1]
        assert spoken[-1]["text"] == busy_backup.unmarked(marked) and "(Gemini" not in spoken[-1]["text"]


@pytest.mark.parametrize("text", [
    "what does tomorrow look like", "how much memory does the Mac have", "which film won best picture",
    "what did I watch last night", "do I look like a morning person",
])
def test_ordinary_questions_are_not_told_to_wait(text):
    assert not busy_backup.has_to_wait(text)


def test_a_cut_off_cinema_answer_is_not_called_a_failure():
    assert "narrower" in busy_backup._cinema_fields("x" * 6000)
