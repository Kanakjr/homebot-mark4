"""Timers and reminders."""
from typing import Literal, Optional

from core import fades, timers
from core.toolbox import tool


@tool()
async def timer(action: Literal["remind", "do", "for", "fade", "wake", "snooze", "more", "list", "cancel"], what: str = "",
                seconds: Optional[int] = None, at: Optional[str] = None, repeat: Optional[str] = None,
                when: Optional[Literal["print_done", "door_opens"]] = None, which: Optional[str] = None) -> str:
    """Reminders, alarms, and one simple home command run later. Nothing is set unless this is called. Say the time it answers with.

    Args:
        action: do = a command later; for = a command now, undone after seconds; fade = lamps slowly out; wake = lamps slowly up, ready at the time; more = add seconds
        what: the reminder in their own words with nothing added, or a command like "lights off", "goodnight mode"
        seconds: how long from now
        at: clock time like "18:30", the next time it comes
        repeat: daily, weekdays, weekends, a day like monday, or interval (every so many seconds)
        when: instead of a time
        which: id to cancel, or "all"
    """
    if action == "list":
        return "\n".join(f"{t['name']} {'' if t['time'][:1].isalpha() else 'at '}{t['time']} (id {t['id']})" for t in timers.listed()) or "There are no timers."
    if action == "cancel":
        return timers.cancel(which)
    if action == "snooze":
        return timers.snooze(seconds)
    if seconds is None and at:
        now = timers.clock()
        due = timers._next(at.strip().lower(), False, now)
        seconds = round((due - now).total_seconds()) if due else None
    if action == "fade":
        return fades.fade_out(seconds or 20 * 60)
    if not seconds and not when:
        return "NOT DONE: when? Give seconds or at."
    if action == "wake":
        return fades.wake(seconds, repeat)
    if action == "more":
        return timers.more(seconds)
    if action == "for":
        return await timers.for_a_while(what, seconds)
    return timers.add(action, what, seconds, repeat=repeat, when=when)
