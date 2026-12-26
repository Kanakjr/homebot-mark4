"""A stuck server ends itself, a healthy or closing one does not; state files are never left half written.
The watchdog runs in child processes: it ends the process it is in."""
import asyncio
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from core import timers

ROOT = str(Path(__file__).resolve().parents[2])


def child(body: str, seconds: str = "1") -> subprocess.CompletedProcess:
    code = ("import asyncio, logging, time\nfrom core import watchdog\nlogging.basicConfig()\n"
            "async def main():\n    task = watchdog.start()\n    await asyncio.sleep(0.3)\n" + body +
            "\nasyncio.run(main())\nprint('alive')\n")
    env = {**os.environ, "HOMEBOT_STALL_SECONDS": seconds, "PYTHONPATH": os.pathsep.join([ROOT, *sys.path])}
    return subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=30, env=env)


def test_a_stuck_server_writes_where_it_was_and_ends():
    r = child("    def stuck_here():\n        time.sleep(20)\n    stuck_here()")
    assert r.returncode == 1 and "alive" not in r.stdout
    assert "Timeout" in r.stderr and "stuck_here" in r.stderr


def test_a_healthy_server_lives_on():
    r = child("    await asyncio.sleep(3)")
    assert (r.returncode, r.stdout) == (0, "alive\n") and "Timeout" not in r.stderr


def test_a_slow_shutdown_is_not_ended():
    r = child("    watchdog.stop(task)\n    time.sleep(2.5)")
    assert (r.returncode, r.stdout) == (0, "alive\n"), r.stderr


def test_the_timer_goes_with_its_task():
    r = child("    task.cancel()\n    await asyncio.sleep(0.1)\n    time.sleep(2.5)")
    assert (r.returncode, r.stdout) == (0, "alive\n"), r.stderr


def test_zero_turns_it_off():
    r = child("    assert task is None\n    time.sleep(1.5)", seconds="0")
    assert (r.returncode, r.stdout) == (0, "alive\n"), r.stderr


def test_short_stops_are_noted_at_most_once_a_minute():
    r = child("    for _ in range(2):\n        time.sleep(1.7)\n        await asyncio.sleep(0.8)", seconds="60")
    assert r.returncode == 0 and r.stderr.count("was stuck for") == 1, r.stderr


# --- A process that is ended mid-write must leave the file as it was ---

def interrupted(monkeypatch):
    """Writing JSON stops half way, as when the process ends."""
    def dump(data, f, **options):
        f.write('{"half')
        raise KeyboardInterrupt
    monkeypatch.setattr(json, "dump", dump)


def unharmed(path: Path, write, monkeypatch):
    path.parent.mkdir(exist_ok=True)
    path.write_text('{"old": 1}')
    path.chmod(0o600)
    interrupted(monkeypatch)
    with pytest.raises(KeyboardInterrupt):
        write()
    assert path.read_text() == '{"old": 1}'
    monkeypatch.undo()


def test_the_spotify_login(monkeypatch, tmp_path):
    from plugins.media_spotify.plugin import SpotifyPlugin
    plugin = SpotifyPlugin({"data_dir": str(tmp_path)})
    token = Path(plugin.token_file)
    unharmed(token, lambda: plugin._save_tokens({"refresh_token": "new"}), monkeypatch)
    plugin._save_tokens({"refresh_token": "new"})
    assert json.loads(token.read_text()) == {"refresh_token": "new"}
    assert stat.S_IMODE(token.stat().st_mode) == 0o600      # as private as it was


@pytest.mark.parametrize("name, endpoint", [("FLOORPLAN_CONFIG_FILE", "save_floorplan_config_endpoint"),
                                            ("DASHBOARD_CONFIG_FILE", "save_dashboard_config")])
def test_the_dashboard_settings(monkeypatch, tmp_path, name, endpoint):
    from core import server
    path = tmp_path / "config.json"

    def write():
        monkeypatch.setattr(server, name, str(path))
        asyncio.run(getattr(server, endpoint)({"devices": [], "widgets": []}))
    unharmed(path, write, monkeypatch)
    write()
    assert json.loads(path.read_text())


def test_the_talk_time(monkeypatch, tmp_path):
    from core import live
    path = tmp_path / "live_usage.json"
    monkeypatch.setattr(live, "USAGE", path)
    live.note_use(5)
    real = os.replace
    seen = []
    monkeypatch.setattr(os, "replace", lambda a, b: (seen.append(str(b)), real(a, b)))
    live.note_use(5)                    # swapped in whole, not written over
    assert seen == [str(path)] and json.loads(path.read_text())["seconds"] == 10


def test_timers_and_routines_are_written_whole(monkeypatch, tmp_path):
    path = tmp_path / "timers.json"
    unharmed(path, lambda: timers.write_json(str(path), [1]), monkeypatch)
