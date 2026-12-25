"""
HomeBot Proactive Home Pulse & Care Daemon
Monitors state bus changes in the background and proactively reaches out
with one-line notices: late nights, prints, air quality, sensors.
Includes smart cooldowns to prevent spamming.
"""

import asyncio
import html
import json
import logging
import os
import time
from datetime import datetime
from zoneinfo import ZoneInfo
from typing import Dict, Any, Optional

from core import roles
from core.state_bus import state_bus
from core.telegram_bot import send_telegram_notification
from core.personas import get_home_config, home_tz


logger = logging.getLogger("homebot.proactive")

# Cooldown tracking: {event_name: timestamp}
_LAST_EVENT_TIMESTAMPS: Dict[str, float] = {}
_LAST_PRINTER_STATE: Optional[str] = None
_WORKSTATION_LATE_NIGHT_COUNT: int = 0
_MONITOR_TASK: Optional[asyncio.Task] = None
_RUNNING: bool = False

# Sensor health. A problem must last this long before it is reported, so one failed
# poll or a sensor at the edge of radio range stays quiet.
_SENSOR_HOLD_SECONDS = {"unavailable": 30 * 60, "stale": 0, None: 10 * 60}
# Temperature and humidity only. The longest real flat run seen on the purifier's
# whole-number readings was about 17 hours.
_STALE_SECONDS = 48 * 3600
_NOT_POLLED_SECONDS = 10 * 60      # a plugin that stops answering leaves the last value behind
_OBSERVATION_GAP_SECONDS = 3600    # after this long not watching, restart the timers
_QUIET_HOURS = (23, 8)             # local time; alerts wait until morning
_SENSOR_STATE_FILE = os.path.join(
    os.getenv("DATA_DIR", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")),
    "sensor_alerts.json",
)


def _get_tz() -> ZoneInfo:
    return home_tz()


def _is_cooldown_expired(event_key: str, cooldown_seconds: float) -> bool:
    now = time.time()
    last = _LAST_EVENT_TIMESTAMPS.get(event_key, 0)
    return (now - last) >= cooldown_seconds


def _mark_event_sent(event_key: str) -> None:
    _LAST_EVENT_TIMESTAMPS[event_key] = time.time()


async def check_late_night_desk_work():
    """Check if the user is working late past 1 AM and send a care reminder."""
    global _WORKSTATION_LATE_NIGHT_COUNT
    home_cfg = get_home_config()
    now = datetime.now(_get_tz())
    
    # Active between 1:00 AM and 5:00 AM
    if now.hour in (1, 2, 3, 4):
        p_entity = home_cfg.get_entity("workstation_power")
        s_entity = home_cfg.get_entity("workstation_switch")

        p_state = state_bus.get_state(p_entity)
        s_state = state_bus.get_state(s_entity)
        
        power = 0.0
        if p_state and p_state.get("state") not in (None, "unknown", "--"):
            try:
                power = float(p_state["state"])
            except ValueError:
                power = 0.0
                
        is_on = s_state and s_state.get("state") == "on"

        if is_on and power > 60.0:
            _WORKSTATION_LATE_NIGHT_COUNT += 1
            # Trigger after being active for multiple checks (~30-45 mins)
            if _WORKSTATION_LATE_NIGHT_COUNT >= 2:
                if _is_cooldown_expired("late_night_desk", 6 * 3600):  # 6-hour cooldown
                    msg = f"🌙 It's {now.strftime('%I:%M %p').lstrip('0')} and your workstation is still on."
                    logger.info("Triggering proactive late-night desk check-in")
                    await send_telegram_notification(msg)
                    _mark_event_sent("late_night_desk")
        else:
            _WORKSTATION_LATE_NIGHT_COUNT = max(0, _WORKSTATION_LATE_NIGHT_COUNT - 1)
    else:
        _WORKSTATION_LATE_NIGHT_COUNT = 0


async def check_bambu_printer_milestones():
    """Monitor 3D printer state transitions."""
    global _LAST_PRINTER_STATE
    home_cfg = get_home_config()
    printer_entity = home_cfg.get_entity("printer_status")
    p_obj = state_bus.get_state(printer_entity)
    if not p_obj:
        return

    raw_state = str(p_obj.get("attributes", {}).get("gcode_state", p_obj.get("state", "offline"))).upper()
    job_name = p_obj.get("attributes", {}).get("subtask_name", "3D Print")
    
    if _LAST_PRINTER_STATE is not None and _LAST_PRINTER_STATE != raw_state:
        logger.info("Printer state transition: %s -> %s (job: %s)", _LAST_PRINTER_STATE, raw_state, job_name)
        # 1. Print Completed
        if _LAST_PRINTER_STATE in ("RUNNING", "PREPARE") and raw_state in ("FINISH", "SUCCESS"):
            if _is_cooldown_expired("print_finish", 300):
                msg = f"🎉 Print finished: {html.escape(str(job_name or '3D print'))}"
                await send_telegram_notification(msg)
                _mark_event_sent("print_finish")

        # 2. Print Paused / Error
        elif _LAST_PRINTER_STATE == "RUNNING" and raw_state in ("PAUSE", "FAILED"):
            if _is_cooldown_expired("print_paused", 600):
                msg = f"⚠️ Print {'failed' if raw_state == 'FAILED' else 'paused'}: {html.escape(str(job_name or '3D print'))}"
                await send_telegram_notification(msg)
                _mark_event_sent("print_paused")

    _LAST_PRINTER_STATE = raw_state


async def check_air_quality_guardian():
    """Monitor PM2.5 and notify if air quality worsens."""
    home_cfg = get_home_config()
    aqi_entity = home_cfg.get_entity("air_purifier_pm25")
    pm_state = state_bus.get_state(aqi_entity)
    if not pm_state:
        return

    try:
        pm25 = float(pm_state.get("state", 0))
    except ValueError:
        return

    if pm25 >= 50.0:
        if _is_cooldown_expired("air_quality_spike", 4 * 3600):  # 4-hour cooldown
            air = state_bus.get_state(roles.get("air_purifier")) or {}
            doing = (air.get("attributes") or {}).get("mode") if air.get("state") == "on" else air.get("state")
            msg = f"💨 Fine dust is high: {int(pm25)}" + (f". Purifier: {html.escape(str(doing))}" if doing else "")
            await send_telegram_notification(msg)
            _mark_event_sent("air_quality_spike")


def _watched_sensors():
    """(entity_id, label, check_staleness). Door and motion may rightly stay unchanged."""
    motion = roles.sensor("motion")
    where = roles.title(motion).replace("Sensor", "").replace("Motion", "").strip()
    return [(eid, label, stale) for eid, label, stale in (
        (roles.sensor("room_temperature"), "Room temperature", True),
        (roles.sensor("room_humidity"), "Room humidity", True),
        (roles.sensor("air_purifier_temperature"), "Air purifier temperature", True),
        (roles.sensor("air_purifier_humidity"), "Air purifier humidity", True),
        (roles.sensor("room_door"), "Room door", False),
        (motion, f"{where} motion".strip().capitalize(), False),
    ) if eid]


def _load_sensor_state() -> Dict[str, Any]:
    try:
        with open(_SENSOR_STATE_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except Exception as e:
        logger.warning("Could not read %s: %s", _SENSOR_STATE_FILE, e)
        return {}


def _save_sensor_state(data: Dict[str, Any]) -> None:
    try:
        os.makedirs(os.path.dirname(_SENSOR_STATE_FILE), exist_ok=True)
        tmp = _SENSOR_STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1)
        os.replace(tmp, _SENSOR_STATE_FILE)
    except Exception as e:
        logger.warning("Could not save %s: %s", _SENSOR_STATE_FILE, e)


def _observe_sensor(rec: Dict[str, Any], obj: Optional[Dict[str, Any]], stale_check: bool, now: float) -> Optional[str]:
    """Update one sensor's record and return its condition now: "unavailable", "stale" or None."""
    if now - rec.get("seen", now) > _OBSERVATION_GAP_SECONDS:
        for key in ("pending", "since", "value", "changed"):
            rec.pop(key, None)
    rec["seen"] = now

    value = str(obj.get("state")) if obj else None
    bad = value in (None, "unavailable", "unknown")
    if not bad and obj.get("last_updated"):
        bad = now - datetime.fromisoformat(obj["last_updated"]).timestamp() > _NOT_POLLED_SECONDS
    if bad:
        # After a real outage the old value says nothing about staleness.
        if now - rec.get("since", now) >= _SENSOR_HOLD_SECONDS["unavailable"]:
            rec.pop("value", None)
        return "unavailable"

    if rec.get("value") != value:
        rec["value"], rec["changed"] = value, now
    if stale_check and now - rec["changed"] >= _STALE_SECONDS:
        return "stale"
    return None


async def check_sensor_health() -> None:
    """One message when a watched sensor stops giving readings, one when it recovers."""
    now = time.time()
    state = _load_sensor_state()
    due = []    # (entity_id, condition, line)

    for entity_id, label, stale_check in _watched_sensors():
        obj = state_bus.get_state(entity_id)
        if obj is None and entity_id not in state:
            continue    # never seen: not set up in this home, or not polled yet
        rec = state.setdefault(entity_id, {})
        condition = _observe_sensor(rec, obj, stale_check, now)

        if condition == rec.get("alerted"):
            rec.pop("pending", None)
            rec.pop("since", None)
            continue
        if "since" not in rec or rec.get("pending") != condition:
            rec["pending"], rec["since"] = condition, now
        if now - rec["since"] < _SENSOR_HOLD_SECONDS[condition]:
            continue

        name = html.escape(label)
        if condition == "unavailable":
            line = f"⚠️ {name} is unavailable."
        elif condition == "stale":
            line = f"⚠️ {name} has read {html.escape(rec['value'])} for {_STALE_SECONDS // 3600} hours."
        else:
            line = f"✅ {name} is reporting again."
        due.append((entity_id, condition, line))

    hour = datetime.now(_get_tz()).hour
    quiet = hour >= _QUIET_HOURS[0] or hour < _QUIET_HOURS[1]
    if due and not quiet:
        message = "\n".join(line for _, _, line in due)
        if await send_telegram_notification(message):
            for entity_id, condition, _ in due:
                state[entity_id]["alerted"] = condition
                state[entity_id].pop("pending", None)
                state[entity_id].pop("since", None)

    _save_sensor_state(state)


async def proactive_monitor_loop():
    """Background monitoring loop running every 60 seconds."""
    logger.info("Starting HomeBot Proactive Home Pulse Daemon...")
    # Initial warmup delay so all hardware plugins initialize first
    await asyncio.sleep(15.0)

    while _RUNNING:
        try:
            await check_late_night_desk_work()
            await check_bambu_printer_milestones()
            await check_air_quality_guardian()
            await check_sensor_health()
        except Exception as e:
            logger.error("Error in proactive monitor pulse: %s", e, exc_info=True)

        await asyncio.sleep(60.0)


def start_proactive_monitor() -> asyncio.Task:
    global _MONITOR_TASK, _RUNNING
    if not _RUNNING:
        _RUNNING = True
        _MONITOR_TASK = asyncio.create_task(proactive_monitor_loop())
        logger.info("Proactive Monitor task spawned.")
    return _MONITOR_TASK


def stop_proactive_monitor():
    global _RUNNING, _MONITOR_TASK
    _RUNNING = False
    if _MONITOR_TASK and not _MONITOR_TASK.done():
        _MONITOR_TASK.cancel()
        logger.info("Proactive Monitor task cancelled.")
