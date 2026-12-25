"""What is going on right now, gathered in parallel. A source that is slow or missing is left out."""
import asyncio
import json
import os
import re
from datetime import datetime, timezone

import httpx

from core.state_bus import state_bus
from core.toolbox import plugin_fn, tool
from core.toolbox.home import CLIMATE, NO_READING, climate_label, climate_sensors, readings


async def _screen() -> dict:
    """The Mac, from the desk companion. Only these fields: the rest is about running agents."""
    async with httpx.AsyncClient() as client:
        signals = (await client.get(os.getenv("COMPANION_URL", "http://127.0.0.1:8346") + "/state")).json()["signals"]
    idle = signals.get("idle_s") or 0
    return {"mac_front_app": signals.get("front_app"), "mac_idle_minutes": round(idle / 60)}


async def _spotify() -> dict:
    state = state_bus.get_state("media_player.spotify") or {}
    if state.get("state") not in ("playing", "paused"):
        return {"spotify": "nothing playing"}
    a = state.get("attributes", {})
    return {"spotify": {"state": state["state"], "title": a.get("media_title"), "artist": a.get("media_artist"),
                        "device": a.get("device_name")}}


async def _printer() -> dict:
    p = await plugin_fn("get_3d_printer_status")()
    if not p.get("online") or p.get("state") in ("IDLE", "FINISH", "OFFLINE"):
        return {"printer": str(p.get("state", "OFFLINE")).lower()}
    return {"printer": {k: p.get(k) for k in ("state", "job_name", "progress_percent", "remaining_minutes")}}


async def _room() -> dict:
    states = {s["entity_id"]: s["state"] for s in readings()}
    room = {"lights_and_plugs_on": [e for e, v in states.items() if v == "on" and e.split(".")[0] in ("light", "switch", "fan")],
            "open_or_motion": [e for e, v in states.items() if v == "on" and e.startswith("binary_sensor.")]}
    room.update({e.split(".", 1)[1]: v for e, v in states.items() if "pm25" in e and v != "unavailable"})
    for kind in CLIMATE:        # named by whose reading it is, and a missing room reading is said, not left out
        sensors = climate_sensors(kind)
        if not any("purifier" not in s["entity_id"] for s in sensors):
            room[f"room_{kind}"] = "no reading"
        for s in sensors:
            key = re.sub(r"[^a-z0-9]+", "_", climate_label(s, kind).lower().replace("'s", "")).strip("_")
            if "purifier" in s["entity_id"]:
                key = f"air_purifier_own_sensor_{kind}"
            value = "no reading" if str(s["state"]).lower() in NO_READING else s["state"]
            if room.get(key, "no reading") == "no reading":
                room[key] = value
    return {"room": room}


async def _watching() -> dict:
    from core.toolbox.cinema import enabled, mcp
    if not enabled():
        return {}
    latest = json.loads(await mcp("continue_watching", limit=1))["titles"][0]
    seen = datetime.fromisoformat(latest.pop("last_watched").replace("Z", "+00:00"))
    keep = {k: latest[k] for k in ("title", "type", "season", "episode", "minutes_left") if k in latest}
    return {"last_watched_in_cinema": {**keep, "minutes_ago": round((datetime.now(timezone.utc) - seen).total_seconds() / 60)},
            "tv_screen": "cannot be seen: what a TV or another app is playing right now is unknown"}


SOURCES = (_screen, _spotify, _printer, _room, _watching)


@tool()
async def now() -> dict:
    """What is happening now: time, the Mac's front app, music, printer, room and the last thing watched.
    Start here for 'what am I doing / watching / listening to' or anything vague about the present."""
    out: dict = {"time": datetime.now().astimezone().strftime("%A %d %B %Y, %H:%M")}
    for result in await asyncio.gather(*(asyncio.wait_for(source(), 1.5) for source in SOURCES), return_exceptions=True):
        if isinstance(result, dict):
            out.update(result)
    return out
