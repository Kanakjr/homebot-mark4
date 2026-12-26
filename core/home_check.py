"""A check script of your own (HOME_CHECK_SCRIPT) for the API and the local "home check" command.

It answers `--json` with checked, status and findings (see _parse). It runs when somebody asks, and every 20 minutes so that
the page is ready (core/rewarm.py). The script may call HomeBot's own /api/health and /api/entities, so it is
run as a subprocess that leaves the event loop free to answer them.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import signal
import sys
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from core.busy_backup import scrub
from core.kept import Kept

logger = logging.getLogger("homebot.home_check")

TIMEOUT_S = 30.0        # the script gives up on a probe after 18 s and then tidies up after itself
CACHE_S = 300.0
OLDEST_S = 30 * 60.0    # the pages may show a check this old while a new one runs behind it
RETRY_S = 60.0          # a failed check is not repeated at every reload

_kept = Kept()                                                  # the last good answer
_failed: Optional[Tuple[float, Dict[str, Any]]] = None          # (use until, answer)
_last_good: Optional[str] = None                                # "checked" of the last good run

_CHILD_ENV = ("HOME", "PATH", "TMPDIR", "LANG", "HOMESERVER_DIR", "HOMECHECK_STATE", "HEAVY_STATE_DIR")
_PATH = re.compile(r"(?<![\w.])(?:~|/(?:Users|Volumes|System|Library|Applications|private|var|tmp|opt|usr|etc|home))"
                   r"(?:/[^\s,;:()]*)+")


def script_path() -> Optional[Path]:
    path = os.getenv("HOME_CHECK_SCRIPT", "").strip()
    return Path(path).expanduser() if path else None


def _clean(text: Any) -> str:
    """One line without full paths, links, addresses or anything like a key."""
    text = _PATH.sub(lambda m: m.group(0).rstrip("/.").rsplit("/", 1)[-1], str(text or ""))
    return scrub(" ".join(text.split()))[:300]


def _parse(out: bytes) -> Dict[str, Any]:
    data = json.loads(out)
    if data["status"] not in ("ok", "warning", "problem"):
        raise ValueError("unknown status")
    findings = [{"id": _clean(f["id"]), "level": int(f["level"]), "title": _clean(f["title"]),
                 "meaning": _clean(f.get("meaning")), "step": _clean(f.get("step"))} for f in data["findings"]]
    findings.sort(key=lambda f: -f["level"])     # stable: the script's own order within a level
    return {"state": "ok", "checked": _clean(data["checked"]), "status": data["status"], "findings": findings}


async def _run(script: Path) -> Dict[str, Any]:
    env = {k: v for k, v in os.environ.items() if k in _CHILD_ENV or k.startswith("DOCKER_")}
    python = "/usr/bin/python3" if os.path.exists("/usr/bin/python3") else sys.executable
    proc = await asyncio.create_subprocess_exec(
        python, str(script), "--json", env=env, start_new_session=True,
        stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), TIMEOUT_S)
    finally:
        if proc.returncode is None:     # too slow, or HomeBot is stopping
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
            await asyncio.wait_for(proc.wait(), 5)
    # exit 1 and 2 mean warnings and problems: only the output says whether it worked
    return _parse(out)


async def report(oldest: float = 0.0) -> Dict[str, Any]:
    """state "ok" (checked, status, findings), "failed" (message, last_good) or "not_set_up" (message, and wanted: False
    when no script is named, so the apps say nothing).
    Never raises, and never runs the script twice at once. With oldest, a good answer up to that many seconds
    old is returned at once and renewed behind it; without it, one older than CACHE_S is waited for."""
    global _failed
    script = script_path()
    if script is None or not script.is_file():
        why = "HOME_CHECK_SCRIPT is empty" if script is None else "the check script was not found"
        return {"state": "not_set_up", "wanted": script is not None, "message": f"Home check is not set up: {why}.",
                "findings": []}

    async def make() -> Dict[str, Any]:
        global _failed, _last_good
        answer = await _run(script)
        _last_good, _failed = answer["checked"], None
        return answer

    oldest = max(CACHE_S, oldest)
    had = _kept.values.get("check")
    if _failed and time.monotonic() < _failed[0] and not (had and time.monotonic() - had[0] < oldest):
        return _failed[1]
    try:
        return await _kept.get("check", make, CACHE_S, oldest)
    except Exception as e:
        logger.warning("home check failed: %s", type(e).__name__)
        since = f"Last good check: {_last_good}." if _last_good else "No good check since HomeBot started."
        answer = {"state": "failed", "message": f"Could not check. {since}", "last_good": _last_good, "findings": []}
        _failed = (time.monotonic() + RETRY_S, answer)
        return answer


def reply(answer: Dict[str, Any], limit: int = 6) -> str:
    """The answer as a short plain message, problems first."""
    if answer["state"] != "ok":
        return answer["message"]
    findings = answer["findings"]
    if not findings:
        return f"All good: nothing needs attention (checked {answer['checked']})."
    lines = [f"- {'Problem' if f['level'] >= 2 else 'Warning'}: {f['title']}" for f in findings[:limit]]
    if len(findings) > limit:
        lines.append(f"- and {len(findings) - limit} more on the dashboard")
    return "\n".join([f"Needs attention (checked {answer['checked']}):", *lines])
