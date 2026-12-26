"""Answers that are slow to make: hand out the last one at once and make a new one in the background.

A caller waits only when there is nothing to hand out, or what there is has become too old to pass as current.
"""
import asyncio
import logging
import time
from typing import Any, Awaitable, Callable, Dict, Hashable, Optional, Set, Tuple

logger = logging.getLogger("homebot.kept")

RETRY_S = 60.0      # a failed refresh is not tried again at every request
MOST = 64           # keys hold dates and filters, so the oldest are let go
LIMIT_S = 90.0      # one that never comes back is given up, or everyone after it would wait for it too

Make = Callable[[], Awaitable[Any]]


class Kept:
    def __init__(self) -> None:
        self.values: Dict[Hashable, Tuple[float, Any]] = {}       # key -> (when made, answer)
        self._making: Dict[Hashable, "asyncio.Task[Any]"] = {}
        self._failed: Dict[Hashable, float] = {}                  # key -> not before this
        self._tasks: Set["asyncio.Task[Any]"] = set()             # asyncio only holds its tasks weakly

    async def get(self, key: Hashable, make: Make, fresh: float, oldest: float) -> Any:
        """The answer for key. Younger than fresh: as it is. Younger than oldest: as it is, and a new one is
        made behind it. Otherwise wait for a new one, and raise what making it raised."""
        had = self.values.get(key)
        if had:
            age = time.monotonic() - had[0]
            if age < fresh:
                return had[1]
            if age < oldest:
                if time.monotonic() >= self._failed.get(key, 0.0):
                    self._start(key, make)
                return had[1]
        # one caller leaving must not stop it for the others
        return await asyncio.shield(self._start(key, make))

    def last(self, key: Hashable) -> Optional[Any]:
        had = self.values.get(key)
        return had[1] if had else None

    def clear(self) -> None:
        """Forget everything, also what is being made right now: it may be from before a change."""
        self.values.clear()
        self._making.clear()
        self._failed.clear()

    def _start(self, key: Hashable, make: Make) -> "asyncio.Task[Any]":
        task = self._making.get(key)
        if task and not task.done() and task.get_loop() is asyncio.get_running_loop():
            return task

        async def run() -> Any:
            value = await asyncio.wait_for(make(), LIMIT_S)
            if self._making.get(key) is asyncio.current_task():     # not cleared meanwhile
                self.values[key] = (time.monotonic(), value)
                self._failed.pop(key, None)
                while len(self.values) > MOST:
                    del self.values[min(self.values, key=lambda k: self.values[k][0])]
            return value

        def done(task: "asyncio.Task[Any]") -> None:
            self._tasks.discard(task)
            error = None if task.cancelled() else task.exception()
            if self._making.get(key) is not task:
                return
            del self._making[key]
            if error:
                self._failed[key] = time.monotonic() + RETRY_S
                logger.warning("could not renew %s: %s", key, type(error).__name__)

        task = self._making[key] = asyncio.create_task(run())
        self._tasks.add(task)
        task.add_done_callback(done)
        return task
