"""The `heavy` turn-taking state as HomeBot sees it: chat behaviour."""

import asyncio
import fcntl
import json
import time

import pytest

from core import heavy_state


@pytest.fixture
def state(tmp_path, monkeypatch):
    monkeypatch.setenv("HEAVY_STATE_DIR", str(tmp_path))
    (tmp_path / "queue").mkdir()
    held = []

    class State:
        dir = tmp_path

        def ticket(self, seq, kind, name, phase=None, live=True):
            f = open(tmp_path / "queue" / f"{seq:08d}.json", "w")
            json.dump({"kind": kind, "name": name}, f)
            f.flush()
            if live:
                fcntl.flock(f, fcntl.LOCK_EX)
            held.append(f)
            if phase:
                (tmp_path / "holder.json").write_text(json.dumps({"seq": seq, "since": time.time(), "phase": phase}))
            return f

    yield State()
    for f in held:
        f.close()


def test_missing_and_corrupt_state_mean_not_busy(tmp_path, monkeypatch, state):
    assert heavy_state.busy_job() is None
    for junk in ("", "{", "[]", "null", '{"phase": "active"}'):
        (state.dir / "holder.json").write_text(junk)
        assert heavy_state.busy_job() is None, junk
    (state.dir / "queue" / "00000001.json").write_text("{garbage")
    assert heavy_state.busy_job() is None
    monkeypatch.setenv("HEAVY_STATE_DIR", str(tmp_path / "nowhere"))
    assert heavy_state.chat_busy_message() is None


def test_busy_only_while_training_or_render_is_active(state):
    state.ticket(1, "training", "<b>wake_word</b>", phase="waiting")
    assert heavy_state.busy_job() is None  # Splash is still up
    (state.dir / "holder.json").write_text(json.dumps({"seq": 1, "since": time.time(), "phase": "active"}))
    message = heavy_state.chat_busy_message()
    assert message.startswith("The Mac is busy with b wake word /b since ")
    assert "<" not in message and "_" not in message


def test_busy_while_splash_stays_paused_between_jobs(state):
    paused = state.dir / "splash.json"
    paused.write_text(json.dumps({"name": "a", "at": time.time()}))
    assert heavy_state.busy_job() is None  # nothing left that would keep it paused
    state.ticket(2, "training", "next voice", phase="waiting")  # waiting for an unwrapped job
    assert heavy_state.busy_job()["name"] == "next voice"


def test_busy_during_a_build_while_a_training_is_queued(state):
    (state.dir / "splash.json").write_text(json.dumps({"name": "a", "at": time.time()}))
    state.ticket(2, "build", "cinema", phase="active")
    state.ticket(3, "training", "later voice")
    assert heavy_state.busy_job()["name"] == "later voice"


def test_build_and_dead_tickets_do_not_block(state):
    state.ticket(1, "training", "dead", phase="active", live=False)
    state.ticket(2, "build", "next build", phase="active")
    state.ticket(3, "render", "queued behind the build")
    assert heavy_state.busy_job() is None


def test_run_chat_answers_without_the_model(state, monkeypatch):
    import core.agent as agent

    def boom(*a, **k):
        raise AssertionError("the model or history was touched")

    monkeypatch.setattr(agent, "Agent", boom)
    monkeypatch.setattr(agent, "save_chat_turn", boom)
    state.ticket(1, "training", "voice", phase="active")

    async def go():
        result = await agent.run_chat("turn on the light", session_id="t")
        streamed = [c async for c in agent.stream_chat("hi", session_id="t")]
        return result, streamed

    result, streamed = asyncio.run(go())
    assert result["busy"] and "busy with voice" in result["response"]
    assert streamed == [result["response"]]


def test_ai_routine_is_not_announced_when_busy(state, monkeypatch):
    from core import routes_skills

    async def skill(_id):
        return {"name": "briefing", "mode": "ai", "notify": True}

    async def notify(*a, **k):
        raise AssertionError("announced a routine that did not run")

    monkeypatch.setattr(routes_skills, "get_skill", skill)
    monkeypatch.setattr(routes_skills, "send_telegram_notification", notify)
    state.ticket(1, "training", "voice", phase="active")
    assert "busy with voice" in asyncio.run(routes_skills.execute_skill_by_id("b"))["result"]
