"""What the dashboard and the iPad app may show: the devices this home has, whether they answer right now or not.

It comes from config/home_devices.yaml (see core/roles.py) and the plugins that are switched on, never from live
readings. A lamp that is unplugged is still listed, so the apps can say that it does not answer; a device that is not
listed is one this home does not have, and the apps leave it out.
"""
from __future__ import annotations

import os
from typing import Any, Dict, List

from core import plugin_loader, protected, roles
from core.personas import get_home_config
from core.plugin_manager import plugin_manager

ROOM_CAMERA = "camera.bedroom_camera"      # the name the room camera has in every home, whatever the room is called
ROOM_STREAM = "bedroom_camera_hd"          # its sharp picture in go2rtc.yaml
PRINTER_CAMERA = "camera.printer"
ORDER = ("bedside_light", "main_light", "accent_light")      # as the apps show them
SENSORS = {"temperature": "room_temperature", "humidity": "room_humidity", "door": "room_door", "motion": "motion"}
AIR = {"air_dust": "air_purifier_pm25", "air_temperature": "air_purifier_temperature", "air_humidity": "air_purifier_humidity"}


def lamps() -> List[Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for role in roles.LAMP_ROLES:
        eid = roles.get(role)
        if eid and eid not in out:
            out[eid] = {"role": role, "entity_id": eid, "name": roles.short(eid).capitalize(), "dims": eid in roles.dimmable()}
    return sorted(out.values(), key=lambda lamp: ORDER.index(lamp["role"]))


def cameras(parts: List[str]) -> List[Dict[str, str]]:
    room = {"kind": "room", "entity_id": ROOM_CAMERA, "stream": ROOM_STREAM, "name": f"{get_home_config().room} Cam"}
    printer = {"kind": "printer", "entity_id": PRINTER_CAMERA, "stream": PRINTER_CAMERA, "name": "3D Printer Cam"}
    return [*([room] if plugin_manager.camera("room") else []), *([printer] if "printer" in parts else [])]


def describe() -> Dict[str, Any]:
    home, locked, parts = get_home_config(), protected.plugs(), plugin_loader.parts(plugin_manager)
    if os.getenv("CINEMA_MCP_TOKEN"):
        parts.append("cinema")
    if os.getenv("TRANSMISSION_URL") and "downloads" not in parts:     # the page works without the plugin
        parts.append("downloads")
    purifier = roles.get("air_purifier")
    sensors = {name: home.get_entity(key) for name, key in {**SENSORS, **(AIR if purifier else {})}.items()}
    if home.get_entity("presence_tracker"):
        sensors["presence"] = "person.owner"       # the server follows the phone and says it under this name
    return {
        "room": home.room,
        "lamps": lamps(),
        "purifier": purifier or None,
        "plugs": [{"entity_id": eid, "name": roles.title(eid), "protected": locked is None or eid in locked}
                  for eid in roles.energy_plugs()],
        "sensors": {name: eid for name, eid in sensors.items() if eid},
        "cameras": cameras(parts),
        "parts": parts,        # printer, wifi, monitor, music, downloads, cinema
    }
