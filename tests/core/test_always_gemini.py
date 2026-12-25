"""BUSY_BACKUP=always: there is no local model. A person's text goes local commands first, then Gemini; nothing
tries the local model; every failure is said plainly. Fake devices, fake Google, dead local port."""

import asyncio
import time

import httpx
import pytest

from core import agent, busy_backup, heavy_state, routes_skills
from test_busy_backup import SECRETS, ask, google, said, texts, wants  # noqa: F401
from test_quick_commands import home  # noqa: F401

run = asyncio.run


@pytest.fixture
def always(google, monkeypatch):
    """No heavy job, no local model. agent.Agent already raises if the local model is used."""
    google.pause_over()
    monkeypatch.setenv("BUSY_BACKUP", "always")
    return google


def test_chat_goes_to_gemini_with_true_wording(always):
    always.replies = [said("Paris."), said("Rome.")]
    first = ask("What is the capital of France?")
    ask("And of Italy?")
    assert first["source"] == "gemini" and first["response"] == "Paris.\n\n(Gemini)" and "busy" not in first
    body = always.requests[1]
    assert body["systemInstruction"]["parts"] == [{"text": busy_backup.SYSTEM_ALWAYS}]
    assert "busy" not in busy_backup.SYSTEM_ALWAYS
    assert texts(body) == [("user", "What is the capital of France?"), ("model", "Paris."), ("user", "And of Italy?")]
    sent = str(always.requests)
    for secret in SECRETS:
        assert secret not in sent, secret
    assert set(body) <= {"contents", "systemInstruction", "tools", "toolConfig", "generationConfig"}
    assert [s[1] for s in always.saved] == ["user", "assistant"] * 2


def test_local_commands_still_win(always, home):
    result = ask("turn on the table lamp")
    assert result["source"] == "local" and home.sent and always.requests == []


def test_while_a_job_runs_it_is_still_always_mode(google, monkeypatch):
    monkeypatch.setenv("BUSY_BACKUP", "always")
    assert ask("hello")["response"] == "Hello.\n\n(Gemini)"


@pytest.mark.parametrize("mode", ["gemini", "off"])
def test_the_other_settings_go_back_to_the_local_model(google, monkeypatch, mode):
    google.pause_over()
    monkeypatch.setenv("BUSY_BACKUP", mode)
    with pytest.raises(AssertionError, match="local model was used"):
        ask("hello")
    assert google.requests == []


@pytest.mark.parametrize("text", ["send me a selfie", "remember that I like tea", "create a routine called reading"])
def test_excluded_things_are_not_available(always, text):
    reply = ask(text)["response"]
    assert "need a local model" in reply and "busy" not in reply and always.requests == []


def test_a_photo_is_refused_plainly(always):
    result = ask("what is this", image_data_uri="data:image/jpeg;base64,AAAA")
    assert "can't look at pictures" in result["response"] and always.requests == [] and always.saved == []


@pytest.mark.parametrize("session,person", [("skill_briefing", False), ("skill_briefing", True),
                                            ("telegram-1", False), ("voice-shared", True)])
def test_scheduled_and_background_prompts_never_reach_google(always, home, session, person):
    for text in ("brief me", "turn on the table lamp"):
        result = ask(text, session=session, person=person)
        assert result["busy"] and result["response"] == agent._NEEDS_MODEL
    assert always.requests == [] and home.sent == [] and always.saved == []


def test_an_ai_routine_says_it_did_not_run(always, home, monkeypatch):
    async def notify(*a, **k):
        raise AssertionError("announced a routine that did not run")

    monkeypatch.setattr(routes_skills, "send_telegram_notification", notify)
    reply = ask("run morning briefing")["response"]
    assert "needs a local model" in reply and always.requests == []
    said_back = run(agent.execute_skill("morning_briefing"))
    assert "did not run" in said_back and "executed" not in said_back


def fails_with(monkeypatch, make):
    calls = []

    async def handler(request):
        calls.append(1)
        return await make(request)

    monkeypatch.setattr(busy_backup, "_transport", httpx.MockTransport(handler))
    return calls


@pytest.mark.parametrize("status,words", [
    (429, "credit is used up"), (401, "did not accept the API key"), (403, "did not accept the API key"),
    (400, "rejected the request"), (404, "rejected the request"), (500, "problem on its side"),
    (503, "problem on its side"),
])
def test_http_failures_say_why(always, monkeypatch, status, words):
    async def make(request):
        return httpx.Response(status, json={"error": {"code": status, "message": "test-key 10.0.0.1"}})

    calls = fails_with(monkeypatch, make)
    reply = ask("hello")["response"]
    assert words in reply and "Simple commands still work" in reply and len(calls) == 1
    assert "test-key" not in reply and "10.0.0.1" not in reply


@pytest.mark.parametrize("error,words", [
    (httpx.ConnectError("no route"), "could not be reached"), (httpx.ReadTimeout("slow"), "did not answer"),
])
def test_network_failures_say_why(always, monkeypatch, error, words):
    async def make(request):
        raise error

    fails_with(monkeypatch, make)
    assert words in ask("hello")["response"]


def test_overall_timeout_says_why(always, monkeypatch):
    monkeypatch.setattr(busy_backup, "TIMEOUT_S", 0.3)

    async def make(request):
        await asyncio.sleep(3)

    fails_with(monkeypatch, make)
    assert "did not answer within" in ask("hello")["response"]


def test_no_key_and_cap_say_why(always, monkeypatch):
    monkeypatch.setenv("BUSY_BACKUP_DAILY_CAP", "1")
    assert ask("hello")["source"] == "gemini"
    assert "limit of 1 requests" in ask("hello")["response"]
    monkeypatch.setenv("GEMINI_API_KEY", "")
    assert "no Gemini API key" in ask("hello")["response"]
    assert len(always.requests) == 1


def test_the_stream_gets_the_reason_too(always, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")

    async def go():
        return [c async for c in agent.stream_chat("hello", session_id="d", person=True)]

    assert "no Gemini API key" in run(go())[0]


def test_nothing_waits_on_the_dead_local_port(always, home, monkeypatch):
    from core import server
    monkeypatch.setenv("BUSY_BACKUP", "always")

    def boom(*a, **k):
        raise AssertionError("the local model was asked")

    import urllib.request
    monkeypatch.setattr(urllib.request, "urlopen", boom)

    async def go():
        started = time.monotonic()
        health = await server.health_check()
        models = await server.list_models()
        diagnostics = await server.get_diagnostics()
        await agent.run_chat("hello", session_id="skill_x")
        return time.monotonic() - started, health, models, diagnostics

    async def no_pool():
        raise RuntimeError("no database")

    monkeypatch.setattr(server, "get_db_pool", no_pool)
    seconds, health, models, diagnostics = run(go())
    assert seconds < 2
    assert health["model"] == models["models"][0]["name"] == busy_backup.label()
    assert diagnostics["rapid_mlx"]["status"] == "not used"


def test_setting_is_read_case_and_space_insensitively(monkeypatch):
    for value, expected in ((" Always ", True), ("gemini", False), ("off", False), ("", False)):
        monkeypatch.setenv("BUSY_BACKUP", value)
        assert heavy_state.local_model_retired() is expected
