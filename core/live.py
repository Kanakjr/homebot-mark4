"""Talking to HomeBot on a screen: one Gemini Live conversation per open talk screen.

The app sends microphone sound and gets back speech, captions and cards. The Gemini key, the persona, memory
and every tool stay here. What Google receives: the sound while the screen is open, the persona, the same
memory context the desk voice assistant uses, and the results of the tools it calls.

Settings: config/live.local.yaml (git-ignored), see config/live.example.yaml. Without GEMINI_API_KEY the talk
screen says that talking is not set up.

App to server: binary = 16 kHz mono 16-bit sound; {"type": "text", "text"}, {"type": "confirm", "id", "yes"}.
Server to app: binary = 24 kHz mono 16-bit speech; ready, heard, said, interrupted, turn, tool, card, confirm,
error and closed (see the app's Talk.swift).
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import os
import re
import time
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional
from zoneinfo import ZoneInfo

import yaml
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from google import genai
from google.genai import types

from core import roles, spend, timers, toolbox
from core.auth import api_key_matches
from core.state_bus import state_bus

logger = logging.getLogger("homebot.live")
router = APIRouter()

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config" / "live.local.yaml"
USAGE = ROOT / "data" / "live_usage.json"
DEFAULTS: Dict[str, Any] = {
    "name": "HomeBot", "persona": "You are HomeBot, a warm and quick home voice assistant.", "persona_files": [],
    "model": "gemini-4-live", "voice": "Aoede", "language": None, "languages": [], "google_search": False, "memory": True,
    "silence_ms": 600, "idle_seconds": 60, "max_seconds": 600, "daily_minutes": 60,
}
TRIM_AT, TRIM_TO = 32000, 20000
# "Let me check" keeps arriving for up to 2.3 s after the lookup it announced (measured 25 Dec 2026), so only more speech
# than that, in bytes at 48,000 a second, can be the answer. Its words settle the question once the turn is over.
ANSWER = 130000
CHECKING = re.compile(r"\b(check(ing)?|look(ing)? (up|at|into|that|this|those|it)|pull(ing)? (up|those|that)|let me (see|look|get|grab|find|fetch|take|have|pull)|"
                      r"(one|a) (moment|sec|second)|hold on|fetch(ing)?|grab(bing)?|dekh\w*|ruk\w*|ek (minute|second))\b|देख|चेक|रुक|एक (मिनट|सेकंड)", re.I)
ANSWERED = re.compile(r"\d|n['’]t\b|\b(cannot|not|no|yes|unable|sorry|nahi\w*)\b|नहीं", re.I)


def only_checking(said: str) -> bool:
    """Nothing but "let me check that for you" (or nothing at all): the answer is still to come."""
    said = said.strip()
    if not said:
        return True
    parts = [x for x in re.split(r"[.!?।]+", said) if x.strip()]
    return (len(said) < 110 and not ANSWERED.search(said) and bool(CHECKING.search(said))
            and all(CHECKING.search(x) or x.strip().endswith("for you") for x in parts))


# Every word here and in the tools is read again on every turn, and Live counts instructions about twice and tool
# descriptions about four times their plain size. So: only what is always needed. The rest is looked up (`earlier_talks`, `routine` list).
RULES = (
    "Speak briefly: no lists, markdown or emoji. Always answer the last thing they said, once. Before a slow tool say a few words; before a "
    "quick one nothing. Say something was done only when a tool result confirms it. What is on or off is in the home line below: answer from it. For anything "
    "else true right now call a tool; if none covers it, say you cannot check. If they refer to an earlier conversation, call earlier_talks. Use home_control only when they ask for a change. Never read ids aloud. Call end_conversation only right after "
    "they said goodbye; thanks, a pause or a finished task is not one."
)
SCREEN = (
    "The iPad has a camera they can turn on while you talk. While pictures arrive you see through it: talk about what is really in them, and if one is unclear ask them to hold it closer. Without pictures, say they can tap the camera button. "
    "They see an iPad screen beside you. When seeing helps (numbers, steps, options, a plan, a recipe, weather), call `show` as you start "
    "answering and say only the short version. Lamps, music, printer, films and history charts get their card by themselves: never repeat "
    "those with `show`. No card for small talk, and never made-up numbers on one."
)
SYMBOLS = (
    "sun.max", "moon.stars", "cloud", "cloud.rain", "cloud.bolt", "snowflake", "wind", "thermometer.medium", "humidity",
    "drop", "bolt", "lightbulb", "lamp.table", "house", "bed.double", "clock", "alarm", "timer", "calendar", "checkmark.circle",
    "exclamationmark.triangle", "info.circle", "star", "heart", "flame", "leaf", "fork.knife", "cup.and.saucer", "cart",
    "indianrupeesign.circle", "creditcard", "chart.bar", "figure.walk", "figure.run", "car", "airplane", "tram", "map",
    "mappin.and.ellipse", "music.note", "film", "tv", "gamecontroller", "book", "graduationcap", "lightbulb.max", "wrench.and.screwdriver",
    "cube.transparent", "wifi", "phone", "envelope", "person", "person.2", "gift", "camera", "globe", "trophy", "sportscourt", "pawprint",
)
SHOW = {
    "name": "show", "behavior": "NON_BLOCKING",
    "description": "Put a card on their screen. The same title replaces the old card.",
    "parameters_json_schema": {
        "type": "object", "required": ["title", "layout", "items"], "properties": {
            "title": {"type": "string"},
            "layout": {"type": "string", "enum": ["tiles", "list", "steps", "bars"],
                       "description": "tiles: 2-6 big values, bars: compare numbers"},
            "colour": {"type": "string", "enum": ["blue", "violet", "green", "orange", "pink", "teal"]},
            "note": {"type": "string", "description": "one line, such as the source"},
            "items": {"type": "array", "items": {"type": "object", "required": ["label"], "properties": {
                "label": {"type": "string"}, "value": {"type": "string"},
                "detail": {"type": "string"}, "number": {"type": "number", "description": "for bars"},
                "symbol": {"type": "string", "description": "SF Symbols name, e.g. " + ", ".join(SYMBOLS[:3])}}}}}},
}
HISTORY = {
    "name": "home_history", "behavior": "BLOCKING",
    "parameters_json_schema": {"type": "object", "required": ["what", "range"], "properties": {
        "what": {"type": "string", "enum": ["power", "dust", "temperature", "humidity"]},
        "range": {"type": "string", "enum": ["day", "week", "month"]}}},
}
ROOM_CAMERA = {
    "name": "room_camera", "behavior": "BLOCKING",
    "description": "Look through the room camera and show it on the screen. Use it for what is on the "
                   "printer, what a print looks like or how the room looks. Look again for each new question about it. Not for whether a job is running.",
}
EARLIER = {"name": "earlier_talks", "description": "What was said in recent voice and Telegram conversations. Only when they refer to one."}
END = {"name": "end_conversation", "description": "Close the talk screen. Only when their last words were a goodbye."}
# The model once wished good night and hung up on a question about films, so their own words decide.
GOODBYE = re.compile(
    r"\b(good ?bye|bye|good ?night|see (you|ya)|talk (to you )?(later|soon)|later then|that('|’)?s (all|it)|that (is|will be) all|we('|’)?re done|i('|’)?m done|"
    r"(end|close|stop|finish) (the |this |our )?(talk|call|chat|conversation|screen)|go to sleep|you can (go|close|sleep)|nothing else|alvida|shubh ratri|phir milte|"
    r"baad mein (baat|milte)|bas itna hi|chalo theek)\b|अलविदा|शुभ रात्रि|गुड ?नाइट|बाय|फिर मिलते|बस इतना", re.I)


def _plugs() -> str:
    names = [roles.title(eid).lower() for eid in roles.energy_plugs()]
    return f"the {roles.listed(names)} plug{'s' if len(names) > 1 else ''}"


def _history_tool() -> Dict[str, Any]:
    power = f"electricity of {_plugs()} only, or " if roles.energy_plugs() else ""
    return {**HISTORY, "description": f"Recorded history with a chart: {power}the air purifier's dust, temperature and humidity."}


def is_goodbye(text: str) -> bool:
    return bool(GOODBYE.search(text)) and len(text.split()) <= 16


def settings() -> Dict[str, Any]:
    try:
        own = yaml.safe_load(CONFIG.read_text()) or {}
    except FileNotFoundError:
        own = {}
    except (OSError, yaml.YAMLError) as e:
        logger.error("live.local.yaml cannot be read, using the defaults: %s", type(e).__name__)
        own = {}
    return {**DEFAULTS, **own}


def make_client() -> genai.Client:
    return genai.Client(api_key=os.environ["GEMINI_API_KEY"], http_options={"api_version": "v1beta"})  # Live needs v1beta


# --- What Gemini is told ------------------------------------------------------

async def background() -> str:
    """What is saved about the person. Old conversations stay out: she used to recite them as if they were happening."""
    from core.routes_assistant import visible_facts
    return "What you know about them:\n" + "\n".join(f"- {f['key']}: {f['value']}" for f in await visible_facts())


async def room_picture() -> bytes:
    """One sharp picture from the room camera, small enough to send. Nothing is written to disk."""
    import httpx
    from PIL import Image
    async with httpx.AsyncClient(timeout=8) as client:
        r = await client.get(os.getenv("GO2RTC_API", "http://127.0.0.1:1984") + "/api/frame.jpeg", params={"src": "bedroom_camera_hd"})
    r.raise_for_status()

    def shrink() -> bytes:
        picture, out = Image.open(io.BytesIO(r.content)).convert("RGB"), io.BytesIO()
        picture.thumbnail((1536, 1536))
        picture.save(out, "JPEG", quality=80)
        return out.getvalue()
    return await asyncio.to_thread(shrink)


async def describe(picture: bytes) -> str:
    """The picture in words. Gemini Live only takes a picture in with the next thing they say, so on its own the first
    answer was invented (three times out of three, 25 Dec 2026)."""
    from core import spend
    model, client = "gemini-3.5-flash-lite", make_client()
    r = await asyncio.wait_for(client.aio.models.generate_content(model=model, contents=[
        types.Part.from_bytes(data=picture, mime_type="image/jpeg"),
        "This is a camera in a room at home. Describe what it shows. If there is a 3D printer: whatever stands on its bed, how cleanly it is printed, and the printer "
        "itself. At most 90 words, and only what is visible: say when the bed is empty, and do not guess what things are made of."]), 12)
    if r.usage_metadata:
        await spend.save("ipad_talk", model, spend.tokens_of(r.usage_metadata))
    return (r.text or "").strip()


async def earlier_talks() -> str:
    from core.routes_assistant import VOICE_SESSION, recent_turns
    told = [f"{title}:\n" + "\n".join(f"[{_when(t.get('at'))}] {t['role']}: {t['content']}" for t in turns)
            for title, turns in (("Voice", await recent_turns(VOICE_SESSION)), ("Telegram", await recent_turns("telegram-"))) if turns]
    return "\n\n".join(told) or "Nothing recent is saved."


async def build_config(cfg: Dict[str, Any]) -> types.LiveConnectConfig:
    files = [Path(p) if Path(p).is_absolute() else ROOT / p for p in cfg["persona_files"]]
    persona = "\n\n".join(p.read_text().strip() for p in files if p.is_file()) or cfg["persona"]
    known = ""
    if cfg["memory"]:
        try:
            known = await asyncio.wait_for(background(), 2)
        except Exception as e:
            logger.warning("talking without memory this time: %s", type(e).__name__)
    now = "It is " + datetime.now(_tz()).strftime("%A %d %B %Y, %H:%M %Z") + "."
    declared = [{"name": t["name"], "description": t["description"], "parameters_json_schema": t["schema"],
                 "behavior": "NON_BLOCKING" if t["slow"] else "BLOCKING"} for t in toolbox.describe("voice")]
    tools: List[Dict[str, Any]] = [{"function_declarations": [*declared, SHOW, _history_tool(), ROOM_CAMERA, *([EARLIER] if cfg["memory"] else []), END]}]
    if cfg["google_search"]:
        tools.append({"google_search": {}})
    speech: Dict[str, Any] = {"voice_config": {"prebuilt_voice_config": {"voice_name": cfg["voice"]}}}
    if cfg["language"]:
        speech["language_code"] = cfg["language"]
    return types.LiveConnectConfig(
        response_modalities=["AUDIO"], tools=tools, speech_config=speech,
        system_instruction="\n\n".join(x for x in (persona, RULES, SCREEN, now, known, _glance()) if x),
        realtime_input_config={"automatic_activity_detection": {"silence_duration_ms": cfg["silence_ms"]}},
        input_audio_transcription={"language_codes": cfg["languages"]} if cfg["languages"] else {}, output_audio_transcription={},
        # The instructions, tools and memory were about 10,000 tokens by themselves. Trimming to less than that cut away the question
        # being asked, and she then answered from old chats (25 Dec 2026). Keep the target well above them.
        context_window_compression={"trigger_tokens": TRIM_AT, "sliding_window": {"target_tokens": TRIM_TO}},
    )


def _glance() -> str:
    from core.toolbox.home import glance
    try:
        now = glance()
    except Exception as e:
        logger.warning("no home status this time: %s", type(e).__name__)
        return ""
    return f"Home line, true as this talk began. Answer from it without a tool, unless something was changed since or they ask to check again: {now}" if now else ""


def _when(at: Optional[str]) -> str:
    return datetime.fromisoformat(at).astimezone(_tz()).strftime("%a %d %b %H:%M") if at else "earlier"


def _tz() -> ZoneInfo:
    from core.routes_history import _tz as tz
    return tz()


# --- Cards that come from what a tool did, not from the model ------------------

def _titles(result: str) -> List[Dict[str, Any]]:
    try:
        found = json.loads(result.split("\n", 1)[0])
    except ValueError:
        return []
    rows = found.get("titles") if isinstance(found, dict) else None
    keep = ("imdb_id", "title", "year", "rating", "type", "season", "episode", "minutes_left", "on_server")
    return [{k: r[k] for k in keep if r.get(k) is not None} for r in rows[:6] if isinstance(r, dict) and r.get("title")] if isinstance(rows, list) else []


def card_for(name: str, args: Dict[str, Any], result: str) -> Optional[Dict[str, Any]]:
    if result.startswith(("FAILED", "REFUSED", "NOT DONE", "NOTHING CHANGED")):
        return None
    if name == "home_control":
        touched = [e for e in state_bus.get_all_states() if any(line.replace("Confirmed: ", "").replace("Sent, not confirmed by the device: ", "")
                                                               .startswith(e + " ") for line in result.splitlines())]
        return {"kind": "devices", "entities": touched} if touched else None
    if name == "music":
        return {"kind": "music"} if args.get("action") != "devices" else None
    if name == "printer":
        return {"kind": "printer"}
    if name in ("cinema_find", "cinema_mine"):
        titles = _titles(result)
        return {"kind": "titles", "title": "Films and series" if name == "cinema_find" else "From your Cinema", "titles": titles} if titles else None
    return None


async def history(what: str, range: str) -> tuple[str, Optional[Dict[str, Any]]]:
    """A chart from the recorded readings, and the same in words for the model."""
    from core import routes_history as h
    if what not in ("power", "dust", "temperature", "humidity") or range not in ("day", "week", "month"):
        return "FAILED: choose power, dust, temperature or humidity, for a day, week or month.", None
    tz, card = _tz(), {"kind": "chart", "what": what, "range": range}
    label = lambda at: datetime.fromtimestamp(at, tz).strftime("%H:%M" if range == "day" else "%a %d")
    if what == "power" and not roles.energy_plugs():
        return "FAILED: no plug here records electricity.", None
    if what == "power":
        r = await h.energy(range)
        points = [{"at": b["start"], "value": b["units"]} for b in r["buckets"]]
        text = {"units_kwh": r["units"], "same_period_before_kwh": r["previous_units"], "by_plug_kwh": r["plugs"],
                **({} if r["cost"] is None else {"cost_estimate": f"{r['cost']} {r['currency']}"}),
                "bars": {label(p["at"]): p["value"] for p in points}, "covers": f"only {_plugs()}"}
        return json.dumps(text), {**card, "points": points, "unit": "kWh", "headline": r["units"], "before": r["previous_units"]}
    r = await h.air(what, range)
    unit = {"dust": "µg/m³", "temperature": "°C", "humidity": "%"}[what]
    if r["average"] is None:
        return "There are no readings for that time.", None
    text = {"unit": unit, "average": r["average"], "highest": r["highest"] and {"value": r["highest"]["value"], "at": label(r["highest"]["at"])},
            "lowest": r["lowest"] and {"value": r["lowest"]["value"], "at": label(r["lowest"]["at"])}, "usual_peak_hour": r["peak_hour"],
            "covers": "the air purifier's own sensor"}
    return json.dumps(text), {**card, "points": r["points"], "unit": unit, "headline": r["average"], "before": None}


# --- One conversation ----------------------------------------------------------

class Talk:
    def __init__(self, ws: WebSocket, cfg: Dict[str, Any]):
        self.ws, self.cfg = ws, cfg
        self.running: Dict[str, asyncio.Task] = {}
        self.asked: Dict[str, Dict[str, Any]] = {}      # confirm-first calls: id, whether a yes was tapped, words heard when asked
        self.heard = 0
        self.spoken = 0         # bytes of speech since their words
        self.owed = 1           # an answer: until `spoken` gets here
        self.looked_up = 0.0    # when a lookup last came back or its turn ended, until it is checked that an answer followed
        self.turns: List[Dict[str, str]] = []
        self.used = dict.fromkeys(spend.KINDS, 0)
        self.started = self.activity = time.monotonic()
        self.speaking_until = 0.0
        self.closing = False
        self.last_look = 0.0

    async def send(self, kind: str, **data: Any) -> None:
        await self.ws.send_json({"type": kind, **data})

    async def run(self, session: Any) -> str:
        """Until someone leaves; returns why."""
        jobs = {asyncio.create_task(self._from_app(session)), asyncio.create_task(self._from_gemini(session)), asyncio.create_task(self._watch(session))}
        try:
            done, _ = await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
            return next(iter(done)).result()
        finally:
            rest = [*jobs, *self.running.values()]
            for job in rest:
                job.cancel()
            await asyncio.gather(*rest, return_exceptions=True)

    async def _from_app(self, session: Any) -> str:
        while True:
            m = await self.ws.receive()
            if m["type"] == "websocket.disconnect":
                return "left"
            if m.get("bytes"):
                # Silence too: Google does not count it (measured 25 Dec 2026), and it tells when a sentence has ended.
                await session.send_realtime_input(audio=types.Blob(data=m["bytes"], mime_type="audio/pcm;rate=16000"))
                continue
            try:
                d = json.loads(m.get("text") or "{}")
            except ValueError:
                continue
            if d.get("type") == "text" and str(d.get("text", "")).strip():
                await self._told(session, str(d["text"]).strip()[:2000])
            elif d.get("type") == "look":
                await self._look(session, d.get("jpeg"))
            elif d.get("type") == "confirm":
                for ask in self.asked.values():
                    if ask["id"] == d.get("id"):
                        ask["yes"] = d.get("yes") is True
                        await self._told(session, "Yes, do it." if ask["yes"] else "No, leave it.")

    async def _look(self, session: Any, jpeg: Any) -> None:
        """One picture from the camera. Gemini takes at most one a second; nothing is stored."""
        now = time.monotonic()
        if not isinstance(jpeg, str) or len(jpeg) > 600_000 or now - self.last_look < 0.8:
            return
        try:
            picture = base64.b64decode(jpeg, validate=True)
        except ValueError:
            return
        if picture[:3] != b"\xff\xd8\xff":
            return
        self.last_look = now
        await session.send_realtime_input(video=types.Blob(data=picture, mime_type="image/jpeg"))

    async def _told(self, session: Any, text: str) -> None:
        """Typed or tapped instead of spoken."""
        self.activity = time.monotonic()
        self._keep("user", text, new=True)
        await self.send("heard", text=text, whole=True)
        await session.send_realtime_input(text=text)

    def _answer(self) -> str:
        """What was said since their last words."""
        return self.turns[-1]["content"] if self.turns and self.turns[-1]["role"] == "assistant" else ""

    def _keep(self, role: str, text: str, new: bool = False) -> None:
        if role == "user":
            self.spoken, self.owed, self.looked_up = 0, 1, 0.0
            self.heard += len(text)
        if self.turns and self.turns[-1]["role"] == role and not new:
            self.turns[-1]["content"] += text
        else:
            self.turns.append({"role": role, "content": text})

    async def _from_gemini(self, session: Any) -> str:
        while True:
            got = False
            async for m in session.receive():
                got = True
                if m.usage_metadata:
                    self._count(m.usage_metadata)
                if m.go_away:
                    return "limit"
                c = m.server_content
                if c:
                    if c.interrupted:
                        self.speaking_until = 0
                        await self.send("interrupted")
                    if c.input_transcription and c.input_transcription.text:
                        self.activity = time.monotonic()
                        self._keep("user", c.input_transcription.text)
                        await self.send("heard", text=c.input_transcription.text)
                    if c.output_transcription and c.output_transcription.text:
                        self._keep("assistant", c.output_transcription.text)
                        await self.send("said", text=c.output_transcription.text)
                    for part in (c.model_turn.parts if c.model_turn else None) or []:
                        if part.inline_data and part.inline_data.data:
                            self.spoken += len(part.inline_data.data)
                            sound = part.inline_data.data       # arrives faster than it is spoken
                            self.speaking_until = max(self.speaking_until, time.monotonic()) + len(sound) / 48000
                            await self.ws.send_bytes(sound)
                    if c.turn_complete:
                        self.looked_up = self.looked_up and time.monotonic()
                        self.activity = max(time.monotonic(), self.speaking_until)
                        for ask in self.asked.values():
                            if ask["heard"] is None:
                                ask["heard"] = self.heard
                        await self.send("turn")
                for call in (m.tool_call.function_calls if m.tool_call else None) or []:
                    self.running[call.id] = task = asyncio.create_task(self._tool(session, call))
                    task.add_done_callback(lambda t, i=call.id: self._finished(i, t))
                for i in (m.tool_call_cancellation.ids if m.tool_call_cancellation else None) or []:
                    if i in self.running:
                        self.running[i].cancel()
            if not got:
                return "ended"

    def _finished(self, call_id: str, task: asyncio.Task) -> None:
        self.running.pop(call_id, None)
        self.activity = time.monotonic()
        if not task.cancelled() and task.exception():
            logger.warning("a tool answer could not be delivered: %s", type(task.exception()).__name__)

    async def _tool(self, session: Any, call: Any) -> None:
        name, args = call.name, dict(call.args or {})
        extra: Dict[str, Any] = {}
        logger.info("tool %s", name)        # the name only: what was said stays out of the log
        if name == "end_conversation":
            for _ in range(5):      # their words can arrive just after the call
                last = next((t["content"] for t in reversed(self.turns) if t["role"] == "user"), "")
                if is_goodbye(last):
                    break
                await asyncio.sleep(0.2)
            self.closing = is_goodbye(last)
            result = "ok" if self.closing else "NOT CLOSED: they did not say goodbye. Say nothing about sleep or leaving; answer what they last said."
        elif name == "show":
            self.looked_up = self.looked_up and time.monotonic()
            result, extra = await self._show(args), {"scheduling": "SILENT"}
            if self.spoken < self.owed or only_checking(self._answer()):     # shown before the answer was said: it must still answer
                result, extra = result + " If you have not said the answer yet, say the short version aloud now.", {"scheduling": "WHEN_IDLE"}
        else:
            await self.send("tool", id=call.id, name=name, args=args, state="running")
            card, state = None, "failed"
            try:
                if name == "earlier_talks":
                    result = await earlier_talks()
                elif name == "room_camera":
                    picture = await room_picture()
                    await self.send("card", id="camera", card={"kind": "camera"})       # they can watch while she looks
                    words = await describe(picture)
                    await session.send_realtime_input(video=types.Blob(data=picture, mime_type="image/jpeg"))   # for the questions that follow
                    result = "The room camera shows this right now: " + words if words else "FAILED: the picture could not be read."
                elif name == "home_history":
                    result, card = await history(str(args.get("what")), str(args.get("range")))
                else:
                    result = await self._ask_first(name, args) or await toolbox.call(name, args, "voice", self._needs_yes(name, args))
                    card = card_for(name, args, result)
                if result.startswith("NOT DONE"):
                    state = "asking"
                elif not result.startswith(("FAILED", "REFUSED", "NOTHING CHANGED")):
                    state = "done"
            except Exception as e:
                logger.warning("tool %s failed: %s", name, type(e).__name__)
                result = f"FAILED: {type(e).__name__}"
            finally:        # cancelled by the model too: nothing may keep spinning on the screen
                await self.send("tool", id=call.id, name=name, state=state)
            if card:
                await self.send("card", id=card["kind"] if card["kind"] in ("devices", "music", "printer") else call.id, card=card)
            spec = toolbox.specs().get(name)
            extra = {"scheduling": "WHEN_IDLE"} if spec and spec.slow else {}
            self.owed, self.looked_up = self.spoken + ANSWER, 0.0 if name in ("home_control", "music", "printer") else time.monotonic()
        await session.send_tool_response(function_responses=[types.FunctionResponse(id=call.id, name=name, response={"result": result}, **extra)])

    async def _show(self, args: Dict[str, Any]) -> str:
        items = [i for i in args.get("items") or [] if isinstance(i, dict) and i.get("label")][:8]
        title = str(args.get("title") or "").strip()[:80]
        if not items or not title:
            return "FAILED: a card needs a title and items."
        layout = args.get("layout") if args.get("layout") in ("tiles", "list", "steps", "bars") else "list"
        if layout == "bars" and not all(isinstance(i.get("number"), (int, float)) for i in items):
            layout = "list"
        clean = [{k: (v if k == "number" else str(v)[:160]) for k, v in i.items()
                  if k in ("label", "value", "detail", "number", "symbol") and v is not None and (k != "symbol" or v in SYMBOLS)} for i in items]
        await self.send("card", id="show:" + title.lower(), card={"kind": "shown", "title": title, "layout": layout, "items": clean,
                                                                  "colour": args.get("colour"), "note": str(args.get("note") or "")[:200]})
        return "It is on the screen."

    @staticmethod
    def _needs_yes(name: str, args: Dict[str, Any]) -> bool:
        spec = toolbox.specs().get(name)
        return bool(spec and args.get("action") in spec.confirm)

    async def _ask_first(self, name: str, args: Dict[str, Any]) -> Optional[str]:
        """A confirm-first call is refused until exactly the same call comes back after a tapped yes, or after the
        person has said something since being asked."""
        if not self._needs_yes(name, args):
            return None
        key = name + json.dumps(args, sort_keys=True, default=str)
        ask = self.asked.get(key)
        if ask and (ask["yes"] or ask["yes"] is None and ask["heard"] is not None and self.heard > ask["heard"]):
            del self.asked[key]
            await self.send("confirmed", id=ask["id"])
            return None
        if not ask or ask["yes"] is False:
            self.asked[key] = ask = {"id": f"ask{len(self.turns)}-{int(time.monotonic() * 1000)}", "yes": None, "heard": None}
            await self.send("confirm", id=ask["id"], text=toolbox.specs()[name].confirm[args["action"]])
        return "NOT DONE yet. Ask them to confirm, and call this again with the same arguments only after a clear yes."

    async def _watch(self, session: Any = None) -> str:
        """Ends a finished, forgotten or very long conversation: an open microphone costs money."""
        since = None
        while True:
            now = time.monotonic()
            if self.closing:
                since = since or now
                if now - max(since, self.speaking_until) > 1.5 or now - since > 15:
                    return "goodbye"
            if session and self.looked_up and not self.running and not self.closing and now - max(self.looked_up, self.speaking_until - 1) > 2.5:
                self.looked_up = 0.0        # once: "let me check" and then silence is no answer
                if only_checking(self._answer()):
                    logger.info("asked again for the answer")
                    await session.send_realtime_input(text="(The result is in. If you have not said the answer yet, say it now.)")
            if self.running or self.speaking_until > now:
                self.activity = now
            if now - self.activity > self.cfg["idle_seconds"]:
                return "quiet"
            if now - self.started > self.cfg["max_seconds"]:
                return "limit"
            await asyncio.sleep(0.2)

    def _count(self, usage: Any) -> None:
        for kind, n in spend.tokens_of(usage).items():
            self.used[kind] += n


# --- Daily limit ----------------------------------------------------------------

def used_today() -> float:
    try:
        d = json.loads(USAGE.read_text())
        return float(d["seconds"]) if d.get("day") == date.today().isoformat() else 0.0
    except (OSError, ValueError, KeyError, TypeError):
        return 0.0


def note_use(seconds: float) -> None:
    try:
        USAGE.parent.mkdir(exist_ok=True)
        timers.write_json(str(USAGE), {"day": date.today().isoformat(), "seconds": round(used_today() + seconds, 1)})
    except OSError as e:
        logger.warning("talk time not saved: %s", type(e).__name__)


async def _remember(turns: List[Dict[str, str]]) -> None:
    from core.routes_assistant import Turns, log_turns
    try:
        await asyncio.wait_for(log_turns(Turns(turns=turns)), 5)
    except Exception as e:
        logger.warning("the conversation was not saved: %s", type(e).__name__)


@router.websocket("/api/live")
async def live(ws: WebSocket) -> None:
    key = os.getenv("HOMEBOT_API_KEY", "")
    if key and not api_key_matches(ws.headers.get("x-api-key"), key):
        await ws.close(code=1008)
        return
    await ws.accept()
    cfg = settings()
    why, talk = "error", None
    try:
        if not os.getenv("GEMINI_API_KEY"):
            await ws.send_json({"type": "error", "text": "Talking isn’t set up: HomeBot has no Gemini key."})
            why = "refused"
            return
        if used_today() >= cfg["daily_minutes"] * 60:
            await ws.send_json({"type": "error", "text": f"That’s the {cfg['daily_minutes']} minutes of talking for today."})
            why = "refused"
            return
        async with make_client().aio.live.connect(model=cfg["model"], config=await build_config(cfg)) as session:
            talk = Talk(ws, cfg)
            await talk.send("ready", name=cfg["name"])
            why = await talk.run(session)
    except WebSocketDisconnect:
        why = "left"
    except Exception as e:
        logger.warning("talk ended with an error: %s: %s", type(e).__name__, str(e)[:160])
    finally:
        if talk:
            spent = time.monotonic() - talk.started
            note_use(spent)
            logger.info("talk closed (%s) after %d s, about $%.4f", why, spent, spend.price(cfg["model"], talk.used) or 0)
            await spend.save("ipad_talk", cfg["model"], talk.used, seconds=spent)
            if cfg["memory"] and talk.turns:
                await _remember(talk.turns)
        try:
            if why == "error" and talk:
                await ws.send_json({"type": "error", "text": "The connection to Gemini dropped."})
            elif why == "error":
                await ws.send_json({"type": "error", "text": "Gemini didn’t answer. Try again in a moment."})
            elif why not in ("left", "refused"):
                await ws.send_json({"type": "closed", "why": why})
            await ws.close()
        except (RuntimeError, WebSocketDisconnect):
            pass
