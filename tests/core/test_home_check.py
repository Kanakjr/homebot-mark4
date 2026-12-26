"""The home check behind /api/home-check and "home check". The real script is never run: it calls the live
HomeBot and writes its own state."""
import asyncio
import json
import os
from pathlib import Path

os.environ["HOME_CHECK_SCRIPT"] = "/nonexistent/home_check.py"

import httpx
import pytest

from core import home_check, quick_commands, server

FOUND = {"checked": "Fri 25 Dec 2026, 14:02", "status": "problem", "findings": [
    {"id": "disk:Mac", "level": 1, "rank": 21, "title": "Mac disk has 31 GB free",
     "meaning": "Below its limit.", "step": "Delete files on Mac.", "source": "disks"},
    {"id": "check:disks", "level": 2, "rank": 70, "title": "Container x is down",
     "meaning": "cannot write /Users/someone/.homecheck. Token AIza012345678901234567890 at 192.168.1.20.",
     "step": "Look at the end of Backups/backup-*.log.", "source": "disks"}]}


@pytest.fixture
def script(tmp_path, monkeypatch):
    """script(body) installs a fake home_check.py; script.runs() counts the runs."""
    path, log = tmp_path / "home_check.py", tmp_path / "runs"
    monkeypatch.setenv("HOME_CHECK_SCRIPT", str(path))
    for name in ("_failed", "_last_good"):
        monkeypatch.setattr(home_check, name, None)
    home_check._kept.clear()

    def install(body=None, exit_code=2):
        body = body if body is not None else f"print({json.dumps(json.dumps(FOUND))})\nsys.exit({exit_code})"
        path.write_text(f"import os, sys, time\nopen({str(log)!r}, 'a').write('x')\n{body}\n")

    install.runs = lambda: len(log.read_text()) if log.exists() else 0
    return install


def report():
    return asyncio.run(home_check.report())


def test_problems_first_without_paths_or_keys_even_with_exit_2(script):
    script()
    answer = report()
    assert answer["state"] == "ok" and answer["status"] == "problem"
    assert [f["level"] for f in answer["findings"]] == [2, 1]
    text = json.dumps(answer)
    for private in ("/Users", "someone", "AIza", "192.168.1.20", "source"):
        assert private not in text
    assert "Backups/backup-*.log" in text       # a relative hint is kept


def test_not_set_up(script):
    assert report()["state"] == "not_set_up"    # nothing installed
    assert "not set up" in home_check.reply(report())


def test_cached_and_never_two_at_once(script):
    script("time.sleep(0.5)\n" + f"print({json.dumps(json.dumps(FOUND))})")

    async def several():
        first = await asyncio.gather(*(home_check.report() for _ in range(5)))
        return first + [await home_check.report()]

    answers = asyncio.run(several())
    assert script.runs() == 1 and all(a == answers[0] for a in answers)


def test_runs_again_after_the_cache_expires(script, monkeypatch):
    monkeypatch.setattr(home_check, "CACHE_S", 0.0)
    script()
    report(), report()
    assert script.runs() == 2


def test_a_caller_leaving_does_not_stop_the_check(script):
    script("time.sleep(0.5)\n" + f"print({json.dumps(json.dumps(FOUND))})")

    async def leave_then_ask():
        first = asyncio.create_task(home_check.report())
        await asyncio.sleep(0.1)
        first.cancel()
        return await home_check.report()

    assert asyncio.run(leave_then_ask())["state"] == "ok"
    assert script.runs() == 1


@pytest.mark.parametrize("body", ["sys.exit(2)", "print('oops')", "print('{\"status\": \"ok\"}')"])
def test_failure_says_so_with_the_last_good_time(script, monkeypatch, body):
    monkeypatch.setattr(home_check, "CACHE_S", 0.0)
    script(body)
    assert report()["message"] == "Could not check. No good check since HomeBot started."
    monkeypatch.setattr(home_check, "_failed", None)
    script()
    report()
    script(body)
    answer = report()
    assert answer["state"] == "failed" and answer["findings"] == []
    assert answer["message"] == "Could not check. Last good check: Fri 25 Dec 2026, 14:02."
    runs = script.runs()
    assert report() == answer and script.runs() == runs    # not retried at once


def test_a_slow_script_is_killed(script, monkeypatch, tmp_path):
    pid = tmp_path / "pid"
    monkeypatch.setattr(home_check, "TIMEOUT_S", 1.0)
    script(f"open({str(pid)!r}, 'w').write(str(os.getpid()))\ntime.sleep(60)")
    assert report()["state"] == "failed"
    with pytest.raises(ProcessLookupError):
        os.kill(int(pid.read_text()), 0)


def test_the_script_gets_no_secrets(script, monkeypatch, tmp_path):
    seen = tmp_path / "env"
    monkeypatch.setenv("HOMEBOT_API_KEY", "not-for-the-child")
    script(f"open({str(seen)!r}, 'w').write(' '.join(os.environ))\nsys.exit(2)")
    report()
    names = seen.read_text().split()
    assert "HOME" in names and "HOMEBOT_API_KEY" not in names


def test_endpoint_needs_the_key_and_health_never_runs_it(script, monkeypatch):
    script()
    monkeypatch.setattr(server, "HOMEBOT_API_KEY", "test-key")

    async def calls():
        transport = httpx.ASGITransport(app=server.app)     # no lifespan: nothing is started
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            denied = await client.get("/api/home-check")
            health = await client.get("/api/health")
            before = script.runs()
            allowed = await client.get("/api/home-check", headers={"X-API-Key": "test-key"})
            return denied, health, before, allowed

    denied, health, before, allowed = asyncio.run(calls())
    assert denied.status_code == 401 and health.status_code == 200 and before == 0
    assert allowed.status_code == 200 and allowed.json()["state"] == "ok" and script.runs() == 1


@pytest.mark.parametrize("said", [
    "is anything wrong at home", "Is anything wrong at home?", "home check", "run a home check",
    "is everything ok at home?", "is everything okay at home", "is the server ok", "Homebot, is the server okay?",
    "hey is there anything wrong at home right now", "how is the server"])
def test_phrases(said):
    assert quick_commands.match(said).say == "home_check"


@pytest.mark.parametrize("said", [
    "is the server", "is everything ok", "home", "check my home loan", "what is wrong with my home network",
    "is anything wrong at home with the printer", "restart the server", "is the server ok to restart"])
def test_other_messages_fall_through(said):
    command = quick_commands.match(said)
    assert command is None or command.say != "home_check"


def test_the_command_answers_without_a_model(script):
    script()
    reply, used = asyncio.run(quick_commands.run("is anything wrong at home?", no_model=True))
    assert used == ["home_check"]
    assert reply.splitlines() == ["Needs attention (checked Fri 25 Dec 2026, 14:02):",
                                  "- Problem: Container x is down", "- Warning: Mac disk has 31 GB free"]


def test_all_good_and_long_lists():
    base = {"state": "ok", "checked": "now"}
    assert home_check.reply({**base, "findings": []}) == "All good: nothing needs attention (checked now)."
    many = [{"level": 1, "title": f"t{i}"} for i in range(9)]
    assert home_check.reply({**base, "findings": many}).endswith("- and 3 more on the dashboard")
