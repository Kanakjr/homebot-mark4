"""Plugs that must never go off, such as the ones that power the server and the network. Nothing in HomeBot may switch
them off: not a tool, not the dashboard, not a routine. This is the one rule; every control path asks it.

config/home_devices.yaml lists them under `protected:`. When that list is missing or cannot be read, every plug is
protected: only an explicit `protected: []` says that there are none."""
import logging
from typing import Optional, Tuple

logger = logging.getLogger("homebot.protected")
ALLOWED = frozenset({"turn_on", "switch.turn_on", "on"})


def plugs() -> Optional[Tuple[str, ...]]:
    """The protected plugs, or None when nobody said which, and then it is every plug."""
    from core.personas import get_home_config
    try:
        return get_home_config().protected
    except Exception as e:
        logger.error("cannot tell which plugs are protected, so all are: %s", e)
        return None


def check(entity_id: str, action: str) -> None:
    """Refuse everything except turning a protected plug on."""
    if str(action).strip().lower() in ALLOWED:
        return
    eid, known = str(entity_id).strip().lower(), plugs()
    if known is None and eid.startswith("switch."):
        raise PermissionError(f"Refused: it is not set up which plugs must stay on, so {entity_id} is left as it is. Add a "
                              "`protected:` list to config/home_devices.yaml, or `protected: []` when there are none.")
    if eid in (known or ()):
        raise PermissionError(f"Protected infrastructure: {entity_id} powers the home server. "
                              "It cannot be turned off or toggled.")
