"""Read side of the `heavy` turn-taking tool (HomeServer scripts/heavy.py).

Training, renders and big builds take turns on this Mac. While a training or render has the turn,
the local model is stopped, so chat answers "busy". Standard library only. If the state is missing or unreadable, everything behaves as if nothing ran.
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import time
from typing import Any, Dict, List, Optional

_EXCLUSIVE = ("training", "render")


def _state_dir() -> str:
    return os.environ.get("HEAVY_STATE_DIR") or os.path.expanduser("~/.heavy")


def _is_live(path: str) -> bool:
    """A ticket is live while its owner holds its lock."""
    fd = os.open(path, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        return False
    except BlockingIOError:
        return True
    finally:
        os.close(fd)


def _tickets() -> List[Dict[str, Any]]:
    queue = os.path.join(_state_dir(), "queue")
    found = []
    for name in os.listdir(queue):
        match = re.fullmatch(r"(\d+)\.json", name)
        if not match:
            continue
        path = os.path.join(queue, name)
        try:
            if not _is_live(path):
                continue
            with open(path, encoding="utf-8") as f:
                data = dict(json.load(f))
        except (OSError, ValueError, TypeError):
            continue
        data["seq"] = int(match.group(1))
        found.append(data)
    return sorted(found, key=lambda t: t["seq"])


def _clean_name(name: Any) -> str:
    # Shown in Telegram (which keeps HTML tags and markdown) and on the dashboard.
    return " ".join(re.sub(r"[<>&`*_\[\]\x00-\x1f]", " ", str(name)).split())[:60] or "a heavy job"


def _read(name: str) -> Dict[str, Any]:
    try:
        with open(os.path.join(_state_dir(), name), encoding="utf-8") as f:
            return dict(json.load(f))
    except (OSError, ValueError, TypeError):
        return {}


def busy_job() -> Optional[Dict[str, str]]:
    """Why Splash cannot be used, as {"name", "since"}; None if it can.

    Either a training or render has the turn, or Splash is still paused by `heavy` (splash.json) while one
    is running or queued: between two trainings, or during a build that runs ahead of the next one."""
    try:
        exclusive = [t for t in _tickets() if t.get("kind") in _EXCLUSIVE]
        holder, paused = _read("holder.json"), _read("splash.json")
        job = since = None
        for t in exclusive:
            if t["seq"] == holder.get("seq") and holder.get("phase") == "active":
                job, since = t, holder["since"]
        if job is None and paused and exclusive:
            job, since = exclusive[0], paused["at"]
        if job:
            return {
                "name": _clean_name(job.get("name")),
                "since": time.strftime("%H:%M", time.localtime(float(since))),
            }
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        pass
    return None


def chat_busy_message() -> Optional[str]:
    job = busy_job()
    if not job:
        return None
    return (
        f"The Mac is busy with {job['name']} since {job['since']}, so I can't think right now. "
        "Lights and other direct controls still work from the dashboard."
    )


def local_model_retired() -> bool:
    """BUSY_BACKUP=always: there is no local language model, so nothing should try to reach one. Chat goes to
    Gemini (core/busy_backup.py). Any other value brings the local model back."""
    return os.environ.get("BUSY_BACKUP", "").strip().lower() == "always"
