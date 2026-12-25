"""Tests for core.guardrails: destructive tools need a human 'yes' on a LATER turn."""

from __future__ import annotations

import asyncio
import inspect

import pytest

from core import guardrails as g


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    g.reset_for_tests()
    monkeypatch.delenv("HOMEBOT_GUARDED_TOOLS", raising=False)
    clock = {"t": 1000.0}
    monkeypatch.setattr(g, "_now", lambda: clock["t"])
    yield clock
    g.reset_for_tests()


def make_tool(calls):
    async def stop_3d_printer(reason: str = "") -> dict:
        """Stop or cancel the current print job."""
        calls.append(reason)
        return {"success": True}

    return stop_3d_printer


def run(coro):
    return asyncio.run(coro)


def guarded(calls):
    return g.guard_tools([make_tool(calls)])[0]


def test_first_call_never_executes():
    calls = []

    async def go():
        g.begin_turn("chat1", "stop the print")
        out = await guarded(calls)()
        assert "CONFIRMATION REQUIRED" in out
        assert calls == []

    run(go())


def test_same_turn_cannot_confirm_itself():
    calls = []

    async def go():
        g.begin_turn("chat1", "yes stop the print")
        tool = guarded(calls)
        await tool()
        await tool()  # a model that retries within the same turn
        await tool(reason="confirm=True")  # or passes a 'confirm' style argument
        assert calls == []

    run(go())


def test_executes_after_affirmation_on_later_turn_then_needs_confirm_again():
    calls = []

    async def go():
        tool = guarded(calls)
        g.begin_turn("chat1", "stop the print")
        await tool()
        g.begin_turn("chat1", "yes please")
        assert await tool() == {"success": True}
        assert calls == [""]
        g.begin_turn("chat1", "yes")  # confirmation is single-use
        assert "CONFIRMATION REQUIRED" in await tool()
        assert calls == [""]

    run(go())


@pytest.mark.parametrize("reply", ["no", "no wait", "actually not yet", "what's the weather", "yes but only if it's failing",
                                    "I think so maybe later today when I get home from work okay"])
def test_non_affirmative_replies_do_not_confirm(reply):
    calls = []

    async def go():
        tool = guarded(calls)
        g.begin_turn("chat1", "stop the print")
        await tool()
        g.begin_turn("chat1", reply)
        assert "CONFIRMATION REQUIRED" in await tool()
        assert calls == []

    run(go())


def test_confirmation_expires(clean):
    calls = []

    async def go():
        tool = guarded(calls)
        g.begin_turn("chat1", "stop the print")
        await tool()
        clean["t"] += g.CONFIRM_TTL_S + 1
        g.begin_turn("chat1", "yes")
        assert "CONFIRMATION REQUIRED" in await tool()
        assert calls == []

    run(go())


def test_confirmation_is_per_session():
    calls = []

    async def go():
        tool = guarded(calls)
        g.begin_turn("chat1", "stop the print")
        await tool()
        g.begin_turn("chat2", "yes")  # a different conversation cannot confirm chat1's request
        assert "CONFIRMATION REQUIRED" in await tool()
        assert calls == []

    run(go())


def test_pending_is_for_the_specific_tool():
    calls = []

    async def other_guarded():  # a second guarded tool
        calls.append("other")

    other_guarded.__name__ = "restart_server"

    async def go(monkeypatch_env):
        monkeypatch_env.setenv("HOMEBOT_GUARDED_TOOLS", "restart_server")
        a, b = g.guard_tools([make_tool(calls), other_guarded])
        g.begin_turn("chat1", "stop the print")
        await a()
        g.begin_turn("chat1", "yes")
        assert "CONFIRMATION REQUIRED" in await b()  # confirming the printer is not confirming the server
        assert calls == []

    import os
    from _pytest.monkeypatch import MonkeyPatch

    mp = MonkeyPatch()
    try:
        run(go(mp))
    finally:
        mp.undo()


def test_no_turn_context_is_refused():
    calls = []

    async def go():
        out = await guarded(calls)()
        assert out.startswith("REFUSED")
        assert calls == []

    run(go())


@pytest.mark.parametrize("session", ["skill_goodnight", "skill_x"])
def test_non_interactive_sessions_are_refused_even_with_yes(session):
    calls = []

    async def go():
        tool = guarded(calls)
        g.begin_turn(session, "stop the print")
        assert (await tool()).startswith("REFUSED")
        g.begin_turn(session, "yes")
        assert (await tool()).startswith("REFUSED")
        assert calls == []

    run(go())


def test_unguarded_tools_are_untouched():
    async def get_current_time() -> str:
        return "noon"

    out = g.guard_tools([get_current_time])
    assert out[0] is get_current_time


def test_wrapper_preserves_name_doc_and_signature():
    original = make_tool([])
    wrapped = g.guard_tools([original])[0]
    assert wrapped is not original
    assert wrapped.__name__ == "stop_3d_printer"
    assert wrapped.__doc__ == original.__doc__
    assert str(inspect.signature(wrapped)) == str(inspect.signature(original))
    assert inspect.iscoroutinefunction(wrapped)
    # wrapping twice does not stack wrappers
    assert g.guard_tools([wrapped])[0] is wrapped


def test_env_extends_guarded_set(monkeypatch):
    monkeypatch.setenv("HOMEBOT_GUARDED_TOOLS", "execute_skill, restart_server")
    names = g.guarded_names()
    assert "stop_3d_printer" in names and "execute_skill" in names and "restart_server" in names


@pytest.mark.parametrize("text,expected", [
    ("yes", True), ("Yes please", True), ("yep", True), ("do it", True), ("go ahead", True),
    ("ok", True), ("confirm", True), ("stop it", True),
    ("no", False), ("nope", False), ("don't", False), ("wait", False), ("yes but not now", False),
    ("", False), ("   ", False), ("stop the print", False), ("maybe", False),
    ("yes " + "really " * 10, False),
])
def test_is_affirmative(text, expected):
    assert g.is_affirmative(text) is expected
