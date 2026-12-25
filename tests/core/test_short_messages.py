"""What HomeBot sends to the phone by itself is one line, not a letter."""
import asyncio

import pytest

from core import proactive_monitor as pm, routes_skills


@pytest.fixture
def phone(monkeypatch):
    sent = []

    async def send(text):
        sent.append(text)
        return True

    monkeypatch.setattr(pm, "send_telegram_notification", send)
    monkeypatch.setattr(routes_skills, "send_telegram_notification", send)
    monkeypatch.setattr(pm, "_LAST_EVENT_TIMESTAMPS", {})
    sent_states = {}
    monkeypatch.setattr(pm.state_bus, "get_state", sent_states.get)
    return sent, sent_states


@pytest.mark.parametrize("before,after,words", [("RUNNING", "FINISH", "🎉 Print finished: Cup &amp; lid"), ("RUNNING", "PAUSE", "⚠️ Print paused: Cup &amp; lid"),
                                                ("RUNNING", "FAILED", "⚠️ Print failed: Cup &amp; lid")])
def test_prints(phone, monkeypatch, before, after, words):
    sent, states = phone
    monkeypatch.setattr(pm, "_LAST_PRINTER_STATE", before)
    states["sensor.printer_status"] = {"state": "on", "attributes": {"gcode_state": after, "subtask_name": "Cup & lid"}}
    asyncio.run(pm.check_bambu_printer_milestones())
    assert sent == [words]


def test_dust_says_what_the_purifier_does(phone):
    sent, states = phone
    states["sensor.air_purifier_pm25"] = {"state": "62.0"}
    states["fan.air_purifier"] = {"state": "on", "attributes": {"mode": "Silent"}}
    asyncio.run(pm.check_air_quality_guardian())
    assert sent == ["💨 Fine dust is high: 62. Purifier: Silent"]


def test_late_night(phone, monkeypatch):
    sent, states = phone

    class Clock(pm.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 1, 1, 1, 45, tzinfo=tz)

    monkeypatch.setattr(pm, "datetime", Clock)
    monkeypatch.setattr(pm, "_WORKSTATION_LATE_NIGHT_COUNT", 5)
    states.update({"sensor.workstation_power": {"state": "90"}, "switch.workstation": {"state": "on"}})
    asyncio.run(pm.check_late_night_desk_work())
    assert sent == ["🌙 It's 1:45 AM and your workstation is still on."]


def saved(monkeypatch, **skill):
    async def get(_id):
        return {"name": "Movie <night>", "notify": True, **skill}

    async def act(eid, action, params):
        if eid == "light.dead":
            raise RuntimeError("no answer")
        return {"success": True, "raw": "x" * 500}

    monkeypatch.setattr(routes_skills, "get_skill", get)
    monkeypatch.setattr(routes_skills.plugin_manager, "execute_action", act)
    return asyncio.run(routes_skills.execute_skill_by_id("m"))


def test_a_saved_routine_does_not_send_raw_device_output(phone, monkeypatch):
    sent, _ = phone
    reply = saved(monkeypatch, mode="static", actions=[{"entity_id": "light.a"}, {"entity_id": "light.b"}])
    assert sent == ["✅ Movie &lt;night&gt; done"] and "light.a" in reply["result"]
    saved(monkeypatch, mode="static", actions=[{"entity_id": "light.a"}, {"entity_id": "light.dead"}])
    assert sent[1] == "⚠️ Movie &lt;night&gt;: 1 of 2 steps did not work"


@pytest.mark.parametrize("notify", [True, False])
def test_an_ai_routine_is_asked_to_be_short_only_for_the_phone(phone, monkeypatch, notify):
    from core import agent
    asked = []

    async def chat(prompt, session_id):
        asked.append(prompt)
        return {"response": "All fine."}

    monkeypatch.setattr(agent, "run_chat", chat)
    saved(monkeypatch, mode="ai", ai_prompt="Digest", notify=notify)
    assert phone[0] == (["<b>Movie &lt;night&gt;</b>\nAll fine."] if notify else [])
    assert (routes_skills._SHORT in asked[0]) == notify
