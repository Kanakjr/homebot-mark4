"""BUSY_BACKUP=everyday: personal messages stay on the Mac, everyday ones go to Gemini, and nothing is claimed
that was not done."""
import asyncio

import pytest

from core import agent, heavy_state, local_model
from test_busy_backup import ask, google, said  # noqa: F401
from test_quick_commands import home  # noqa: F401


@pytest.fixture
def split(google, monkeypatch):
    google.pause_over()
    monkeypatch.setenv("BUSY_BACKUP", "everyday")
    monkeypatch.setattr(local_model, "_last", {})
    return google


EVERYDAY = ["what is the capital of France?", "how is the air quality", "find me a good thriller movie",
            "who wrote Dune?", "is the print nearly done?"]
PERSONAL = ["I miss you", "hey, I'm home", "roast me", "my boss was horrible today", "what do you think of me?",
            "tell me a dark joke", "what music goes with a date night with my girlfriend", "yaar bahut thak gaya hoon",
            "should I tell her?", "movie idea: my secret"]


@pytest.mark.parametrize("text", EVERYDAY)
def test_everyday_goes_to_gemini(split, text):
    split.replies = [said("An answer.")]
    r = ask(text)
    assert r["source"] == "gemini" and r["response"] == "An answer.\n\n(Gemini)"


@pytest.mark.parametrize("text", PERSONAL)
def test_personal_never_leaves(split, text):
    with pytest.raises(AssertionError, match="local model was used"):
        ask(text)
    assert not split.requests


def test_a_conversation_stays_where_it_is(split, monkeypatch):
    clock = [100.0]
    monkeypatch.setattr(local_model, "_now", lambda: clock[0])
    assert local_model.is_everyday("who wrote Dune?", "s")
    local_model.note("s", "local")
    assert not local_model.is_everyday("who wrote Dune?", "s")
    assert local_model.is_everyday("is the desk lamp on?", "s") and not local_model.is_everyday("I love that lamp", "s")
    local_model.note("s", "gemini")
    assert not local_model.is_everyday("who wrote Dune?", "s"), "one lamp question moved the chat"
    clock[0] += 601
    assert local_model.is_everyday("who wrote Dune?", "s")
    local_model.note("s", "gemini")
    assert local_model.is_everyday("and tomorrow?", "s") and not local_model.is_everyday("thanks babe", "s")
    assert not local_model.is_everyday("and tomorrow?", "other")


def test_gemini_failing_falls_back_to_the_mac(split):
    split.status = 500
    with pytest.raises(AssertionError, match="local model was used"):
        ask("who wrote Dune?")


def test_plain_gemini_setting_keeps_everything_local(split, monkeypatch):
    monkeypatch.setenv("BUSY_BACKUP", "gemini")
    with pytest.raises(AssertionError, match="local model was used"):
        ask("who wrote Dune?")
    assert not split.requests and not heavy_state.local_model_retired()


def test_background_prompts_never_go_to_gemini(split):
    with pytest.raises(AssertionError, match="local model was used"):
        ask("who wrote Dune?", person=False)
    assert not split.requests


def test_remember_is_saved_without_a_model(split, monkeypatch):
    kept = []

    async def save(key, value):
        kept.append((key, value))
        return "Remembered: x"

    monkeypatch.setattr(agent, "remember_user_preference", save)
    assert ask("Remember that I like my coffee with oat milk.")["response"] == "Saved: I like my coffee with oat milk."
    assert kept == [("like_coffee_oat_milk", "I like my coffee with oat milk")] and not split.requests
    for text in ("do you remember that film?", "remember when we met", "remember that day?"):
        assert local_model.to_remember(text) is None, text


def test_a_failed_save_is_said(split, monkeypatch):
    async def save(key, value):
        return "Failed to store memory: down"

    monkeypatch.setattr(agent, "remember_user_preference", save)
    r = ask("remember that Anu hates mushrooms")
    assert "Nothing was stored" in r["response"] and r["tools_used"] == []


def test_pictures_are_refused_unless_it_can_see(split, monkeypatch):
    assert "can't look at pictures" in ask("what is this?", image_data_uri="data:image/png;base64,AA")["response"]
    monkeypatch.setenv("LOCAL_MODEL_VISION", "on")
    with pytest.raises(AssertionError, match="local model was used"):
        ask("what is this?", image_data_uri="data:image/png;base64,AA")


CLAIMS = ["I just dimmed the bedside lamp to a soft glow.", "I'm dimming the main table lamp down a touch!",
          "Come on in, let me turn on the lights!", "I'll dim the bedside light a tiny bit for you.",
          "I'll also set up your morning routine.", "I\u2019ve already set the lamp to blue.", "I've nudged the thermostat up."]
FINE = ["Should I dim the lights?", "I can dim the lights if you like.", "Want me to play some music?",
        "I love that song.", "The lamp is on.", "I set my heart on you.", "Turn on the lamp yourself, lazy."]


@pytest.mark.parametrize("text", CLAIMS)
def test_claims_are_dropped(text):
    assert local_model.honest(f"Welcome home! {text} How was it?", []) == "Welcome home! How was it?"
    assert local_model.honest(text, ["home_control"]) == text
    assert local_model.honest(text, ["home_state"]) == local_model.NOTHING_DONE


@pytest.mark.parametrize("text", FINE)
def test_ordinary_talk_is_untouched(text):
    assert local_model.honest(text, []) == text


def test_asked_for_and_not_done_is_admitted():
    out = local_model.honest("Of course! I've dimmed the lights.", [], "make the lights cosy")
    assert out == f"Of course!\n\n{local_model.NOTHING_DONE}"


@pytest.mark.parametrize("text", ["...well. Hi \u2764\ufe0f! 24.5 degrees\n\nok", "", "?!", "no end", "a\n\n* b.\n"])
def test_splitting_loses_nothing(text):
    assert "".join(local_model.sentences(text)) == text


@pytest.mark.parametrize("used,expected", [([], "Welcome home! How was it?"),
                                           (["home_control"], "Welcome home! I dimmed the lamp. How was it?")])
def test_the_stream_holds_claims_back(split, monkeypatch, used, expected):
    class ToolCallPart:
        tool_name = "home_control"

    class Stream:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def stream_text(self, delta=True):
            for c in ("Welc", "ome home! I dim", "med the lamp. How ", "was it?"):
                yield c

        def new_messages(self):
            return [type("M", (), {"parts": [ToolCallPart() for _ in used]})()]

    monkeypatch.setattr(agent, "Agent", lambda *a, **k: type("A", (), {"run_stream": lambda *a, **k: Stream()})())

    async def plain(prompt, talking=False):
        return prompt

    monkeypatch.setattr(agent, "_retrieve_augmented_context", plain)

    async def go():
        return [c async for c in agent.stream_chat("hey I'm home", "telegram-1", person=True)]

    out = asyncio.run(go())
    assert "".join(out) == expected and out[0].startswith("Welcome home!")
    assert split.saved[-1][2] == expected


def test_the_persona_is_sent_on_every_turn(monkeypatch):
    """system_prompt= is silently dropped once there is history."""
    from pydantic_ai.messages import ModelRequest, ModelResponse, TextPart, UserPromptPart
    from pydantic_ai.models.function import FunctionModel
    seen = []

    def reply(messages, info):
        seen.append(info.instructions or "")
        return ModelResponse(parts=[TextPart(content="hi")])

    monkeypatch.setattr(agent, "_model", FunctionModel(reply))
    monkeypatch.setattr(agent, "get_persona_prompt", lambda: "PERSONA")
    past = [ModelRequest(parts=[UserPromptPart(content="a")]), ModelResponse(parts=[TextPart(content="b")])]
    for history in (None, past):
        asyncio.run(agent._chat_agent([]).run("hey", message_history=history))
    assert all(s.startswith("PERSONA") and "HOW TO TALK" in s for s in seen) and len(seen) == 2
