"""Read and switch anything a plugin has registered. A new device plugin needs no code here."""
import os
import re
from typing import Literal, Optional

from core import modes, roles
from core.colours import light_params
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus
from core.toolbox import tool

READ = ("light", "switch", "fan", "climate", "binary_sensor", "sensor")
CONTROL = ("light", "switch", "fan")
MEDIA = ("transmission",)     # downloads are the cinema tools' job
Colour = Literal["red", "green", "blue", "yellow", "orange", "purple", "pink", "cyan", "warm white", "white", "cool white"]


def hidden() -> set:
    """HIDDEN_ENTITIES in .env: copies of a reading under another name."""
    return {e.strip() for e in os.getenv("HIDDEN_ENTITIES", "").split(",") if e.strip()}


def readings() -> list:
    skip = hidden()
    return [s for eid, s in sorted(state_bus.get_all_states().items())
            if eid.split(".")[0] in READ and eid not in skip and not any(word in eid for word in MEDIA)]


CLIMATE = ("temperature", "humidity")
NO_READING = ("unavailable", "unknown", "none", "")
_NOT_ROOM = ("printer", "nozzle", "chamber", "cpu", "disk", "gpu")


def climate_sensors(kind: str) -> list:
    """Temperature or humidity sensors that say something about the home: room sensors first, then the air
    purifier's own, which measures the air going through it and is not the room's reading."""
    found = [s for s in readings() if s["entity_id"].startswith("sensor.") and kind in s["entity_id"]
             and not any(word in s["entity_id"] for word in _NOT_ROOM)]
    return sorted(found, key=lambda s: "purifier" in s["entity_id"])


def climate_label(state: dict, kind: str) -> str:
    """"Room temperature", "Bathroom humidity" or "Air purifier's own sensor"; never an entity id."""
    if "purifier" in state["entity_id"]:
        return "Air purifier's own sensor"
    name = str(state.get("name") or "")
    words = [] if name == state["entity_id"] else [
        w for w in re.findall(r"[A-Za-z0-9]+", name) if w.lower() not in ("sensor", "temperature", "temp", "humidity", "room")]
    return f"{' '.join(words).capitalize() if words else 'Room'} {kind}"


def line(state: dict) -> str:
    eid, value = state["entity_id"], state["state"]
    unit = "" if value == "unavailable" else state.get("attributes", {}).get("unit_of_measurement") or ""
    out = f"{eid} = {value} {unit}".strip()
    kind = next((k for k in CLIMATE if eid.startswith("sensor.") and k in eid), None)
    if not kind or any(word in eid for word in _NOT_ROOM):
        return out
    # said on the row itself, so a model cannot pass one device's reading off as another's
    if "purifier" in eid:
        return f"{out} (air purifier's own sensor, NOT the room {kind})"
    missing = ": NO READING, so say that; no other device's value stands in for it" if str(value).lower() in NO_READING else ""
    return f"{out} ({climate_label(state, kind)} sensor{missing})"


def _words(text: str) -> set:
    return set(re.findall(r"[a-z0-9]+", text.lower())) - {"the", "my", "a", "smart"}


LIGHT_WORDS = {"light", "lights", "lamp", "lamps"}


def group(device: str) -> list:
    """"The lights" or "all lamps": every light, and plugs with a lamp on them. Never another plug."""
    words = _words(device)
    plural = words & {"lights", "lamps"} or "all" in words
    if not plural or not (words - {"all"}) <= LIGHT_WORDS or not words & LIGHT_WORDS:
        return []
    return [s for s in find_all() if s["entity_id"].startswith("light.")
            or (s["entity_id"].startswith("switch.") and ("lamp" in s["entity_id"] or s["entity_id"] == roles.get("accent_light")))]


def find(device: str) -> list:
    """Entities a spoken name could mean. An exact id or name wins; otherwise every word must appear."""
    things = [s for s in state_bus.get_all_states().values() if s["entity_id"].split(".")[0] in CONTROL]
    wanted = device.strip().lower()
    exact = [s for s in things if wanted in (s["entity_id"], s["entity_id"].split(".")[1], str(s["name"]).lower())]
    if exact:
        return exact
    words = _words(device)
    return [s for s in things if words and words <= _words(f"{s['entity_id']} {s['name']}")]


@tool()
async def home_state() -> str:
    """Lights, plugs, fan, doors and motion (on = open or detected), temperature, humidity, air quality, power."""
    lines = [line(s) for s in readings()]
    for kind in CLIMATE:
        sensors = climate_sensors(kind)
        if sensors and all("purifier" in s["entity_id"] for s in sensors):
            lines.append(f"Room {kind}: NO READING (no room sensor is answering)")
    return "\n".join(lines) or "No devices are connected."


def glance() -> str:
    """One line for the start of a conversation, so simple questions need no tool."""
    things = [s for s in readings() if s["entity_id"].split(".")[0] in ("light", "switch", "fan", "binary_sensor")]
    return "; ".join(line(s) for s in things)[:600]


@tool()
async def home_control(device: str, action: Literal["on", "off"], brightness: Optional[int] = None,
                       colour: Optional[Colour] = None, mode: Optional[Literal["auto", "silent", "favorite"]] = None,
                       input: Optional[str] = None) -> str:
    """Switch a light, plug, the air purifier or the monitor. Only when asked to change something, never to check it.
    For a theme of several colours, call once for each lamp with its own colour.

    Args:
        device: its name or entity id, or "all lights"
        brightness: percent, lights and the monitor
        colour: lights only
        mode: air purifier only
        input: monitor only: USB-C, HDMI or DisplayPort
    """
    several = group(device)
    found = several or find(device)
    if not several and len(found) != 1:
        names = ", ".join(s["entity_id"] for s in (found or find_all()))
        return f"NOTHING CHANGED: '{device}' is {'ambiguous' if found else 'unknown'}. Choose one of: {names}"
    skipped, corner = [], roles.get("accent_light")
    if several and action == "on" and (colour or brightness is not None):   # a plug can do neither
        skipped = [s["entity_id"] for s in found if not s["entity_id"].startswith("light.")]
        found = [s for s in found if s["entity_id"] not in skipped]
    done = [await _switch(s, action, brightness, colour, mode, input) for s in found]
    if colour and action == "on" and modes.corner_is_on() and any(
            modes.switches_corner_off(s["entity_id"], "turn_on", light_params(colour)) for s in found):
        done.append(f"The {roles.short(corner)} lamp goes off with a colour or warm light")
        skipped = [eid for eid in skipped if eid != corner]
    if skipped:
        done.append(f"Left as it was (cannot change colour or brightness): {', '.join(skipped)}")
    return "\n".join(done)


async def _monitor(thing: dict, brightness: Optional[int], source: Optional[str]) -> str:
    """Brightness and input of the monitor, switching it on first only if it is not on."""
    eid = thing["entity_id"]
    results, said = [], f"{eid} is on"
    if thing["state"] != "on":
        results.append(await plugin_manager.execute_action(eid, "turn_on", {}))
    if brightness is not None:
        percent = max(0, min(100, brightness))
        results.append(await plugin_manager.execute_action(eid, "set_brightness", {"brightness": percent}))
        said += f", brightness {percent}%"
    if source:
        results.append(await plugin_manager.execute_action(eid, "set_input", {"input": source}))
        said += f", input {source}"
    if all(isinstance(r, dict) and r.get("confirmed") for r in results):
        return "Confirmed: " + said
    return "Sent, not confirmed by the device: " + said


async def _switch(thing: dict, action: str, brightness: Optional[int], colour: Optional[str], mode: Optional[str],
                  source: Optional[str] = None) -> str:
    eid = thing["entity_id"]
    if roles.can(thing, "display") and action == "on" and (brightness is not None or source):
        return await _monitor(thing, brightness, source)
    lamp = eid.startswith("light.")
    params: dict = {}
    if action == "on" and lamp:
        if brightness is not None:
            params["brightness"] = roles.brightness(thing, max(1, min(100, brightness)))
        if colour:
            params.update(light_params(colour))
    result = await plugin_manager.execute_action(eid, f"turn_{action}", params)
    if mode and action == "on" and eid.startswith("fan."):
        await plugin_manager.execute_action(eid, "set_mode", {"mode": mode})
    done = f"{eid} is {action}" + (f", {colour}" if colour and lamp else "") + (f", {brightness}%" if brightness and lamp else "")
    if isinstance(result, dict) and result.get("success") is False:
        return f"FAILED: {eid} did not change"
    if isinstance(result, dict) and result.get("confirmed"):
        return "Confirmed: " + done
    return "Sent, not confirmed by the device: " + done


def find_all() -> list:
    return [s for s in state_bus.get_all_states().values() if s["entity_id"].split(".")[0] in CONTROL]
