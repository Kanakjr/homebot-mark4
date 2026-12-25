"""
HomeBot Dynamic Modular Persona Architecture
Loads configurable personas, their voices and the home's description
from decoupled YAML configuration files (config/personas.yaml and config/home_devices.yaml).
"""

from __future__ import annotations

import logging
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import yaml

logger = logging.getLogger("homebot.personas")

# Base directory for configuration files
CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"


@dataclass(frozen=True)
class Persona:
    name: str
    display_name: str
    voice: str
    system_prompt: str
    description: str
    greeting: str


@dataclass
class HomeConfig:
    owner_name: str = ""
    timezone: str = "UTC"
    device_summary: str = "Smart home assistant."
    monitored_entities: Dict[str, str] = field(default_factory=dict)
    room: str = "Room"                          # what to call the room HomeBot looks after
    roles: Dict[str, str] = field(default_factory=dict)         # see core/roles.py
    energy_plugs: Tuple[str, ...] = ()
    protected: Optional[Tuple[str, ...]] = None     # None: not said, so every plug is; see core/protected.py

    def get_entity(self, key: str) -> str:
        """The sensor for this, or an empty string when the home has none."""
        return self.monitored_entities.get(key) or PLUGIN_SENSORS.get(key, "")


# Named by the plugins themselves, so they are the same in every home.
PLUGIN_SENSORS = {
    "air_purifier_pm25": "sensor.air_purifier_pm25",
    "air_purifier_temperature": "sensor.air_purifier_temperature",
    "air_purifier_humidity": "sensor.air_purifier_humidity",
    "printer_status": "sensor.printer_status",
    "printer_progress": "sensor.printer_progress",
}
ROLES = ("main_light", "bedside_light", "accent_light", "air_purifier")
# After the dot anything goes: Tapo makes the id from the name in its app, such as "Mum's Plug (2)".
_ENTITY_ID = re.compile(r"[a-z_]+\.\S+")


def _entity_ids(value: Any) -> Optional[Tuple[str, ...]]:
    """A list of entity ids, or None when it is anything else."""
    if not isinstance(value, list):
        return None
    ids = [v.strip().lower() if isinstance(v, str) else "" for v in value]
    return tuple(dict.fromkeys(ids)) if all(_ENTITY_ID.fullmatch(i) for i in ids) else None


def _roles(value: Any) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for role, eid in (value.items() if isinstance(value, dict) else ()):
        ids = _entity_ids([eid])
        if role in ROLES and ids:
            out[role] = ids[0]
        elif eid:
            logger.warning("home_devices.yaml: role %r is left out, it is unknown or has no entity id", role)
    return out


# Global instances
_HOME_CONFIG: Optional[HomeConfig] = None
PERSONAS: Dict[str, Persona] = {}
VOICES: Dict[str, str] = {}       # `voices:` in personas.yaml: a name to say, and the voice it stands for
_ACTIVE_PERSONA_NAME: str = "homebot"


def _load_yaml_file(filepath: Path) -> Optional[Dict[str, Any]]:
    if filepath.is_file():
        try:
            with open(filepath, "r", encoding="utf-8") as f:
                data = yaml.safe_load(f)
                if isinstance(data, dict):
                    return data
        except Exception as e:
            logger.warning("Failed to load YAML from %s: %s", filepath, e)
    return None


def get_home_config() -> HomeConfig:
    """Load or return cached home device and owner configuration."""
    global _HOME_CONFIG
    if _HOME_CONFIG is not None:
        return _HOME_CONFIG

    # Check local persona and device configs first, then defaults
    personas_file = CONFIG_DIR / "personas.yaml"
    user_file = CONFIG_DIR / "home_devices.yaml"
    default_file = CONFIG_DIR / "home_devices.default.yaml"

    p_data = _load_yaml_file(personas_file) or {}
    own = _load_yaml_file(user_file) or {}
    data = own or _load_yaml_file(default_file) or {}

    owner = p_data.get("owner_name") or data.get("owner_name") or os.getenv("OWNER_NAME") or ""
    tz = p_data.get("timezone") or data.get("timezone") or os.getenv("TZ") or "UTC"
    summary = data.get("device_summary") or ""
    entities = data.get("monitored_entities", {})
    # Only the person's own file can say this: the default file also stands in for one that cannot be read.
    protected = _entity_ids(own.get("protected"))
    if protected is None:
        logger.warning("home_devices.yaml has no readable `protected:` list, so HomeBot will not switch any plug off. "
                       "List the plugs that must stay on, or write `protected: []`.")
    if own.get("energy_plugs") is not None and _entity_ids(own["energy_plugs"]) is None:
        logger.warning("home_devices.yaml: `energy_plugs:` must be a list of entity ids, so none are used")

    _HOME_CONFIG = HomeConfig(
        owner_name=owner,
        timezone=tz,
        device_summary=summary.strip(),
        monitored_entities=entities if isinstance(entities, dict) else {},
        room=str(data.get("room") or "Room"),
        roles=_roles(own.get("roles")),
        energy_plugs=_entity_ids(own.get("energy_plugs")) or (),
        protected=protected,
    )
    return _HOME_CONFIG


def home_tz() -> ZoneInfo:
    """The time zone of the home: `timezone:` in the config, else TZ, else UTC."""
    name = get_home_config().timezone
    try:
        return ZoneInfo(name)
    except Exception:
        logger.warning("Unknown time zone %r, using UTC", name)
        return ZoneInfo("UTC")


def reload_personas() -> Dict[str, Persona]:
    """Reload all personas and home configuration from YAML."""
    global PERSONAS, _ACTIVE_PERSONA_NAME, _HOME_CONFIG
    _HOME_CONFIG = None

    home_cfg = get_home_config()
    device_prompt = f"\n\n{home_cfg.device_summary}" if home_cfg.device_summary else ""

    # Check local user config first (git-ignored), then generic default
    user_file = CONFIG_DIR / "personas.yaml"
    default_file = CONFIG_DIR / "personas.default.yaml"
    data = _load_yaml_file(user_file) or _load_yaml_file(default_file) or {}

    voices = data.get("voices")
    VOICES.clear()
    VOICES.update({str(k).strip().lower(): str(v).strip() for k, v in (voices.items() if isinstance(voices, dict) else ()) if v})

    loaded: Dict[str, Persona] = {}
    personas_dict = data.get("personas", {})

    if isinstance(personas_dict, dict):
        for key, p in personas_dict.items():
            if not isinstance(p, dict):
                continue
            name = str(p.get("name") or key).strip().lower()
            disp = str(p.get("display_name") or name.capitalize())
            voice = str(p.get("voice") or "ava")
            desc = str(p.get("description") or "")
            greet = str(p.get("greeting") or f"Hello, I am {disp}.")
            
            raw_prompt = str(p.get("system_prompt") or f"You are {disp}, a smart home assistant.").strip()
            # Combine persona prompt with home device context
            full_prompt = f"{raw_prompt}{device_prompt}"

            loaded[name] = Persona(
                name=name,
                display_name=disp,
                voice=voice,
                system_prompt=full_prompt,
                description=desc,
                greeting=greet,
            )

    # Fallback to built-in default if no personas found
    if not loaded:
        loaded["homebot"] = Persona(
            name="homebot",
            display_name="HomeBot (Assistant)",
            voice="ava",
            system_prompt=f"You are HomeBot, a competent, friendly, and helpful smart-home assistant.{device_prompt}",
            description="Default smart-home companion.",
            greeting="Hello! HomeBot is online and ready to assist.",
        )

    PERSONAS.clear()
    PERSONAS.update(loaded)

    # Determine default active persona
    config_default = str(data.get("default_persona") or "").strip().lower()
    env_default = os.getenv("HOMEBOT_DEFAULT_PERSONA", "").strip().lower()
    candidate = env_default or config_default

    if candidate in PERSONAS:
        _ACTIVE_PERSONA_NAME = candidate
    elif "homebot" in PERSONAS:
        _ACTIVE_PERSONA_NAME = "homebot"
    else:
        _ACTIVE_PERSONA_NAME = next(iter(PERSONAS.keys()))

    logger.info("Loaded %d personas: %s (Active: %s)", len(PERSONAS), list(PERSONAS.keys()), _ACTIVE_PERSONA_NAME)
    return PERSONAS


# Initial load
reload_personas()


def get_active_persona() -> Persona:
    global _ACTIVE_PERSONA_NAME
    if _ACTIVE_PERSONA_NAME not in PERSONAS:
        reload_personas()
    return PERSONAS.get(_ACTIVE_PERSONA_NAME, next(iter(PERSONAS.values())))


def get_active_persona_name() -> str:
    return get_active_persona().name


def set_active_persona(name: str) -> Persona:
    global _ACTIVE_PERSONA_NAME
    key = name.strip().lower()
    if key not in PERSONAS:
        reload_personas()
    if key not in PERSONAS:
        raise ValueError(f"Unknown persona '{name}'. Available: {list(PERSONAS.keys())}")

    _ACTIVE_PERSONA_NAME = key
    persona = PERSONAS[key]

    # The voice follows the persona
    try:
        from core.voice_engine import set_active_voice
        set_active_voice(persona.voice)
    except Exception as e:
        logger.warning("Failed to sync voice for persona %s: %s", key, e)

    logger.info("Switched active persona to '%s' (Voice: %s)", persona.name, persona.voice)
    return persona


def get_persona(name: str) -> Optional[Persona]:
    return PERSONAS.get(name.strip().lower())


def get_all_personas() -> Dict[str, Persona]:
    return dict(PERSONAS)


_PROTECTION_TITLE = "[CRITICAL HARDWARE PROTECTION RULE]"


def _protection_prompt() -> str:
    """The rule that core/protected.py enforces, in words."""
    plugs = get_home_config().protected
    if plugs is None:
        return (f"\n\n{_PROTECTION_TITLE}\nIt is not set up yet which smart plugs must stay on, so you cannot turn any smart plug off. "
                "If asked to, say that the `protected` list in config/home_devices.yaml has to be filled in first.")
    if not plugs:
        return ""
    names = {eid: eid.split(".")[1].replace("_", " ") for eid in plugs}
    several, both = len(plugs) > 1, " or ".join(names.values())
    called = " and ".join(f"'{eid}' ({name.title()})" for eid, name in names.items())
    return (
        f"\n\n{_PROTECTION_TITLE}\n"
        f"The smart plug{'s' if several else ''} {called} power{'' if several else 's'} the physical Home Server host machine, "
        f"local network switches, and critical infrastructure. {'They' if several else 'It'} MUST ALWAYS REMAIN ON.\n"
        f"You are strictly FORBIDDEN from turning {'them' if several else 'it'} off or toggling {'them' if several else 'it'} off under ANY circumstances, even if the user asks "
        f"to 'turn everything off', 'shut down all plugs', 'goodnight', or explicitly commands turning off the {both}.\n"
        f"Never add {'them' if several else 'it'} to group automations or scenes that turn devices off.\n"
        f"If asked to turn off the {both}, refuse politely and explain that your host Home Server is running on {'them' if several else 'it'}."
    )


_HONESTY_PROMPT = (
    "\n\n[HONESTY RULE]\n"
    "Say a device action happened only when a tool result in this turn confirms it. If no tool can do it, or the tool "
    "reports FAILED, say so plainly. A sensor marked unavailable has no current reading: say that, never an old value. "
    "A question about a device (\"is it on?\") asks you to check and answer: never change anything in order to answer it."
)


def get_persona_prompt() -> str:
    base = get_active_persona().system_prompt
    if _PROTECTION_TITLE not in base:
        return f"{base}{_protection_prompt()}{_HONESTY_PROMPT}"
    return f"{base}{_HONESTY_PROMPT}"


def list_personas() -> List[Persona]:
    return list(PERSONAS.values())
