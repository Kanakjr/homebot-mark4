"""
HomeBot Turbo Boost Controller
Provides high-performance workstation hardware automation and low-latency inference profiles.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional
from core import protected, roles
from core.plugin_manager import plugin_manager
from core.state_bus import state_bus

logger = logging.getLogger("homebot.turbo_boost")

_BOOST_STATE = {
    "workstation": False,
    "low_latency_inference": False,
}


def get_boost_state() -> Dict[str, bool]:
    """Return the current turbo boost profile states."""
    return dict(_BOOST_STATE)


def is_low_latency_inference_active() -> bool:
    """Check if fast inference mode is active."""
    return _BOOST_STATE.get("low_latency_inference", False)


async def _light(eid: str, percent: int) -> None:
    dims = eid.startswith("light.")
    await plugin_manager.execute_action(eid, "turn_on", {"brightness": roles.brightness(state_bus.get_state(eid), percent)} if dims else {})


async def apply_turbo_boost(mode: str) -> Dict[str, Any]:
    """
    Execute hardware and software turbo boost profiles.
    Modes:
      - 'workstation': Powers the protected plugs, maximizes the bedside light, sets purifier to favorite ventilation.
      - 'inference': Toggles sub-400ms tight-latency mode for rapid conversational turns.
      - 'off': Resets hardware to balanced / auto operation.
    """
    clean_mode = mode.strip().lower()
    details = []

    if clean_mode in ("workstation", "hardware", "desk", "turbo"):
        _BOOST_STATE["workstation"] = True
        logger.info("Executing Workstation Turbo Boost...")

        # 1. The plugs that must stay on anyway. Never another plug: it could be a heater.
        for eid in protected.plugs() or ():
            name = roles.plug_title(eid)
            try:
                await plugin_manager.execute_action(eid, "turn_on")
                details.append(f"⚡ {name}: ON")
            except Exception as e:
                logger.warning("Could not boost %s: %s", eid, e)
                details.append(f"⚡ {name}: {e}")

        # 2. The task light to full brightness
        light = roles.get("bedside_light")
        if light:
            try:
                await _light(light, 100)
                details.append(f"💡 {roles.title(light)} Light: 100% Brightness")
            except Exception as e:
                logger.warning("Could not boost the bedside light: %s", e)

        # 3. Air purifier to maximum / favorite mode
        purifier = roles.get("air_purifier")
        if purifier:
            try:
                await plugin_manager.execute_action(purifier, "turn_on")
                await plugin_manager.execute_action(purifier, "set_mode", {"mode": "favorite"})
                details.append("💨 Air Purifier: Turbo Ventilation (Favorite)")
            except Exception as e:
                logger.warning("Could not boost air purifier: %s", e)

        if not details:
            details.append("Nothing to switch: config/home_devices.yaml names no devices for this")

        return {
            "mode": "workstation",
            "active": True,
            "summary": "🚀 <b>Workstation Turbo Boost Activated!</b>\n" + "\n".join(f"• {d}" for d in details),
        }

    elif clean_mode in ("inference", "latency", "fast_llm"):
        current = _BOOST_STATE.get("low_latency_inference", False)
        new_val = not current
        _BOOST_STATE["low_latency_inference"] = new_val
        status_text = "ACTIVE (Sub-400ms tightly bounded routing)" if new_val else "STANDARD (Full context & memory search)"
        return {
            "mode": "inference",
            "active": new_val,
            "summary": f"⚡ <b>Inference Turbo Profile:</b> <code>{status_text}</code>",
        }

    elif clean_mode in ("off", "reset", "eco", "normal"):
        _BOOST_STATE["workstation"] = False
        _BOOST_STATE["low_latency_inference"] = False

        purifier, light = roles.get("air_purifier"), roles.get("bedside_light")
        if purifier:
            try:
                await plugin_manager.execute_action(purifier, "set_mode", {"mode": "auto"})
                details.append("💨 Air Purifier: Auto Mode")
            except Exception:
                pass
        if light:
            try:
                await _light(light, 40)
                details.append(f"💡 {roles.title(light)} Light: 40% Warm")
            except Exception:
                pass

        return {
            "mode": "off",
            "active": False,
            "summary": "🌿 <b>Turbo Boost Deactivated.</b> Restored to balanced eco settings:\n" + "\n".join(f"• {d}" for d in details),
        }

    else:
        return {
            "mode": clean_mode,
            "active": False,
            "summary": (
                "ℹ️ <b>Turbo Boost Options:</b>\n"
                "• <code>/boost workstation</code> — Full desk power, 100% lighting & max airflow\n"
                "• <code>/boost inference</code> — Low-latency conversational acceleration\n"
                "• <code>/boost off</code> — Restore normal balanced eco mode"
            ),
        }
