"""
HomeBot Daily Home & Life Routine Planner
Synthesizes telemetry, energy data, 3D printing tasks, and user habits into actionable daily timeline plans.
Provides interactive Telegram card with [▶️ Execute], [⏰ Postpone], and [❌ Dismiss] controls.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Dict, List

from core import roles
from core.state_bus import state_bus
from core.db import get_all_skills
from core.personas import get_home_config, home_tz

logger = logging.getLogger("homebot.routines_planner")


async def generate_plan(target_scope: str = "today") -> Dict[str, Any]:
    """
    Generate an intelligent adaptive daily plan based on current home telemetry,
    printer status, and active schedules.
    """
    states = state_bus.get_all_states()
    scope = target_scope.strip().lower() or "today"
    home_cfg = get_home_config()

    def reading(key: str):
        """What a sensor says, or None: nothing is made up for one that is missing."""
        value = states.get(home_cfg.get_entity(key), {}).get("state")
        return None if value in (None, "", "unknown") else value

    temp, hum, aqi, workstation_w = (reading(k) for k in ("room_temperature", "room_humidity", "air_purifier_pm25", "workstation_power"))
    light, purifier = roles.get("bedside_light") or roles.get("main_light"), roles.get("air_purifier")
    light_name = f"{roles.short(light).capitalize()} light" if light else ""

    # Check 3D printer
    printer_state_obj = states.get(home_cfg.get_entity("printer_status"), {})
    printer_gcode = printer_state_obj.get("attributes", {}).get("gcode_state", printer_state_obj.get("state", "idle"))
    printer_prog = reading("printer_progress") or "0"
    printer_job = printer_state_obj.get("attributes", {}).get("subtask_name", "None")

    now = datetime.now(home_tz())
    hour = now.hour

    timeline: List[str] = []

    if scope == "print":
        title = "🖨️ <b>3D Printer Queue Plan</b>"
        timeline.append(f"• <b>Status:</b> <code>{printer_gcode.upper()}</code> ({printer_prog}%)")
        if printer_job and printer_job != "None":
            timeline.append(f"• <b>Current Job:</b> <i>{printer_job}</i>")
        timeline.append("• <b>Post-Print Checklist:</b> Cool-down nozzle to 45°C, verify bed release, toggle desk lighting")
        routine_action = "printer_post_process"

    elif scope == "tomorrow":
        title = "🌅 <b>Tomorrow's Adaptive Schedule</b>"
        if light:
            timeline.append(f"• <b>07:30 AM:</b> Gentle wake-up — Gradual {light_name} 2700K warmup")
        timeline.append("• <b>08:00 AM:</b> " + ("Air Purifier Auto-Cycle & " if purifier else "") + "Morning Weather Briefing")
        timeline.append("• <b>09:30 AM:</b> Desk task lighting" + (" and silent air purification" if purifier else "") + " for focused development")
        timeline.append("• <b>06:00 PM:</b> Evening energy telemetry digest & printer maintenance")
        routine_action = "tomorrow_setup"

    else:  # today
        title = f"📋 <b>Daily Home & Focus Plan ({now.strftime('%A, %b %d')})</b>"
        if hour < 12:
            sprint = ", ".join(filter(None, ("Workstation powered" if workstation_w is not None else "", f"{light_name} set to daylight cool" if light else "")))
            if sprint:
                timeline.append(f"• <b>Morning Sprint:</b> {sprint}")
            if temp is not None or hum is not None:
                climate = "sensor offline" if "unavailable" in (temp, hum) else " | ".join(filter(None, (temp and f"{temp}°C", hum and f"{hum}% RH")))
                timeline.append(f"• <b>Climate Check:</b> {home_cfg.room} {climate}" + (f" (Purifier AQI: {aqi})" if aqi is not None else ""))
        elif hour < 18:
            if workstation_w is not None:
                timeline.append("• <b>Afternoon Deep Work:</b> Power telemetry active (Current draw: " + str(workstation_w) + "W)")
            timeline.append("• <b>Hydration & Posture:</b> Quick stretch and room ventilation check")
        else:
            if light:
                timeline.append(f"• <b>Evening Wind-Down:</b> Soft ambient illumination on the {light_name.lower()}")
            if purifier:
                timeline.append(f"• <b>Night Mode:</b> Transition {home_cfg.room.lower()} to silent air purification")

        if printer_gcode.lower() in ("running", "pause"):
            timeline.append(f"• <b>Active 3D Print:</b> <i>{printer_job}</i> at {printer_prog}% completion")

        routine_action = "execute_daily_plan"

    card_text = (
        f"{title}\n\n"
        + ("\n".join(timeline) or "Nothing to plan yet.") + "\n\n"
        + "<i>Select an action below to automate your environment:</i>"
    )

    inline_keyboard = {
        "inline_keyboard": [
            [
                {"text": "▶️ Execute", "callback_data": f"plan_exec_{routine_action}"},
                {"text": "⏰ Postpone", "callback_data": f"plan_postpone_{routine_action}"},
                {"text": "❌ Dismiss", "callback_data": "plan_dismiss"},
            ]
        ]
    }

    return {
        "text": card_text,
        "reply_markup": inline_keyboard,
        "action": routine_action,
    }
