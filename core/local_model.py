"""The local model (Gemma 4 E4B, llama-server on this Mac): what it answers, and what it may claim.

BUSY_BACKUP=everyday splits a person's messages. Clear questions about the home, films, music or general
facts go to Gemini. Everything else, and anything that could be personal, stays on this Mac. A conversation
that is under way here stays here, apart from short device questions. If Gemini cannot answer, the local model does.
"""
from __future__ import annotations

import os
import re
import time
from typing import Dict, Iterable, Optional, Tuple

STICKY_S = 600.0
_last: Dict[str, Tuple[str, float]] = {}       # session -> (who answered last, when)
_now = time.monotonic                          # overridable in tests


def label() -> str:
    """What to call the local model in status screens."""
    return os.getenv("LOCAL_MODEL_LABEL", "").strip() or os.getenv("MODEL_NAME", "").strip() or "local model"


def can_see() -> bool:
    """Whether the local model was started with its picture part (it takes about 1 GB more memory)."""
    return os.getenv("LOCAL_MODEL_VISION", "off").strip().lower() in ("on", "1", "true", "yes")


# --- Who answers -------------------------------------------------------------

_HOME = re.compile(
    r"\b(lights?|lamps?|bulbs?|plugs?|purifier|fan|doors?|temperature|humidity|air quality|pm ?2\.?5|power|electricity|"
    r"monitor|print(?:er|ing)?|nozzle|filament|movies?|films?|series|episodes?|cinema|downloads?|songs?|music|"
    r"playlist|spotify|volume|weather)\b", re.I)
_DEVICE = re.compile(r"\b(lights?|lamps?|bulbs?|plugs?|purifier|fan|doors?|temperature|humidity|air quality|pm ?2\.?5|"
                     r"electricity|monitor|printer|nozzle)\b", re.I)
_FACT = re.compile(r"^\W*(?:who|what|when|where|which|why|how|is|are|was|were|does|did|define|explain|translate|convert)\b", re.I)
_SELF = re.compile(r"\b(i|i'?m|i'?ve|i'?ll|me|my|mine|myself|we|us|our|you|your|yours|yourself|u|ur|he|she|him|her|his|"
                   r"they|them|their|tu|tum|tera|teri|mera|meri|mujhe|main|hum|yaar)\b", re.I)
_PERSONAL = re.compile(
    r"\b(love|miss(?:ed|ing)?|babe|baby|darling|sweetheart|honey|jaan|kiss\w*|hugs?|cuddl\w*|girlfriend|boyfriend|wife|"
    r"husband|partner|sex\w*|nudes?|naked|naughty|horny|dirty|flirt\w*|date|dating|feel(?:ing|s)?|sad|lonely|tired|"
    r"anxious|angry|upset|depress\w*|cry\w*|secret\w*|private\w*|personal\w*|confess\w*|remember|forget|password|salary|"
    r"bank|doctor|medicine|drugs?|therapy|manager|boss|family|sister|brother|mother|father|mom|mum|dad|roast|swear\w*|"
    r"joke|story|role ?play|pretend|imagine|selfies?|fuck\w*|shit\w*)\b", re.I)


def split_on() -> bool:
    return os.getenv("BUSY_BACKUP", "").strip().lower() == "everyday"


def note(session_id: str, who: str) -> None:
    if len(_last) > 500:
        _last.clear()
    before, at = _last.get(str(session_id), ("", 0.0))
    if who == "gemini" and before == "local" and _now() - at < STICKY_S:
        who = "local"       # one lamp question does not move a private chat
    _last[str(session_id)] = (who, _now())


def is_everyday(text: str, session_id: str) -> bool:
    """True only for a message that is clearly fine to send to Gemini. In doubt it stays here."""
    text = text or ""
    who, at = _last.get(str(session_id), ("", 0.0))
    recent = bool(who) and _now() - at < STICKY_S
    if _PERSONAL.search(text):
        return False
    if _DEVICE.search(text) and len(text.split()) <= 14:    # the small model answers these without looking
        return True
    if recent and who == "local":
        return False
    if _HOME.search(text):
        return True
    if recent and who == "gemini" and len(text.split()) <= 6:       # "and tomorrow?", "make it warmer"
        return True
    return bool(_FACT.search(text)) and not _SELF.search(text)


# --- How it talks --------------------------------------------------------------

RULES = """

HOW TO TALK (these come before your style):
- One to three short sentences unless asked for more. At most one emoji. No lists or headings in small talk.
- Answer the last message. "Today" and "what did I say" mean this conversation.
- Be honest: if an idea is bad, say so kindly. Tease and disagree; do not flatter by reflex.
- Never say you changed, checked or played something unless you called the tool for it in this turn.
- If the user wants to be reminded, woken or told something later, call `timer` first. Without it nothing will happen, so never just promise. "Remind me what ..." is only a question.
- You cannot take, make or send pictures. If asked for one, say so plainly.
- "Goodnight" is a goodbye, not a request to run a routine.
- Obey the exact form asked for. If you are not sure of a number, a dose or a date, say so."""
SETTINGS = {"max_tokens": 700, "temperature": 0.7}


# --- "Remember that ..." -----------------------------------------------------

_REMEMBER = re.compile(r"^\W*(?:(?:hey|please|pls|ok|okay)\b[ ,]*)*(?:remember|note|yaad rakh(?:na|o)?) (?:that|this|ki)\b[ :,]*(.{4,300})$",
                       re.I | re.S)
_FILLER = {"i", "my", "me", "im", "am", "is", "are", "the", "a", "an", "that", "to", "of", "with", "and", "in", "on", "it"}


def to_remember(text: str) -> Optional[Tuple[str, str]]:
    """(key, fact) if the whole message asks to save something. The small model often says it saved without saving."""
    m = _REMEMBER.match(text or "")
    if not m or m.group(1).rstrip().endswith("?"):
        return None
    fact = " ".join(m.group(1).split()).rstrip(" .!")
    words = [w for w in re.findall(r"[^\W_]+", fact.lower().replace("'", "")) if w not in _FILLER][:5]
    return ("_".join(words), fact) if words else None


# --- Claims of things it did not do ------------------------------------------

ACTING = {"home_control", "music", "printer", "routine", "cinema_get", "execute_skill", "timer"}
_DID = re.compile(
    r"\b(?:i(?:['\u2019](?:ve|m|ll|d))?|let me|have)\s+(?:(?:just|already|now|also|gently|quickly|softly|have|am|will|gonna|"
    r"going|to|go|and|even|make|sure|went|ahead)\s+)*"
    r"(?:dim|turn|switch|set|adjust|nudg|crank|play|queu|put|light|lower|rais|chang|mak|start|check|bring|flip|flick|pull)\w*\b",
    re.I)
_THING = re.compile(
    r"\b(?:lights?|lighting|lamps?|bulbs?|glow|purifier|fan|thermostat|temperature|heater|heating|ac|music|playlist|songs?|"
    r"sensors?|speakers?|movie|cinema|printer|plug|routines?|alarm|reminder|\d{2} ?°c?)\b", re.I)
_SENTENCE = re.compile(r"[^.!?\u2026\n]+(?:[.!?\u2026]+|\n|$)[^\w\n]*|[.!?\u2026]+[^\w\n]*|\n+", re.S)
NOTHING_DONE = "Just so you know, I haven't changed anything at home."


def sentences(text: str) -> list:
    return _SENTENCE.findall(text or "")


def about_home(text: str) -> bool:
    return bool(_HOME.search(text or ""))


def claims_action(sentence: str) -> bool:
    return "?" not in sentence and bool(_DID.search(sentence) and _THING.search(sentence))


_WANTS_TIMER = re.compile(
    r"\b(?:remind me(?! (?:what|who|whom|whose|when|where|why|how|which|of)\b)|(?:nudge|ping|poke) me|give me a (?:nudge|reminder)|wake me|don['\u2019]?t let me forget|"
    r"(?:set|start|add) (?:me )?(?:an?|the) [\w ]{0,20}?(?:alarm|timer|reminder)|yaad dila)", re.I)
# Said in other words, it counts only with a time: "make sure I hear about the laundry in 3 hours"
_LATER = re.compile(r"\b(?:forget|make sure (?:i|that i)|(?:let|tell|alert|notify|message|text|call|warn) me|get me to|reminder|alarm|timer|yaad)\b", re.I)
_A_TIME = re.compile(r"\b(?:(?:in|after) (?:\d+|an?|half an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|a few|a couple of) ?"
                     r"(?:h|hrs?|hours?|m|mins?|minutes?)|at \d{1,2}(?:[:.]\d{2})?(?: ?[ap]m)?|\d{1,2} baje|"
                     r"(?:\d+|ek|do|teen) (?:minutes?|ghante|hours?) (?:mein|me|baad))\b", re.I)
NO_TIMER = "To be clear: no reminder or timer was set. Try it like \"remind me at 6 to call home\"."


def timer_missing(reply: str, asked: str, since: int) -> bool:
    """Somebody asked for a reminder and none was set. since: timers.changes when the message came in.
    A question back ("at what time?") is fine."""
    from core import timers
    asked = asked or ""
    wanted = _WANTS_TIMER.search(asked) or ("?" not in asked and _LATER.search(asked) and _A_TIME.search(asked))
    return bool(wanted) and timers.changes == since and not (reply or "").rstrip().endswith("?")


def honest(reply: str, tools_used: Iterable[str], asked: str = "", since: Optional[int] = None) -> str:
    """The reply without claims of something that no tool did."""
    text = _honest(reply, tools_used, asked)
    return f"{text}\n\n{NO_TIMER}" if since is not None and timer_missing(reply, asked, since) else text


def _honest(reply: str, tools_used: Iterable[str], asked: str = "") -> str:
    """The reply without sentences saying it changed something at home, when no tool did."""
    if ACTING & set(tools_used):
        return reply
    parts = sentences(reply)
    kept = [p for p in parts if not claims_action(p)]
    if len(kept) == len(parts):
        return reply
    text = "".join(kept).strip()
    if not re.search(r"\w", text):
        return NOTHING_DONE
    return f"{text}\n\n{NOTHING_DONE}" if _HOME.search(asked) else text
