"""Keeps what the pages open with ready all day, so that nobody waits for it.

One background loop reads each answer again before it is too old to be shown (core/kept.py), one at a time with a
pause between, through the same functions the pages use: whatever is already being made is joined, not made twice.
It also does the first reading after a start, and tries again while something is still coming up.
"""
import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Awaitable, Callable, List

from core import home_check, routes_cinema as cinema, routes_history as history, routes_music as music

logger = logging.getLogger("homebot.rewarm")

GAP_S = 3.0             # between two readings, so there is never a burst
TICK_S = 5.0
LIMIT_S = 120.0         # one that hangs does not stop the rest
FIRST_RETRY_S = 5.0
LONGEST_RETRY_S = 600.0
CHARTS_S = 600.0        # charts and Cinema may be shown for 30 and 15 minutes
CHECK_S = 1200.0        # the home check for 30
MUSIC_S = 3 * 3600.0    # the shelves for a day


@dataclass
class Job:
    name: str
    every: float
    read: Callable[[], Awaitable[Any]]
    hourly: bool = False        # also when the hour turns: what is kept is filed under the hour or the date
    after: float = 0.0          # not before this long after the start


async def _home_check() -> None:
    # report() never raises; a failed one has to count as failed here, to be tried again soon
    if (await home_check.report())["state"] == "failed":
        raise RuntimeError("the home check failed")


def jobs() -> List[Job]:
    """What the iPad app and the dashboard ask for when a page is opened."""
    return [
        Job("today", CHARTS_S, lambda: history.one_day(), hourly=True),
        Job("electricity, week", CHARTS_S, lambda: history.energy("week"), hourly=True),
        Job("electricity, day", CHARTS_S, lambda: history.energy("day"), hourly=True),
        Job("dust, week", CHARTS_S, lambda: history.air("dust", "week"), hourly=True),
        Job("dust, day", CHARTS_S, lambda: history.air("dust", "day"), hourly=True),
        Job("thermometer", CHARTS_S, lambda: history.thermometer(oldest=1800)),
        Job("cinema home", CHARTS_S, cinema.renew_home),
        Job("cinema titles", CHARTS_S, cinema.renew_titles),
        Job("music shelves", MUSIC_S, music.renew_shelves),
        Job("listening hours", MUSIC_S, music.renew_hours),
        # it asks this server about itself, so not before the server answers and the devices have reported
        Job("home check", CHECK_S, _home_check, after=120.0),
    ]


def _hour() -> str:
    return datetime.now(history._tz()).strftime("%Y-%m-%d %H")


async def run(todo: List[Job]) -> None:
    """Until cancelled. Never raises."""
    start = time.monotonic()
    due = {j.name: start + j.after for j in todo}
    retry = {j.name: FIRST_RETRY_S for j in todo}
    hour = _hour()
    while True:
        if _hour() != hour:
            hour = _hour()
            due.update({j.name: min(due[j.name], time.monotonic()) for j in todo if j.hourly})
        for job in todo:
            if time.monotonic() < due[job.name]:
                continue
            try:
                await asyncio.wait_for(job.read(), LIMIT_S)
                wait, retry[job.name] = job.every, FIRST_RETRY_S
            except Exception as e:      # not ready yet, or down: again soon, then less and less often
                logger.debug("%s could not be read: %s", job.name, type(e).__name__)
                wait = retry[job.name]
                retry[job.name] = min(wait * 2, job.every, LONGEST_RETRY_S)
            due[job.name] = time.monotonic() + wait
            await asyncio.sleep(GAP_S)
        await asyncio.sleep(TICK_S)
