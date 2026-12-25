"""Colours for the lamps: the names people say, and the ten choices the dashboard and the iPad show."""
from typing import Any, Dict, List

from core import roles

RGB = {"red": [255, 0, 0], "green": [0, 255, 0], "blue": [0, 0, 255], "yellow": [255, 200, 0], "orange": [255, 100, 0],
       "purple": [140, 0, 255], "pink": [255, 0, 120], "cyan": [0, 255, 255]}
WHITE = {"warm white": 2700, "white": 4000, "cool white": 6000}


def light_params(colour: str) -> Dict[str, Any]:
    name = (colour or "").strip().lower()
    if name in RGB:
        return {"rgb": RGB[name]}
    if name in WHITE:
        return {"color_temp": WHITE[name]}
    raise ValueError(f"Unknown colour '{colour}'. Known: {', '.join([*RGB, *WHITE])}")


MAIN, BEDSIDE = roles.LAMP_ROLES[:2]


def _white(id_: str, kelvin: int, swatch: str) -> Dict[str, Any]:
    lamp = {"kelvin": kelvin, "swatch": swatch}
    return {"id": id_, "name": id_.capitalize(), "kind": "white", "lamps": {MAIN: lamp, BEDSIDE: lamp}}


def _pair(id_: str, main: List[int], bedside: List[int], swatches: List[str]) -> Dict[str, Any]:
    return {"id": id_, "name": id_.capitalize(), "kind": "colour",
            "lamps": {MAIN: {"rgb": main, "swatch": swatches[0]}, BEDSIDE: {"rgb": bedside, "swatch": swatches[1]}}}


# Picked by eye. The main lamp was a WiZ, which turns the grey part of a colour into white light, so its colours have none.
# The swatch is for screens only. A white lamp goes as warm as it can.
CHOICES: List[Dict[str, Any]] = [
    _white("candle", 2200, "#FF9434"), _white("warm", 2700, "#FFB760"),
    _white("white", 4000, "#FFDCAE"), _white("daylight", 6500, "#D3E2FF"),
    _pair("ember", [255, 25, 0], [255, 106, 16], ["#FF2A12", "#FF6A10"]),
    _pair("sunset", [255, 106, 0], [255, 46, 122], ["#FF7A1A", "#FF2E7A"]),
    _pair("rose", [255, 0, 92], [255, 122, 176], ["#FF2E7A", "#FF7AB0"]),
    _pair("violet", [122, 0, 255], [74, 92, 255], ["#9A3CFF", "#4A5CFF"]),
    _pair("ocean", [0, 87, 255], [24, 225, 255], ["#1E6BFF", "#17D4F0"]),
    _pair("forest", [0, 255, 100], [25, 255, 223], ["#1FD968", "#14C9B0"]),
]


def describe() -> Dict[str, Any]:
    """The choices, for the lamps this home has. Without a colour lamp there is nothing to choose."""
    lamps = {role: roles.get(role) for role in (MAIN, BEDSIDE) if roles.get(role) in roles.dimmable()}
    return {"colours": [{**c, "lamps": [{"entity_id": lamps[role], **look} for role, look in c["lamps"].items() if role in lamps]}
                        for c in CHOICES] if lamps else []}
