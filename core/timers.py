"""Timers: "lights off in 20 minutes", "remind me at 6 to call home", "timer for 10 minutes", "lights off every night at 11",
"purifier on for 30 minutes", "remind me when the print finishes to take it out", "snooze". Slow fades are in core/fades.py.

A timer is either a reminder or one simple command that core/quick_commands.py understands, so it runs without any
model and cannot do more than typing that command would. They are kept in data/timers.json and survive a restart.
core/routines.py calls tick().
"""
from __future__ import annotations

import asyncio
import html
import json
import logging
import os
import re
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

from core import protected, roles

logger = logging.getLogger("homebot.timers")

DATA_DIR = os.getenv("DATA_DIR", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data"))
FILE = os.path.join(DATA_DIR, "timers.json")
MOST = 20
LONGEST = 7 * 24 * 3600
LATE = 30 * 60          # a command this late is dropped: lights must not go off long after they were meant to
RETRY = 60
SNOOZE = 10 * 60
DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
REPEATS = {"daily": tuple(range(7)), "weekdays": (0, 1, 2, 3, 4), "weekends": (5, 6), **{d: (i,) for i, d in enumerate(DAYS)}}
OFTEN = 10 * 60         # the shortest "every ..."
AWAKE = (8, 23)         # "every hour" keeps quiet outside these hours
EVENTS = {"print_done": ("when the print finishes", "The print is finished", 48 * 3600),
          "door_opens": ("when the door opens", "The door opened", 24 * 3600)}
PRINTING = ("RUNNING", "PREPARE", "PAUSE", "SLICING")
RUNS = ("control", "mode", "music", "volume", "printer_light")      # the quick commands a timer may hold

_timers: Optional[List[Dict[str, Any]]] = None
changes = 0                                 # goes up with every timer that is set or moved: proof for the chat
_last: Optional[Dict[str, Any]] = None       # the reminder that was given last, for "snooze"


# --- Files and time ----------------------------------------------------------

def read_json(path: str, empty: Any) -> Any:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, type(empty)) else empty
    except FileNotFoundError:
        return empty
    except Exception as e:
        logger.warning("could not read %s: %s", os.path.basename(path), type(e).__name__)
        return empty


def write_json(path: str, data: Any) -> None:
    """Swapped in whole: a process that ends mid-write (a crash, core/watchdog.py) leaves the old file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        if os.path.exists(path):        # a file kept private stays private
            os.chmod(tmp, os.stat(path).st_mode & 0o777)
        json.dump(data, f, indent=1)
    os.replace(tmp, path)


def zone() -> ZoneInfo:
    from core.personas import home_tz
    return home_tz()


def clock() -> datetime:
    return datetime.now(zone())


def _all() -> List[Dict[str, Any]]:
    global _timers
    if _timers is None:
        _timers = [t for t in read_json(FILE, []) if isinstance(t, dict) and {"id", "due", "text"} <= set(t)]
    return _timers


def _save() -> None:
    write_json(FILE, _all())


# --- Words -------------------------------------------------------------------

_COUNT = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "twelve": 12, "fifteen": 15, "twenty": 20,
          "thirty": 30, "forty five": 45, "forty-five": 45, "half a": .5, "half an": .5}
_UNIT = {"h": 3600, "m": 60, "s": 1}
_PART = (r"(?:\d+(?:\.\d+)?|half an?|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty[ -]five) ?"
         r"(?:hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\b")
_DURATION = rf"{_PART}(?:(?: and)? {_PART})*"
_CLOCK = r"(?:\d{1,2}(?:[:.]\d{2})? ?(?:am|pm|a\.m|p\.m)?|noon|midnight)"
_WHEN = rf"(?:(?:in|after) (?P<dur>{_DURATION})|(?P<tom1>tomorrow )?at (?P<clock>{_CLOCK})(?P<tom2> tomorrow)?)"


def _seconds(words: str) -> float:
    total = 0.0
    for n, unit in re.findall(r"(\d+(?:\.\d+)?|half an?|forty[ -]five|[a-z]+) ?(h|m|s)[a-z]*", re.sub(r"\band ", "", words)):
        total += (_COUNT[n] if n in _COUNT else float(n)) * _UNIT[unit]
    return total


def _next(words: str, tomorrow: bool, now: datetime) -> Optional[datetime]:
    """The next time a clock shows this. "at 6" without am or pm is whichever six comes first."""
    if words in ("noon", "midnight"):
        hours, minute = [12 if words == "noon" else 0], 0
    else:
        m = re.fullmatch(r"(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m|p\.m)?", words)
        if not m:
            return None
        hour, minute, half = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").replace(".", "")
        if minute > 59 or hour > 23 or (half and not 1 <= hour <= 12):
            return None
        if half:
            hours = [hour % 12 + (12 if half == "pm" else 0)]
        elif tomorrow or hour == 0 or hour > 12:
            hours = [hour]
        else:
            hours = [hour % 12, hour % 12 + 12]
    day = now + timedelta(days=1) if tomorrow else now
    times = [day.replace(hour=h, minute=minute, second=0, microsecond=0) for h in hours]
    return min(t if t > now else t + timedelta(days=1) for t in times)


def _due(m: "re.Match[str]", now: datetime) -> Optional[datetime]:
    if m.group("dur"):
        return now + timedelta(seconds=_seconds(m.group("dur")))
    return _next(m.group("clock"), bool(m.group("tom1") or m.group("tom2")), now)


def _split(words: str, now: datetime) -> Optional[Tuple[str, datetime]]:
    """(what, when) of words that start or end with a time."""
    for pattern in (rf"(?P<what>.*?)(?:^| ){_WHEN}", rf"{_WHEN}(?: (?P<what>.+))?"):
        m = re.fullmatch(pattern, words)
        if m:
            due = _due(m, now)
            return ((m.group("what") or "").strip(), due) if due else None
    m = re.fullmatch(rf"(?P<dur>{_DURATION}) (?:mein|me|baad|ke baad) (?P<what>.+)", words)
    return (m.group("what"), now + timedelta(seconds=_seconds(m.group("dur")))) if m else None


_EVERY = (r"(?P<daily>every ?day|daily|each day|every (?P<part>morning|night|evening))|(?P<weekdays>on weekdays|every weekday)|"
          rf"(?P<weekends>on weekends|every weekend)|every (?P<day>{'|'.join(DAYS)})s?|on (?P<days>{'|'.join(DAYS)})s|"
          rf"on (?P<once>{'|'.join(DAYS)})")
_AT = rf"at {_CLOCK}"
_EVENT = (r"(?:(?P<print_done>(?:the |my )?(?:3d )?(?:print|printer|printing)(?:'s| is| has| gets)? "
          r"(?:finish(?:es|ed)?|done|completed?|completes|over|ends))|"
          r"(?P<door_opens>(?:the |my )?(?:(?:room|main|front|bedroom) )?door (?:opens|is opened|gets opened)))")
_ME = r"(?:remind|tell|alert|notify|ping|nudge|message|let) me"
_ALIKE = ((r"(?:give|send) me an? (?:nudge|reminder|ping|poke|shout|heads up)|(?:nudge|ping|poke|buzz|alert) me|"
           r"don'?t let me forget|tell me(?= to )|(?:set|add|make|create) (?:me )?an? reminder", "remind me"),
          (r"(?:(?:set|start|make) )?(?:(?:an|the|my) )?alarm (?:for|at) ", "remind me alarm at "),
          (r"(?:(?:set|start) )?(?:(?:an|the) )?alarm in ", "remind me alarm in "),
          (r"wake me(?: up)? (?=at |in |tomorrow |every|on )", "remind me to wake up "))


def _at_night(m: "re.Match[str]") -> str:
    """Twelve to five at night is after midnight."""
    hour = int(m.group(1))
    return f"at {hour}{m.group(2) or ''}" + ("" if hour > 12 or hour == 0 else " am" if hour == 12 or hour < 6 else " pm")


def _alike(t: str) -> str:
    """The many ways to say the same thing."""
    t = re.sub(r"\b(?:tonight|this evening) at (\d{1,2})([:.]\d{2})?(?= |$)(?! ?[ap]\.?m)", _at_night, t)
    t = re.sub(r"\bat (\d{1,2})([:.]\d{2})? (?:tonight|in the evening|at night)\b", _at_night, t)
    t = re.sub(r"\bat (\d{1,2}(?:[:.]\d{2})?) in the morning\b", r"at \1 am", t)
    if re.match(r"wake\b|(?:(?:set|start|make) )?(?:(?:an?|the|my) )?(?:alarm|wake[- ]?up light)\b", t):
        # nobody means seven in the evening
        t = re.sub(r"\b(at|for) ([4-9]|1[01])([:.]\d{2})?(?= |$)(?! ?[ap]\.?m)", r"\1 \2\3 am", t)
    m = (re.fullmatch(r"(?:mujhe )?(\d{1,2}(?:[:.]\d{2})?) baje (?:yaad dila(?:na|o| do| dena))(?: ki)? (.+)", t))
    if m:
        return f"remind me at {m.group(1)} to {m.group(2)}"
    m = re.fullmatch(rf"(?:mujhe )?({_DURATION}) (?:mein|me|baad) yaad dila(?:na|o| do| dena)(?: ki)? (.+)", t)
    if m:
        return f"remind me in {m.group(1)} to {m.group(2)}"
    for pattern, plain in _ALIKE:
        found = re.match(rf"(?:{pattern})", t)
        if found:
            return " ".join((plain + t[found.end():]).split()) if not plain.endswith(" ") else plain + t[found.end():]
    return t


def _more(t: str, now: datetime) -> Optional[Dict[str, Any]]:
    """Snooze, more time, for a while, slow fades, when something happens, every day."""
    m = (re.fullmatch(rf"snooze(?: (?:it|that|the reminder))?(?: (?:for )?(?P<d>{_DURATION}))?", t)
         or re.fullmatch(rf"remind me (?:again|later)(?: in (?P<d>{_DURATION}))?", t))
    if m:
        return {"action": "snooze", "what": "", "seconds": round(_seconds(m.group("d"))) if m.group("d") else SNOOZE}
    m = (re.fullmatch(rf"(?:add|give(?: me)?) ({_DURATION})(?: more)? (?:to|on) (?:(?:the|my) )?timer", t)
         or re.fullmatch(rf"extend (?:(?:the|my) )?timer (?:by|for) ({_DURATION})", t))
    if m:
        return {"action": "more", "what": "", "seconds": round(_seconds(m.group(1)))}
    m = re.fullmatch(rf"(?:slowly )?(?:fade|dim)(?P<out> out| down)? ?(?:(?:all|the|my) )*(?:lights|lamps)(?P<out2> out| down| off)?"
                     rf"(?: slowly)?(?: (?:over|in|for) (?P<d>{_DURATION}))?", t)
    if m and (t.startswith("fade") or "slowly" in t or (m.group("d") and " over " in t)):
        return {"action": "fade", "what": "", "seconds": round(_seconds(m.group("d"))) if m.group("d") else 20 * 60}

    m = (re.fullmatch(rf"(?:{_ME}|let me know) (?:when|once|as soon as) {_EVENT}(?: (?:to|that) (?P<what>.+))?", t)
         or re.fullmatch(rf"remind me (?:to )?(?P<what>.+) (?:when|once|as soon as) {_EVENT}", t)
         or re.fullmatch(rf"(?:when|once|as soon as) {_EVENT},? (?:{_ME} to|remind me) (?P<what>.+)", t))
    if m:
        return {"action": "remind", "what": m.group("what") or "", "when": "print_done" if m.group("print_done") else "door_opens"}
    m = (re.fullmatch(rf"(?:when|once|as soon as) {_EVENT},? (?P<what>.+)", t)
         or re.fullmatch(rf"(?P<what>.+) (?:when|once|as soon as) {_EVENT}", t))
    if m and refusal(m.group("what")) is None:
        return {"action": "do", "what": m.group("what"), "when": "print_done" if m.group("print_done") else "door_opens"}

    m = re.fullmatch(rf"(?P<what>.+) for (?P<d>{_DURATION})", t)
    if m and _back(m.group("what")):
        return {"action": "for", "what": m.group("what"), "seconds": round(_seconds(m.group("d")))}

    m = re.fullmatch(rf"remind me every (?P<d>{_DURATION}|hour|half hour)(?: (?:to|about|that) (?P<what>.+))?", t) \
        or re.fullmatch(rf"remind me (?:to |about |that )?(?P<what>.+) every (?P<d>{_DURATION}|hour|half hour)", t)
    if m:
        step = {"hour": 3600, "half hour": 1800}.get(m.group("d")) or round(_seconds(m.group("d")))
        return {"action": "remind", "what": m.group("what") or "", "seconds": step, "repeat": "interval"}
    for m in re.finditer(rf"(?:^|(?<= ))(?:{_EVERY})(?= |$)", t):
        before, after = t[:m.start()].strip(), t[m.end():].strip()
        by_time = re.match(rf"{_AT}(?: |$)", after) or re.search(rf"(?:^| ){_AT}$", before)
        opens = not before or re.fullmatch(r"remind me(?: to wake up)?|wake me(?: up)?", before)
        ends = not after and not m.group("once") and not re.search(r"\b(?:the|my|a|an|this|next|our)$", before)
        if not (by_time or opens or ends):
            continue            # a word of the reminder itself: "send the daily report"
        rest = " ".join(f"{before} {after}".split())
        if m.group("part") == "morning":
            rest = re.sub(r"\bat (\d{1,2}(?:[:.]\d{2})?)(?= |$)(?! ?[ap]\.?m)", r"at \1 am", rest)
        elif m.group("part"):
            rest = re.sub(r"\bat (\d{1,2})([:.]\d{2})?(?= |$)(?! ?[ap]\.?m)", _at_night, rest)
        if re.search(rf"\bin {_DURATION}", rest) or " tomorrow" in rest:
            return None
        once = parse(rest, now)
        if not once or once["action"] not in ("remind", "do", "wake") or "when" in once or "repeat" in once:
            return None
        repeat = m.group("day") or m.group("days") or m.group("once") or next(k for k in ("daily", "weekdays", "weekends") if m.group(k))
        due = _on_a_day(now + timedelta(seconds=once["seconds"]), REPEATS[repeat])
        return {**once, "seconds": round((due - now).total_seconds()), **({} if m.group("once") else {"repeat": repeat})}
    return None


def _on_a_day(due: datetime, days: Tuple[int, ...]) -> datetime:
    while due.weekday() not in days:
        due += timedelta(days=1)
    return due


def _wake(t: str, now: datetime) -> Optional[Dict[str, Any]]:
    m = (re.fullmatch(rf"(?:remind me to )?wake (?:me )?(?:up )?(?:with|using) (?:(?:the|my) )?(?:lights?|lamps?) {_WHEN}", t)
         or re.fullmatch(rf"(?:remind me to )?wake (?:me )?(?:up )?{_WHEN} (?:with|using) (?:(?:the|my) )?(?:lights?|lamps?)", t)
         or re.fullmatch(rf"(?:(?:set|start) )?(?:(?:a|the|my) )?wake[- ]?up light {_WHEN}", re.sub(r"light for (?=\d)", "light at ", t)))
    due = _due(m, now) if m else None
    return _args("wake", "", due, now) if due else None


def _back(command: str) -> Optional[str]:
    """The command that undoes an on or off command, or None."""
    from core import quick_commands
    found = quick_commands.match(command, timers_too=False)
    if found is None or found.say != "control" or set(found.args) != {"device", "action"} or refusal(command):
        return None
    device, state = str(found.args["device"]), "off" if found.args["action"] == "on" else "on"
    for name in (quick_commands._label(device).lower(), device):
        back = quick_commands.match(f"turn {state} {name}", timers_too=False)
        if back and back.args == {"device": device, "action": state} and not refusal(f"turn {state} {name}"):
            return f"turn {state} {name}"
    return None


def parse(t: str, now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    """What a whole, normalised message asks for, as arguments of the timer tool, or None."""
    now, t = now or clock(), _alike(t)
    if re.fullmatch(r"(?:how (?:much time|long)(?: is)? (?:left|remaining)|(?:how much )?time left)(?: (?:on|for|in) (?:the |my )?timer)", t):
        return {"action": "list"}
    more = _wake(t, now) or _more(t, now)
    if more:
        return more
    if re.fullmatch(r"(?:(?:what|which|show|list)(?: me)? )?(?:(?:are|my|the|any|all) )*(?:timers|reminders)"
                    r"(?: (?:are )?(?:set|running|on|active|there|left|do i have))?", t):
        return {"action": "list"}
    m = re.fullmatch(r"(?:cancel|stop|delete|remove|clear) (?:(all)(?: of)? ?)?(?:(?:the|my|this|that) )?(timers?|reminders?|alarms?)", t)
    if m:
        many = m.group(1) or m.group(2) in ("timers", "reminders")
        return {"action": "cancel", "which": "all" if many else "alarm" if m.group(2).startswith("alarm") else None}
    m = re.fullmatch(r"(?:cancel|stop|delete|remove) (?:(?:the|my|this|that) )?(?!(?:the|my|a|an|this|that|last|all|other) )(.+?) (?:timer|reminder|alarm)", t)
    if m and m.group(1) not in ("the", "my", "a", "an", "this", "that", "last", "all", "other"):
        return {"action": "cancel", "which": m.group(1)}

    m = (re.fullmatch(rf"(?:(?:set|start) )?(?:(?:a|an|the) )?({_DURATION}) timer", t)
         or re.fullmatch(rf"(?:(?:set|start) )?(?:(?:a|the) )?timer(?: for| of)? ({_DURATION})", t))
    if m:
        return _args("remind", "", now + timedelta(seconds=_seconds(m.group(1))), now)
    m = re.fullmatch(r"(?:remind me(?! (?:what|who|whom|whose|when|where|why|how|which)\b)|(?:set|add) (?:a )?reminder)(?: for)? (.+)", t)
    if m:
        found = _split(m.group(1), now)
        if not found:
            return None
        what = re.sub(r"^(?:to|that|about|for) ", "", found[0])
        # "remind me to go in 5 minutes at 8": two times, so it is not clear
        return None if re.search(rf"\b{_WHEN}$", what) else _args("remind", what, found[1], now)

    found = _split(t, now)
    if found and found[0] and refusal(found[0]) is None:
        return _args("do", found[0], found[1], now)
    return _anyhow(t, now)


_PLEASE = (r"\b(?:remind me(?! (?:what|who|whom|whose|when|where|why|how|which|of)\b)|(?:nudge|poke|ping|buzz) me|wake me(?: up)?|"
           r"don'?t let me|make sure (?:that )?i)\b")


def _anyhow(t: str, now: datetime) -> Optional[Dict[str, Any]]:
    """A plain request to be reminded, in any words, with exactly one time in it. The small chat model promises these
    and then forgets to set them."""
    if not re.search(_PLEASE, t) or re.search(r"\b(?:every|each|daily|when|once|if|yesterday|did|didn'?t|said|told|unless|workstation|desk)\b", t):
        return None
    times = list(re.finditer(rf"(?:^|(?<= )){_WHEN}(?= |,|$)", t))
    if len(times) != 1 or len(re.findall(rf"\b(?:{_DURATION}|at \d{{1,2}})", t)) != 1:
        return None
    due = _due(times[0], now)
    if not due:
        return None
    what = f"{t[:times[0].start()]} {t[times[0].end():]}"
    what = re.sub(r"\b(?:remind me|(?:nudge|poke|ping|buzz) me|make sure (?:that )?i (?:hear about|know about|remember(?: to)?|don'?t forget(?: to)?))\b", " ", what)
    what = re.sub(r"(?:[ ,]+(?:ok|okay|alright|please|baby))+$|^(?:(?:hey|baby|babe|so|and|to|about|that|ok)[ ,]+)+", "", " ".join(what.split()).strip(" ,"))
    return _args("remind", re.sub(r" ,", ",", what).strip(" ,"), due, now)


def _args(kind: str, what: str, due: datetime, now: datetime) -> Optional[Dict[str, Any]]:
    wait = (due - now).total_seconds()
    return {"action": kind, "what": what, "seconds": round(wait)} if 0 < wait <= LONGEST else None


def refusal(command: str) -> Optional[str]:
    """Why a timer cannot hold this command, or None when it can."""
    from core import quick_commands
    found = quick_commands.match(command, timers_too=False)
    if found is None or found.say not in RUNS:
        return "A timer can only hold one simple command, like \"lights off\" or \"goodnight mode\"."
    device = str(found.args.get("device") or "")
    try:
        if found.tool == "home_control":
            protected.check(device, "turn_" + str(found.args.get("action")))
    except PermissionError as e:
        return str(e)
    return None


def _time(due: float, now: datetime) -> str:
    at = datetime.fromtimestamp(due, now.tzinfo)
    days = (at.date() - now.date()).days
    return f"{at:%H:%M}" + ("" if days == 0 else " tomorrow" if days == 1 else f" on {at:%A}")


def _when(t: Dict[str, Any], now: datetime) -> str:
    if t.get("when"):
        return EVENTS[t["when"]][0]
    if t["kind"] == "fade":
        return "until " + _time(t["due"], now)
    repeat = t.get("repeat")
    if not repeat:
        return _time(t["due"], now)
    if repeat == "interval":
        hours, minutes = divmod(round(t["step"] / 60), 60)
        every = " ".join(x for x in (f"{hours} h" if hours else "", f"{minutes} min" if minutes else "") if x)
        return f"every {every}, next {_time(t['due'], now)}"
    at = datetime.fromtimestamp(t["due"], now.tzinfo)
    return f"{at:%H:%M} " + {"daily": "every day", "weekdays": "on weekdays", "weekends": "at weekends"}.get(repeat, f"every {repeat.capitalize()}")


def _about(t: Dict[str, Any]) -> str:
    if t["kind"] == "fade":
        return "Lights fade out"
    if t["kind"] == "wake":
        return "Wake-up light"
    if t["kind"] == "do":
        return t["text"][:1].upper() + t["text"][1:]
    return f"Reminder: {t['text']}" if t["text"] else "Timer"


# --- Setting -----------------------------------------------------------------

def add(kind: str, text: str, seconds: Optional[float], now: Optional[datetime] = None, repeat: Optional[str] = None,
        when: Optional[str] = None, **more: Any) -> str:
    """Set one and say so. Nothing is set when the answer starts with NOT DONE."""
    now, text = now or clock(), " ".join(str(text or "").split())[:200]
    if repeat and repeat != "interval" and repeat not in REPEATS:
        return "NOT DONE: repeat is daily, weekdays, weekends, interval or a day like monday."
    if when:
        if when not in EVENTS or repeat:
            return "NOT DONE: that cannot be waited for."
        if when == "print_done" and _printer() not in PRINTING:
            return "NOT DONE: nothing is printing right now."
        seconds = EVENTS[when][2]
        more["was"] = _door()
    if not seconds or not 0 < seconds <= LONGEST:
        return "NOT DONE: a timer can run for up to 7 days."
    if repeat == "interval" and (kind != "remind" or not OFTEN <= seconds <= 24 * 3600):
        return "NOT DONE: only reminders can repeat like that, every 10 minutes at the most."
    if len(_all()) >= MOST:
        return f"NOT DONE: there are already {MOST} timers."
    if kind == "do":
        why = refusal(text)
        if why:
            return f"NOT DONE: {why}"
    due = (now + timedelta(seconds=seconds + .5)).replace(microsecond=0)       # seconds were rounded: 23:00, not 22:59:59.6
    if repeat == "interval":
        due, more["step"] = _awake(due), seconds
    elif repeat:
        due = _on_a_day(due, REPEATS[repeat])
    timer = {"id": uuid.uuid4().hex[:8], "kind": kind, "text": text, "due": due.timestamp(), "set": now.timestamp(),
             **({"repeat": repeat} if repeat else {}), **({"when": when} if when else {}), **more}
    global changes
    changes += 1
    _all().append(timer)
    _all().sort(key=lambda t: t["due"])
    _save()
    return f"Set {'' if when or repeat == 'interval' or kind == 'fade' else 'for '}{_when(timer, now)}. {_about(timer)}."


def _awake(due: datetime) -> datetime:
    if AWAKE[0] <= due.hour < AWAKE[1]:
        return due
    morning = due.replace(hour=AWAKE[0], minute=0, second=0, microsecond=0)
    return morning if due.hour < AWAKE[0] else morning + timedelta(days=1)


def snooze(seconds: Optional[float] = None, now: Optional[datetime] = None) -> str:
    now = now or clock()
    if not _last or now.timestamp() - _last["at"] > 2 * 3600:
        return "NOT DONE: there was no reminder in the last two hours."
    return add("remind", _last["text"], seconds or SNOOZE, now)


def more(seconds: float) -> str:
    """More time for the one timer there is."""
    found = [t for t in _all() if t["kind"] in ("do", "remind") and not t.get("repeat") and not t.get("when")]
    if len(found) != 1:
        return "NOT DONE: " + ("there is no timer running." if not found else "there is more than one timer.")
    t, now = found[0], clock()
    if t["due"] + seconds - now.timestamp() > LONGEST:
        return "NOT DONE: a timer can run for up to 7 days."
    global changes
    changes += 1
    t["due"] += seconds
    _all().sort(key=lambda t: t["due"])
    _save()
    return f"Now {_time(t['due'], now)}. {_about(t)}."


def _already(device: str, state: str) -> bool:
    from core.state_bus import state_bus
    from core.toolbox import home
    things = home.group(device) or [state_bus.get_state(device) or {}]
    return all(s.get("state") == state for s in things)


async def for_a_while(command: str, seconds: float) -> str:
    """Do it now and undo it later."""
    from core import quick_commands
    back = _back(command)
    if not back:
        return "NOT DONE: that only works with switching one thing on or off."
    found = quick_commands.match(command, timers_too=False).args
    if _already(found["device"], found["action"]):
        return f"NOT DONE: it is already {found['action']}, so there is nothing to undo later."
    if len(_all()) >= MOST or not 0 < seconds <= LONGEST:
        return "NOT DONE: that timer cannot be set."
    answer = await quick_commands.run(command)
    if not answer or _BAD.search(answer[0]):
        return "NOT DONE: " + (answer[0].removeprefix("That did not work: ") if answer else "it did not go through.")
    return f"{answer[0]} {add('do', back, seconds)}"


def listed(now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    now = now or clock()
    return [{"id": t["id"], "kind": t["kind"], "name": _about(t), "due": datetime.fromtimestamp(t["due"], now.tzinfo).isoformat(),
             "time": _when(t, now)} for t in _all()]


def cancel(which: Optional[str]) -> str:
    """One by id, "all", or the only one there is."""
    timers = _all()
    if not timers:
        return "There are no timers."
    if which == "all":
        gone = list(timers)
    elif which:
        said = which.lower()
        if said == "alarm":
            gone = [t for t in timers if t["kind"] == "wake" or (t["kind"] == "remind" and t["text"].lower() in ("alarm", "wake up"))]
        else:
            gone = ([t for t in timers if t["id"] == which or t["text"].lower() == said]
                    or [t for t in timers if re.search(rf"\b{re.escape(said)}\b", f"{_about(t)} {t['text']}".lower())])
        if len(gone) > 1:
            return "NOT DONE: more than one fits. " + "; ".join(_about(t) for t in gone)
    else:
        gone = timers[:] if len(timers) == 1 else []
        if not gone:
            return "NOT DONE: there is more than one. " + "; ".join(f"{t['name']} at {t['time']}" for t in listed())
    if not gone:
        return "NOT DONE: there is no such timer."
    timers[:] = [t for t in timers if t not in gone]
    _save()
    return "Cancelled: " + "; ".join(_about(t) for t in gone) + "."


# --- Running -----------------------------------------------------------------

async def tell(text: str) -> bool:
    from core.telegram_bot import send_telegram_notification
    return bool(await send_telegram_notification(html.escape(text, quote=False)))


async def speak(text: str) -> bool:
    """Out loud on the Echo."""
    from core.plugin_manager import plugin_manager
    fn = next((f for f in plugin_manager.get_all_tools() if getattr(f, "__name__", "") == "alexa_speak"), None)
    if fn is None:
        return False
    try:
        return bool((await asyncio.wait_for(fn(text), 10)).get("success"))
    except Exception as e:
        logger.warning("the Echo did not speak: %s", type(e).__name__)
        return False


_BAD = re.compile(r"did not work|FAILED|^Refused|has not confirmed|Did not answer|NOTHING", re.M)


def _printer() -> str:
    from core.state_bus import state_bus
    s = state_bus.get_state(roles.sensor("printer_status")) or {}
    return str((s.get("attributes") or {}).get("gcode_state") or s.get("state") or "").upper()


def _door() -> str:
    from core.state_bus import state_bus
    return str((state_bus.get_state(roles.sensor("room_door")) or {}).get("state") or "")


async def _wait_for(t: Dict[str, Any], now: datetime) -> bool:
    """Whether what this one waits for has happened. Gives up, and says so, when it no longer can."""
    given_up = None
    if t["when"] == "door_opens":
        door, was = _door(), t.get("was")
        if door in ("on", "off") and door != was:
            t["was"] = door
            _save()
            if door == "on" and was == "off":
                return True
    else:
        state = _printer()
        if state in ("FINISH", "SUCCESS"):
            return True
        if state == "IDLE":         # cancelled, or it ended while HomeBot was not looking
            t.setdefault("idle", now.timestamp())
        else:
            t.pop("idle", None)
        if state == "FAILED" or now.timestamp() - t.get("idle", now.timestamp()) >= 120:
            given_up = "The print failed" if state == "FAILED" else "The print stopped"
    if not given_up and t["due"] <= now.timestamp():
        given_up = "I stopped waiting"
    if given_up:
        _drop(t)
        await tell(f"⏰ {given_up}" + (f", so this was not done: {t['text']}" if t["text"] else ""))
    return False


async def tick(now: Optional[datetime] = None) -> None:
    """Run what is due. One that fails is tried once more, then reported."""
    now = now or clock()
    for t in [t for t in _all() if t["kind"] in ("do", "remind") and (t.get("when") or t["due"] <= now.timestamp())]:
        if t not in _all():
            continue        # cancelled while an earlier one ran
        try:
            if t.get("when"):
                if not await _wait_for(t, now):
                    continue
                t["due"], t["text"] = now.timestamp(), t["text"] or EVENTS[t.pop("when")][1]
                t.pop("when", None)
            await (_remind if t["kind"] == "remind" else _do)(t, now)
        except Exception as e:
            logger.error("timer failed: %s", type(e).__name__, exc_info=True)
            _done(t, now)


def _drop(t: Dict[str, Any]) -> None:
    if t in _all():
        _all().remove(t)
        _save()


def _done(t: Dict[str, Any], now: datetime) -> None:
    """Gone, or on to the next time."""
    if not t.get("repeat"):
        return _drop(t)
    if t not in _all():
        return              # cancelled meanwhile
    due = datetime.fromtimestamp(t.pop("first", t["due"]), now.tzinfo)
    while due <= now:
        due += timedelta(seconds=t["step"]) if t["repeat"] == "interval" else timedelta(days=1)
    t["due"] = (_awake(due) if t["repeat"] == "interval" else _on_a_day(due, REPEATS[t["repeat"]])).timestamp()
    t.pop("tries", None)
    _all().sort(key=lambda t: t["due"])
    _save()


def _again(t: Dict[str, Any], now: datetime) -> None:
    t["due"], t["tries"] = now.timestamp() + RETRY, t.get("tries", 0) + 1
    _save()


async def _remind(t: Dict[str, Any], now: datetime) -> None:
    first = t.setdefault("first", t["due"])
    late = now.timestamp() - first
    words = f"Reminder: {t['text']}" if t["text"] else "Your timer is done"
    told, spoken = await asyncio.gather(tell("⏰ " + (t["text"] or words) + (f" (was due at {_time(first, now)})" if late > 120 else "")),
                                        speak(words) if late < LATE else asyncio.sleep(0, False))
    if told or spoken or t.get("tries", 0) >= 30:
        if not (told or spoken):
            logger.error("a reminder could not be delivered")
        global _last
        _last = {"text": t["text"], "at": now.timestamp()}
        _done(t, now)
    else:
        _again(t, now)


async def _do(t: Dict[str, Any], now: datetime) -> None:
    from core import quick_commands
    was_due = t["due"]
    _done(t, now)       # before it runs: a crash must not run it twice
    if now.timestamp() - was_due > LATE:
        await tell(f"⏰ Skipped \"{t['text']}\": it was due at {_time(was_due, now)}, but HomeBot was not running.")
        return
    answer = await quick_commands.run(t["text"])
    reply = answer[0] if answer else "I no longer understand that command."
    if not answer or _BAD.search(reply):
        if t.get("tries", 0) < 1:
            again = {k: v for k, v in t.items() if k not in ("repeat", "step")} | {"id": uuid.uuid4().hex[:8]} if t.get("repeat") else t
            _all().append(again)
            _again(again, now)
            return
        await tell(f"⏰ \"{t['text']}\" did not go as planned. {reply}")
