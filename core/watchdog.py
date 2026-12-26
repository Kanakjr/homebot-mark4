"""Restarts a server that has stopped answering. launchd only starts HomeBot again when the process ends, and a
stuck event loop leaves it running for ever.

While the loop turns, it keeps pushing back a timer in faulthandler. That timer has its own thread, so when the
loop is stuck for HOMEBOT_STALL_SECONDS it still writes where every thread is to the log and ends the process.
"""
import asyncio
import faulthandler
import logging
import os
import time
from typing import Optional

logger = logging.getLogger("homebot.watchdog")

STALL_S = 90.0
ARM_EVERY_S = 5.0
TICK_S = 0.5
LATE_S = 1.0            # a shorter stop than the restart is only noted, so that it can be looked for
WARN_EVERY_S = 60.0


async def _watch(limit: float) -> None:
    arm_every = min(ARM_EVERY_S, limit / 3)
    tick = min(TICK_S, arm_every)
    armed = warned = float("-inf")
    try:
        while True:
            before = time.monotonic()
            if before - armed >= arm_every:
                faulthandler.dump_traceback_later(limit, exit=True)
                armed = before
            await asyncio.sleep(tick)
            now = time.monotonic()
            late = now - before - tick
            if late > LATE_S and now - warned >= WARN_EVERY_S:
                logger.warning("the server was stuck for %.1f s: nothing was answered meanwhile", late)
                warned = now
    finally:
        # without this loop nothing pushes the timer back, and it would end a healthy server
        faulthandler.cancel_dump_traceback_later()


def start() -> "Optional[asyncio.Task[None]]":
    """For the server's start. HOMEBOT_STALL_SECONDS=0 turns it off."""
    try:
        limit = float(os.getenv("HOMEBOT_STALL_SECONDS", "").strip() or STALL_S)
    except ValueError:
        limit = STALL_S
    return asyncio.create_task(_watch(limit)) if limit > 0 else None


def stop(task: "Optional[asyncio.Task[None]]") -> None:
    """For the server's shutdown, first: a slow one is not a stuck one."""
    if task:
        faulthandler.cancel_dump_traceback_later()
        task.cancel()
