"""What this home has. The core says "the bedside light"; config/home_devices.yaml says which device that is.

    roles:                      which device plays which part; leave out what you do not have
      main_light, bedside_light     lamps the modes, colours and fades set
      accent_light                  a lamp that is only on or off, such as one on a plug
      air_purifier
    energy_plugs: [...]         plugs whose electricity is recorded and added up
    protected: [...]            plugs that must never go off, see core/protected.py

The file is read when HomeBot starts, so restart it after a change. A part nobody plays is an empty string.
"""
from __future__ import annotations

from typing import Any, Dict, Optional, Tuple

from core.personas import get_home_config

LAMP_ROLES = ("main_light", "bedside_light", "accent_light")


def get(role: str) -> str:
    return get_home_config().roles.get(role, "")


def sensor(key: str) -> str:
    return get_home_config().get_entity(key)


def lamps() -> Tuple[str, ...]:
    return tuple(dict.fromkeys(eid for eid in map(get, LAMP_ROLES) if eid))


def dimmable() -> Tuple[str, ...]:
    """The main and the bedside light, when they are lamps and not plugs."""
    return tuple(dict.fromkeys(eid for eid in map(get, LAMP_ROLES[:2]) if eid.startswith("light.")))


def energy_plugs() -> Tuple[str, ...]:
    return get_home_config().energy_plugs


def slug(eid: str) -> str:
    return eid.split(".", 1)[-1]


def title(eid: str) -> str:
    """switch.coffee_machine: "Coffee Machine"."""
    return slug(eid).replace("_", " ").title()


def plug_title(eid: str) -> str:
    """switch.desk and switch.desk_plug: "Desk Plug"."""
    return title(eid).removesuffix(" Plug") + " Plug"


def short(eid: str) -> str:
    """light.table_lamp: "table"."""
    words = [w for w in slug(eid).split("_") if w not in ("lamp", "light", "lights", "bulb")]
    return " ".join(words) or slug(eid).replace("_", " ")


def listed(names) -> str:
    """a, b and c"""
    names = list(names)
    return " and ".join(filter(None, (", ".join(names[:-1]), names[-1]))) if names else ""


# --- How a device counts. Its plugin says so in plugin.json, under "capabilities" ---

def can(state: Optional[Dict[str, Any]], what: str, default: Any = None) -> Any:
    from core import plugin_loader
    return plugin_loader.capabilities((state or {}).get("plugin")).get(what, default)


def brightness(state: Optional[Dict[str, Any]], percent: float) -> int:
    """Percent as the number this lamp's plugin takes."""
    top = can(state, "brightnessMax", 100)
    return round(percent * (top / 100)) if top != 100 else round(percent)


def percent(state: Optional[Dict[str, Any]], level: float) -> int:
    """The other way round, never 0."""
    return max(1, round(level / (can(state, "brightnessMax", 100) / 100)))

