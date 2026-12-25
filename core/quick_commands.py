"""Simple commands and questions answered without any model, so they work while Splash is paused.

The whole message must be one clearly supported command: every pattern is anchored at both ends and every
device name must match one device exactly. Anything else returns None and goes to the model as before;
falling through is always better than doing the wrong thing. Everything runs through core.toolbox, so the
protected plugs and confirmations apply here too.
"""
from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from core import home_check, modes, roles, timers, toolbox
from core.colours import RGB, WHITE
from core.guardrails import guarded_names
from core.state_bus import state_bus
from core.toolbox import home

logger = logging.getLogger("homebot.quick")


@dataclass
class Command:
    tool: str                                   # the toolbox tool that answers it
    args: Dict[str, Any] = field(default_factory=dict)
    say: str = ""                               # which wording the reply needs
    subject: Any = None


# --- Text -------------------------------------------------------------------

_PREFIX = re.compile(r"^(?:(?:hey|hi|ok|okay|please|pls|plz|kindly|homebot|zara)\b[ ,]*)+")
_REQUEST = re.compile(r"^(?:can|could|would|will) (?:you|u)\b[ ,]*(?:(?:please|pls|plz|kindly)\b[ ,]*)?")
_SUFFIX = re.compile(r"(?:[ ,]+(?:please|pls|plz|thanks|thank you|for me|right now|now|yaar|na))+$")


def normalise(text: str) -> Tuple[str, bool]:
    """(the command without politeness, whether it is a question that is not a polite request)."""
    t = (text or "").strip().lower().replace("’", "'")
    if not t or len(t) > 100 or "\n" in t:
        return "", False
    question = t.endswith("?")
    t = re.sub(r"[ .!?]+$", "", re.sub(r"\s+", " ", t))
    t = _PREFIX.sub("", t)
    request = _REQUEST.match(t)
    if request:
        t = _PREFIX.sub("", t[request.end():])
    t = _SUFFIX.sub("", t).strip()
    return t, question and not request


def _key(text: str) -> Tuple[str, ...]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    return tuple("light" if w in ("lamp", "lamps", "lights") else w for w in words if w not in ("the", "my", "a"))


def _bare(name: str) -> str:
    return re.sub(r"^(?:(?:the|my) )+", "", name.strip())


# --- Devices ----------------------------------------------------------------

_ALL = re.compile(r"^(?:(?:all(?: of)?|sab|saari|sari) )?(?:(?:the|my) )?(?:lights|lamps)$|^all(?: the)? (?:light|lamp)$")


def _device(spoken: str, domains: Tuple[str, ...] = home.CONTROL) -> Optional[dict]:
    """The one device this is the name of. No partial names: "printer" is not the printer's light."""
    if re.search(r"[^a-z0-9 _.\-']", spoken):
        return None
    name = _bare(spoken)
    wanted = _key(name)
    if not wanted:
        return None
    hidden = home.hidden()
    found = []
    for eid, s in state_bus.get_all_states().items():
        domain, slug = eid.split(".", 1)
        if domain not in domains or eid in hidden:
            continue
        names = {_key(str(s.get("name") or "")), _key(slug)}
        if domain == "light":
            names |= {k + ("light",) for k in names if "light" not in k}
        if domain == "fan" and "purifier" in slug:
            names |= {("purifier",), ("air", "purifier")}
        names.discard(())
        if name == eid or wanted in names:
            found.append(s)
    return found[0] if len(found) == 1 else None


def _target(spoken: str, domains: Tuple[str, ...] = home.CONTROL) -> Optional[str]:
    """What to hand home_control: "all lights" or one entity id."""
    if _ALL.match(spoken.strip()):
        return "all lights" if home.group("all lights") else None
    thing = _device(spoken, domains)
    return thing["entity_id"] if thing else None


def _label(eid: str) -> str:
    return str((state_bus.get_state(eid) or {}).get("name") or eid)


# --- Commands ---------------------------------------------------------------

_PRINTER_LIGHT = r"(?:3d )?printer(?:'s)?(?: chamber)? (?:light|lamp)|chamber light"
_COLOURS = "|".join(sorted([*RGB, *WHITE, "warm", "cool"], key=len, reverse=True))
_PERCENT = r"(\d{1,3}) ?(?:%|percent)"
_DO = r"(?:karo|kar do|kardo|kar dijiye|kar dena|kar)"
_HINGLISH = ((rf"(.+?) (?:band|bandh|off) {_DO}", "off"), (rf"(.+?) (?:chalu|chaalu|on) {_DO}", "on"),
             (r"(.+?) (?:jala do|jalao|jala dijiye)", "on"), (r"(.+?) (?:bujha do|bujhao|bujha dijiye)", "off"))


def _on_off(t: str) -> Optional[Command]:
    for pattern, order in ((r"(?:turn|switch|put) (on|off) (.+)", (1, 2)),
                           (r"(?:turn|switch|put) (.+) (on|off)", (2, 1)), (r"(.+) (on|off)", (2, 1))):
        m = re.fullmatch(pattern, t)
        if m:
            state, spoken = m.group(order[0]), m.group(order[1])
            return _switch(spoken, state)
    for pattern, state in _HINGLISH:
        m = re.fullmatch(pattern, t)
        if m:
            return _switch(m.group(1), state)
    return None


def _switch(spoken: str, state: str) -> Optional[Command]:
    if re.fullmatch(_PRINTER_LIGHT, _bare(spoken)):
        return Command("printer", {"action": f"light_{state}"}, "printer_light")
    device = _target(spoken)
    return Command("home_control", {"device": device, "action": state}, "control") if device else None


def _monitor_id(spoken: str) -> Optional[str]:
    thing = _device(spoken, ("switch",))
    return thing["entity_id"] if thing and roles.can(thing, "display") else None


def _monitor(t: str) -> Optional[Command]:
    m = re.fullmatch(r"(?:(?:set|change|switch|turn|put) )?(.+?)(?:'s)?(?: input)? to (usb[- ]?c|hdmi|dp|displayport)", t)
    if m:
        device, extra = _monitor_id(m.group(1)), {"input": m.group(2).replace(" ", "-")}
    else:           # "monitor brightness 40": lights need a percent sign or "to", the monitor does not
        m = re.fullmatch(r"(?:(?:set|dim|change|turn|put) )?(.+?)(?:'s)? brightness (\d{1,3})", t)
        if not m or int(m.group(2)) > 100:
            return None
        device, extra = _monitor_id(m.group(1)), {"brightness": int(m.group(2))}
    return Command("home_control", {"device": device, "action": "on", **extra}, "control") if device else None


def _brightness(t: str) -> Optional[Command]:
    for pattern in (
        rf"(?:set|change|turn|make) (?:the )?brightness of (.+?) to (\d{{1,3}}) ?(?:%|percent)?",
        rf"(?:turn|switch) on (.+?) (?:at|to) {_PERCENT}",
        rf"(?:turn|switch) (.+?) on (?:at|to) {_PERCENT}",
        rf"(?:set|dim|change|turn|put) (.+?)(?:'s)?(?: brightness)? to (\d{{1,3}}) ?(?:%|percent)?",
        rf"(?:set|dim|change|turn|put) (.+?)(?:'s)?(?: brightness)? at {_PERCENT}",   # "at 8" alone is a time
        rf"(?:(?:set|dim) )?(.+?)(?: brightness)? {_PERCENT}",
    ):
        m = re.fullmatch(pattern, t)
        if not m:
            continue
        percent = int(m.group(2))
        # a plug cannot dim, but the monitor is a switch that can
        device = _target(m.group(1), ("light",)) or _monitor_id(m.group(1))
        if device and (1 if device.startswith("light.") or device == "all lights" else 0) <= percent <= 100:
            return Command("home_control", {"device": device, "action": "on", "brightness": percent}, "control")
    return None


def _colour(t: str) -> Optional[Command]:
    m = re.fullmatch(rf"(?:set|change|turn|make|put) (.+?)(?: colou?r)?(?: to)? ({_COLOURS})", t)
    if not m:
        return None
    device = _target(m.group(1), ("light",))
    colour = {"warm": "warm white", "cool": "cool white"}.get(m.group(2), m.group(2))
    return Command("home_control", {"device": device, "action": "on", "colour": colour}, "control") if device else None


def _music(t: str) -> Optional[Command]:
    on = r"(?: on (?:the )?(echo|alexa|spotify))?"
    for pattern, action in (
        (rf"(?:pause|stop) (?:(?:the|my) )?(?:music|song|track|playback|(spotify|echo|alexa)){on}", "pause"),
        (rf"(?:(?:next|skip)(?: the| this)? (?:song|track)|play (?:the )?next (?:song|track)){on}", "next"),
        (rf"(?:(?:play )?(?:the )?previous (?:song|track)){on}", "previous"),
        (r"(?:gaana|gaane|gana|music|song) (?:band karo|band kar do|roko|rok do|pause karo|pause kar do)", "pause"),
        (r"(?:agla|next) (?:gaana|gana)(?: (?:chalao|lagao))?", "next"),
    ):
        m = re.fullmatch(pattern, t)
        if m:
            echo = any(g in ("echo", "alexa") for g in m.groups() if g)
            return Command("music", {"action": action, "speaker": "echo" if echo else "spotify"}, "music")
    m = re.fullmatch(rf"(?:(?:set|change|turn) )?(?:(?:the|my) )?(?:(?:echo|alexa|music) )?volume(?: to)? "
                     rf"(\d{{1,3}}) ?(?:%|percent)?(?: on (?:the )?(?:echo|alexa))?", t)
    if m and int(m.group(1)) <= 100:
        return Command("music", {"action": "volume", "volume": int(m.group(1)), "speaker": "echo"}, "volume")
    return None


# --- Questions ---------------------------------------------------------------

_ASK = r"(?:(?:what is|what's|whats|tell me|show me|show|give me|check) )?"


def _doors() -> List[dict]:
    skip = home.hidden()        # a second name for the same sensor, which home_state leaves out too
    return [s for eid, s in sorted(state_bus.get_all_states().items())
            if eid.startswith("binary_sensor.") and eid not in skip and "door" in _key(f"{eid.split('.', 1)[1]} {s.get('name')}".replace("_", " "))]


def _climate(t: str) -> Optional[Command]:
    m = re.fullmatch(rf"{_ASK}(?:the )?(?:current )?(?:(.+?) )?(temperature|temp|humidity)"
                     rf"(?: (?:in|inside|of) (?:the )?(.+?))?(?: (?:right )?now)?", t)
    if m:
        first, kind, last = m.groups()
        if first and last:
            return None
        place = first or last
    else:
        m = re.fullmatch(r"how (hot|warm|cold|humid) is it (?:inside|indoors|in (?:the )?(.+?))(?: (?:right )?now)?", t)
        if not m:
            return None
        kind, place = ("humidity" if m.group(1) == "humid" else "temperature"), m.group(2)
    kind = "temperature" if kind.startswith("temp") else "humidity"
    sensors = home.climate_sensors(kind)
    words = _key(re.sub(r"^our ", "", place or ""))         # "my" and "the" are dropped by _key
    generic = not words or words in (("room",), ("house",), ("home",), ("indoor",), ("indoors",), ("inside",))
    if not generic:
        wanted = set(words)
        sensors = [s for s in sensors if wanted and wanted <= set(_key(f"{s['entity_id']} {s.get('name')}".replace("_", " ")))]
        if not sensors:
            return None
    ids: List[Optional[str]] = [s["entity_id"] for s in sensors]
    if generic and all("purifier" in eid for eid in ids):
        ids.insert(0, None)             # the room itself has no sensor answering
    return Command("home_state", {}, kind, ids)


_HOME_CHECK = re.compile(
    r"(?:(?:run|do|show)(?: me)? )?(?:(?:a|the) )?home ?check(?: status)?|"
    r"(?:is )?(?:there )?(?:anything|something) wrong (?:at|in) (?:the )?(?:home|house)|"
    r"is (?:everything|all) (?:ok|okay|fine|all right|alright|good) (?:at|in) (?:the )?(?:home|house)|"
    r"is (?:the |my )?(?:home ?)?server (?:doing )?(?:ok|okay|fine|all right|alright|good)|"
    r"how(?: is|'s) (?:the |my )?(?:home ?)?server(?: doing)?")


def _status(t: str) -> Optional[Command]:
    if _HOME_CHECK.fullmatch(t):
        return Command("home_check", {}, "home_check")

    door = (re.fullmatch(r"(?:is|are) (?:the )?(?:(.+?) )?doors? (?:open|closed|shut)(?: or (?:open|closed|shut))?", t)
            or re.fullmatch(rf"{_ASK}(?:the )?(?:(.+?) )?doors? status", t))
    if door:
        doors = _doors()
        if door.group(1):
            wanted = _key(door.group(1))
            doors = [s for s in doors if wanted in
                     (tuple(w for w in _key(str(s.get("name"))) if w != "door"),
                      tuple(w for w in _key(s["entity_id"].split(".", 1)[1].replace("_", " ")) if w != "door"))]
        return Command("home_state", {}, "door", [s["entity_id"] for s in doors]) if doors else None

    climate = _climate(t)
    if climate:
        return climate

    if re.fullmatch(rf"{_ASK}(?:the )?(?:3d )?(?:printer|print) (?:status|progress)|status of (?:the )?(?:3d )?(?:printer|print)|"
                    r"how(?:'s| is) (?:the |my )?(?:3d )?(?:print|printer|printing)(?: going| doing)?|"
                    r"is (?:the |my )?(?:3d )?(?:print|printer) (?:done|finished|running|printing|on)(?: yet)?|"
                    r"how (?:much )?(?:time|long)(?: is)? (?:left|remaining) (?:on|for) (?:the |my )?print(?:er)?", t):
        return Command("printer", {"action": "status"}, "printer")

    if re.fullmatch(r"(?:what is|what's|whats) (?:currently )?playing(?: on spotify)?(?: (?:right )?now)?|"
                    r"(?:what|which) song is (?:this|playing)(?: (?:right )?now)?|(?:what is|what's|whats) this song", t):
        return Command("music", {"action": "what"}, "playing")

    if re.fullmatch(r"(?:(?:are|which) (?:(?:the|my|any|all(?: the)?|of the) )?(?:lights|lamps)(?: are)?(?: on| off)?|"
                    rf"{_ASK}(?:the )?(?:lights|lamps) status)", t):
        lights = [s["entity_id"] for s in home.group("all lights")]
        return Command("home_state", {}, "devices", lights) if lights else None

    m = re.fullmatch(r"is (.+?) (?:turned |switched )?(?:on|off)(?: or (?:on|off))?", t)
    if m:
        spoken = m.group(1)
        if re.fullmatch(_PRINTER_LIGHT, _bare(spoken)):
            spoken = "switch.printer_chamber_light"
        thing = _device(spoken)
        if thing:
            return Command("home_state", {}, "devices", [thing["entity_id"]])
    return None


_MODE = re.compile(r"(?:(?:run|start|trigger|activate|set|enable|switch to|turn on|put on|go to|go into) )?(?:(?:the|my) )?(.+?)( mode)?(?: on)?")


def _mode(t: str) -> Optional[Command]:
    """"study mode", "start movie mode", "movie night". A bare "goodnight" or "relax" is talk, not an order."""
    m = _MODE.fullmatch(t)
    mode = modes.find(m.group(1)) if m else None
    if not mode or not (m.group(2) or m.group(1) == "movie night"):
        return None
    return Command("routine", {"action": "run", "name": mode}, "mode")


_ROUTINE = re.compile(r"(?:run|start|trigger|activate) (?:(?:the|my) )?(.+)")


def match(text: str, timers_too: bool = True) -> Optional[Command]:
    """The command this whole message is, or None. Reads the device list; changes nothing."""
    t, asking = normalise(text)
    timer = timers.parse(t) if t and timers_too else None
    asking = asking and not re.search(r"\b(?:ok|okay|alright)$", t)        # "poke me in an hour, ok?" is no question
    if timer and (not asking or timer["action"] == "list"):
        if timer["action"] == "remind" and timer["what"]:       # in the person's own capitals
            as_said = re.search(re.escape(timer["what"]), " ".join(text.replace("’", "'").split()), re.I)
            timer["what"] = as_said.group(0) if as_said else timer["what"]
        return Command("timer", timer, "timer")
    if not t or "," in t:
        return None
    status = _status(t)
    if status:
        return status
    if asking:          # "turn off the lamp?" may be a question about doing it
        return None
    for parse in (_mode, _music, _monitor, _brightness, _colour, _on_off):
        command = parse(t)
        if command:
            return command
    m = _ROUTINE.fullmatch(t)
    if m:               # whether there is such a routine is checked against the database when it runs
        return Command("routine", {"action": "run"}, "routine", m.group(1))
    return None


# --- Running -----------------------------------------------------------------

async def _find_routine(said: str) -> Optional[dict]:
    """The one routine or saved scene called exactly this."""
    from core.db import get_all_scenes, get_all_skills
    try:
        skills = [s for s in await get_all_skills() if s.get("active", True)]
        scenes = [{"id": s["id"], "name": s["name"], "mode": "static"} for s in await get_all_scenes()]
    except Exception as e:
        logger.warning("routines could not be read: %s", type(e).__name__)
        return None

    def plain(x: Any) -> str:
        return " ".join(re.findall(r"[a-z0-9]+", str(x).lower()))

    for name in (said, re.sub(r" (?:routine|scene)$", "", said)):
        found = [s for s in skills + scenes if plain(name) in (plain(s.get("name")), plain(s["id"]))]
        if found:       # a routine and a scene with one name: not clear which is meant
            return found[0] if len(found) == 1 else None
    return None


def _needs_confirmation(skill: dict) -> bool:
    guarded = set(guarded_names())
    return any(str(a.get("tool", "")).startswith("stop") or a.get("tool") in guarded
               for a in skill.get("actions") or [] if isinstance(a, dict))


async def run(text: str, paused: Optional[str] = None,
              no_model: bool = False) -> Optional[Tuple[str, List[str]]]:
    """Answer a simple command: (reply, tools used), or None to let a model have the message.
    paused: what to say the Mac is busy with, when Splash is paused. no_model: there is no local model at all."""
    command = match(text)
    if command is None or command.tool in guarded_names():
        return None
    args = command.args
    if command.say == "home_check":      # not a toolbox tool: the backup model never gets it
        return home_check.reply(await home_check.report()), ["home_check"]
    if command.say == "routine":
        skill = await _find_routine(command.subject)
        if skill is None:
            return None
        if skill.get("mode", "static") != "static":
            if no_model:
                return f"'{skill['name']}' needs a local model, and there is none at the moment. Nothing was run.", []
            if not paused:
                return None
            return (f"'{skill['name']}' needs the local model, so it has to wait: the Mac is busy with {paused}. "
                    "Nothing was run."), []
        if _needs_confirmation(skill):
            return None
        args = {"action": "run", "name": skill["id"]}
    result = await toolbox.call(command.tool, args, channel="chat")
    try:
        reply = _say(command, result)
    except Exception as e:      # it has run: never hand the message on to be run a second time
        logger.warning("could not word the result of %s: %s", command.tool, type(e).__name__)
        reply = "That was sent, but I could not read the result."
    return reply, [command.tool]


# --- Replies -----------------------------------------------------------------

def _readings(result: str) -> Dict[str, Tuple[str, str]]:
    out = {}
    for line in result.splitlines():
        m = re.fullmatch(r"(\S+) = (\S+)(?: (.*))?", line.split(" (")[0].strip())
        if m:
            out[m.group(1)] = (m.group(2), m.group(3) or "")
    return out


def _controlled(result: str) -> str:
    out = []
    for line in result.splitlines():
        if line.startswith("Confirmed: "):
            eid, rest = line[len("Confirmed: "):].split(" is ", 1)
            out.append(f"{_label(eid)} is {rest}.")
        elif line.startswith("Sent, not confirmed by the device: "):
            eid, rest = line.split(": ", 1)[1].split(" is ", 1)
            out.append(f"Sent to {_label(eid)} ({rest}), but the device has not confirmed it.")
        elif line.startswith("FAILED: Protected"):
            out.append("Refused: " + line[len("FAILED: "):] + " Nothing was switched off.")
        elif line.startswith("FAILED: "):
            out.append("That did not work: " + line[len("FAILED: "):])
        else:
            out.append(line)
    return "\n".join(out)


def _json(result: str) -> Optional[dict]:
    try:
        data = json.loads(result)
        return data if isinstance(data, dict) else None
    except ValueError:
        return None


def _say(command: Command, result: str) -> str:
    say = command.say
    if say == "control":
        return _controlled(result)
    if result.startswith(("FAILED", "NOT DONE", "REFUSED", "NOTHING")):
        return "That did not work: " + result.split(": ", 1)[-1]

    if say in ("temperature", "humidity", "door", "devices"):
        values = _readings(result)
        lines = []
        for eid in command.subject:
            if eid is None:
                lines.append(f"Room {say}: no reading")
                continue
            state, unit = values.get(eid, ("", ""))
            if say in ("temperature", "humidity"):
                label = home.climate_label(state_bus.get_state(eid) or {"entity_id": eid}, say)
            else:
                label = _label(eid)
            if state.lower() in home.NO_READING:
                value = "no reading"
            elif say == "door":
                value = {"on": "open", "off": "closed"}.get(state, state)
            else:
                value = f"{state} {unit}".strip()
            lines.append(f"{label}: {value}")
        return "\n".join(dict.fromkeys(lines)) or f"{say.capitalize()}: no reading"

    data = _json(result)
    if say == "printer":
        if data is None:
            return "The printer gave no reading."
        if not data.get("online"):
            return "The printer is offline, so there is no reading."
        state = str(data.get("state", "unknown"))
        if state.upper() in ("IDLE", "FINISH"):
            return "The printer is idle." if state.upper() == "IDLE" else "The print has finished."
        return (f"Printer: {state.lower()}, {data.get('progress_percent')}% of {data.get('job_name')}, "
                f"{data.get('remaining_minutes')} minutes left.")
    if say == "playing":
        if data is None:
            return "Spotify gave no answer."
        if data.get("status") == "playing":
            return f"Playing on Spotify: {data.get('title')} by {data.get('artist')}."
        return "Spotify is not playing anything right now."

    if data is not None and data.get("success") is False:
        return "That did not work."
    if say == "printer_light":
        return f"Sent: printer light {command.args['action'].split('_')[1]}."
    if say == "volume":
        return f"Echo volume set to {command.args['volume']}%."
    if say == "music":
        name = "Echo" if command.args["speaker"] == "echo" else "Spotify"
        return {"pause": f"Paused {name}.", "next": f"Skipped to the next track on {name}.",
                "previous": f"Went back a track on {name}."}[command.args["action"]]
    if say == "routine":
        failed = re.search(r"\berror:|: unknown tool|Failed to execute|FAILED|'success': False", result)
        return ("Some of it did not work. " if failed else "") + result
    return result
