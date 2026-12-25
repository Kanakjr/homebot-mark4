"""
HomeBot Local Tapo Plugin
Direct LAN communication with Tapo Plugs (P110), Bulbs (L530), Hub (H100 + T310/T100/T110/S200B),
and a room camera (C220) via KLAP & RTSP with 0% cloud dependencies.
"""

import os
import asyncio
import colorsys
import logging
import subprocess
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import quote
from kasa import Device, DeviceConfig, Credentials, DeviceConnectionParameters, DeviceEncryptionType, DeviceFamily, DeviceType, Module
from core.colours import light_params
from core import protected
from core.personas import get_home_config
from core.plugin_base import BasePlugin

logger = logging.getLogger("homebot.plugin.tapo")

FAMILY_MAP = {}


class TapoPlugin(BasePlugin):
    id = "lan_tapo"
    name = "Tapo LAN Controller"
    description = "Direct LAN control for Tapo smart plugs, bulbs, sensors, and cameras"
    version = "2.0.0"
    icon = "zap"
    poll_interval = 10  # Poll energy & sensors every 10 seconds

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.username = self.config.get("username") or os.getenv("TAPO_USERNAME", "")
        self.password = self.config.get("password") or os.getenv("TAPO_PASSWORD", "")
        self.creds = Credentials(self.username, self.password) if self.username and self.password else None
        
        config_ips = self.config.get("devices") or self.config.get("ips")
        if config_ips and isinstance(config_ips, list):
            self.known_ips = config_ips
        else:
            env_ips = os.getenv("TAPO_DEVICES", "")
            self.known_ips = [ip.strip() for ip in env_ips.split(",") if ip.strip()]

        self.device_types = self.config.get("device_types", {})
        self.camera_ip = self.config.get("camera_ip") or os.getenv("TAPO_CAMERA_IP", "")
        self.camera = "room" if self.camera_ip else ""
        self._devices: Dict[str, Any] = {}
        self._door_task: Optional[asyncio.Task] = None
        self._last_snapshot_path = "/tmp/tapo_camera_latest.jpg"

    @property
    def rtsp_url(self) -> str:
        if not self.camera_ip or not self.username or not self.password:
            return ""
        u = quote(self.username, safe="")
        p = quote(self.password, safe="")
        return f"rtsp://{u}:{p}@{self.camera_ip}:554/stream2"

    async def setup(self) -> bool:
        """Connect directly to Tapo devices via unicast KLAP without broadcast."""
        if not self.creds or not self.known_ips:
            logger.info("Tapo credentials or devices not configured; skipping Tapo LAN Plugin.")
            return False

        logger.info("Initializing Tapo LAN Plugin...")
        for ip in self.known_ips:
            try:
                fam = self.device_types.get(ip, DeviceFamily.SmartTapoPlug)
                conn_params = DeviceConnectionParameters(device_family=fam, encryption_type=DeviceEncryptionType.Klap)
                cfg = DeviceConfig(host=ip, credentials=self.creds, connection_type=conn_params)
                dev = await asyncio.wait_for(Device.connect(config=cfg), timeout=3.0)
                self._devices[ip] = dev
                eid_prefix = dev.alias.strip().lower().replace(" ", "_").replace("-", "_")
                    
                dtype = dev.device_type.name.lower()
                if dtype == "hub" or len(getattr(dev, "children", [])) > 0:
                    self.register_entity(
                        entity_id=f"hub.{eid_prefix}",
                        name=dev.alias.strip(),
                        domain="hub",
                        state="online",
                        attributes={"model": dev.model, "ip": ip, "mac": dev.mac}
                    )
                    # Register child sensors
                    for child in dev.children:
                        await child.update()
                        cid_name = child.alias.strip().lower().replace(" ", "_")
                        if "TemperatureSensor" in child.modules:
                            self.register_entity(
                                entity_id=f"sensor.{cid_name}_temperature",
                                name=f"{child.alias.strip()} Temperature",
                                domain="sensor",
                                state=str(child.modules["TemperatureSensor"].temperature),
                                attributes={"unit_of_measurement": "°C", "parent_hub": ip, "model": child.model}
                            )
                        if "HumiditySensor" in child.modules:
                            self.register_entity(
                                entity_id=f"sensor.{cid_name}_humidity",
                                name=f"{child.alias.strip()} Humidity",
                                domain="sensor",
                                state=str(child.modules["HumiditySensor"].humidity),
                                attributes={"unit_of_measurement": "%", "parent_hub": ip, "model": child.model}
                            )
                        if "ContactSensor" in child.modules:
                            is_open = getattr(child.modules["ContactSensor"], "is_open", False)
                            self.register_entity(
                                entity_id=f"binary_sensor.{cid_name}",
                                name=child.alias.strip(),
                                domain="binary_sensor",
                                state="open" if is_open else "closed",
                                attributes={"device_class": "door", "model": child.model}
                            )
                        if "MotionSensor" in child.modules:
                            is_motion = getattr(child.modules["MotionSensor"], "motion_detected", False)
                            self.register_entity(
                                entity_id=f"binary_sensor.{cid_name}",
                                name=child.alias.strip(),
                                domain="binary_sensor",
                                state="on" if is_motion else "off",
                                attributes={"device_class": "motion", "model": child.model}
                            )
                elif dtype in ("bulb", "light_strip", "light"):
                    self.register_entity(
                        entity_id=f"light.{eid_prefix}",
                        name=dev.alias.strip(),
                        domain="light",
                        state="on" if dev.is_on else "off",
                        attributes={
                            "brightness": dev.brightness,
                            "color_temp": getattr(dev, "color_temp", None),
                            "rgb_color": _colour_shown(dev),
                            "model": dev.model,
                            "ip": ip,
                        }
                    )
                else:  # Smart plug / switch
                    attrs = {"model": dev.model, "ip": ip}
                    if dev.has_emeter:
                        energy_mod = dev.modules.get("Energy")
                        power = getattr(energy_mod, "current_consumption", None) if energy_mod else None
                        if power is not None:
                            attrs["current_consumption"] = power
                            attrs["power"] = power
                    self.register_entity(
                        entity_id=f"switch.{eid_prefix}",
                        name=dev.alias.strip(),
                        domain="switch",
                        state="on" if dev.is_on else "off",
                        attributes=attrs
                    )
            except Exception as e:
                logger.warning("Could not connect to Tapo device at %s: %s", ip, e)

        if self.camera_ip:  # the room camera: one name in every home
            self.register_entity(
                entity_id="camera.bedroom_camera",
                name=f"{get_home_config().room} Camera",
                domain="camera",
                state="idle",
                attributes={
                    "model": "C220",
                    "ip": self.camera_ip,
                    "stream_url": "/api/cameras/camera.bedroom_camera/stream",
                    "snapshot_url": "/api/cameras/camera.bedroom_camera/snapshot"
                }
            )
        if self._door_task is None or self._door_task.done():
            self._door_task = asyncio.create_task(self._watch_doors())
        return True

    async def _watch_doors(self) -> None:
        """Ask the door sensors alone every second: the full round takes ten, too slow to greet someone coming in."""
        from core.state_bus import state_bus
        seen: Dict[str, bool] = {}
        while True:
            await asyncio.sleep(1)
            for dev in list(self._devices.values()):
                for child in getattr(dev, "children", []) or []:
                    if "ContactSensor" not in child.modules:
                        continue
                    try:
                        await asyncio.wait_for(child.update(), 4)
                        if not _online(child):
                            continue
                        is_open = bool(child.modules["ContactSensor"].is_open)
                    except Exception as e:
                        logger.debug("Door sensor did not answer: %s", type(e).__name__)
                        await asyncio.sleep(5)
                        continue
                    eid = f"binary_sensor.{child.alias.strip().lower().replace(' ', '_')}"
                    if seen.get(eid, is_open) != is_open:
                        await state_bus.set_state(eid, "on" if is_open else "off", attributes={"open": is_open, "available": True})
                    seen[eid] = is_open

    async def teardown(self) -> None:
        if self._door_task:
            self._door_task.cancel()

    async def poll(self) -> List[Dict[str, Any]]:
        """Poll telemetry from all Tapo plugs, bulbs, and sensors."""
        updates: List[Dict[str, Any]] = []
        for ip, dev in list(self._devices.items()):
            try:
                await dev.update()
                eid_prefix = dev.alias.strip().lower().replace(" ", "_").replace("-", "_")

                dtype = dev.device_type.name.lower()
                if dtype == "hub" or len(getattr(dev, "children", [])) > 0:
                    for child in dev.children:
                        cid_name = child.alias.strip().lower().replace(" ", "_")
                        try:
                            await child.update()
                            online = _online(child)
                        except Exception as e:
                            logger.debug("Tapo sensor %s error: %s", cid_name, e)
                            online = False
                        if not online:
                            updates.extend(_unavailable(child, cid_name))
                            continue
                        if "TemperatureSensor" in child.modules:
                            temp = child.modules["TemperatureSensor"].temperature
                            if temp is not None:
                                updates.append({
                                    "entity_id": f"sensor.{cid_name}_temperature",
                                    "metric_name": "temperature",
                                    "value": float(temp),
                                    "unit": "°C",
                                    "attributes": {"model": child.model, "temperature": float(temp), "available": True, "state": None}
                                })
                        if "HumiditySensor" in child.modules:
                            hum = child.modules["HumiditySensor"].humidity
                            if hum is not None:
                                updates.append({
                                    "entity_id": f"sensor.{cid_name}_humidity",
                                    "metric_name": "humidity",
                                    "value": float(hum),
                                    "unit": "%",
                                    "attributes": {"model": child.model, "humidity": float(hum), "available": True, "state": None}
                                })
                        if "ContactSensor" in child.modules:
                            is_open = getattr(child.modules["ContactSensor"], "is_open", False)
                            updates.append({
                                "entity_id": f"binary_sensor.{cid_name}",
                                "metric_name": "state",
                                "value": 1.0 if is_open else 0.0,
                                "unit": None,
                                "attributes": {"open": is_open, "available": True, "state": None}
                            })
                        if "MotionSensor" in child.modules:
                            is_motion = getattr(child.modules["MotionSensor"], "motion_detected", False)
                            updates.append({
                                "entity_id": f"binary_sensor.{cid_name}",
                                "metric_name": "motion",
                                "value": 1.0 if is_motion else 0.0,
                                "unit": None,
                                "attributes": {"motion_detected": is_motion, "available": True, "state": None}
                            })
                elif dtype in ("bulb", "light_strip", "light"):
                    updates.append({
                        "entity_id": f"light.{eid_prefix}",
                        "metric_name": "state",
                        "value": 1.0 if dev.is_on else 0.0,
                        "unit": None,
                        "attributes": {
                            "brightness": dev.brightness,
                            "color_temp": getattr(dev, "color_temp", None),
                            "rgb_color": _colour_shown(dev),
                            "is_on": dev.is_on
                        }
                    })
                else:  # Smart plug
                    attrs = {"is_on": dev.is_on}
                    if dev.has_emeter:
                        energy_mod = dev.modules.get("Energy")
                        power = getattr(energy_mod, "current_consumption", None) if energy_mod else None
                        if power is not None:
                            attrs["current_consumption"] = float(power)
                            attrs["power"] = float(power)
                            updates.append({
                                "entity_id": f"sensor.{eid_prefix}_power",
                                "metric_name": "power",
                                "value": float(power),
                                "unit": "W",
                                "attributes": {"power": float(power)}
                            })
                    updates.append({
                        "entity_id": f"switch.{eid_prefix}",
                        "metric_name": "state",
                        "value": 1.0 if dev.is_on else 0.0,
                        "unit": None,
                        "attributes": attrs
                    })
            except Exception as e:
                logger.debug("Tapo poll error for %s: %s", ip, e)
        return updates

    async def handle_action(self, entity_id: str, action: str, params: Optional[Dict[str, Any]] = None) -> Any:
        """Handle hardware actions (toggle, on, off, set_brightness)."""
        params = params or {}
        # Find device
        for ip, dev in self._devices.items():
            eid_prefix = dev.alias.strip().lower().replace(" ", "_").replace("-", "_")
            if entity_id in (f"switch.{eid_prefix}", f"light.{eid_prefix}"):
                # by what it really is: a plug must not pass as "light.<name>"
                protected.check(f"{'light' if dev.is_bulb or dev.is_light_strip else 'switch'}.{eid_prefix}", action)
                if action in ("toggle", "switch.toggle", "light.toggle"):
                    was_on = dev.is_on
                    await (dev.turn_off() if was_on else dev.turn_on())
                    return await _confirm(dev, not was_on)
                elif action in ("turn_on", "switch.turn_on", "light.turn_on"):
                    await dev.turn_on()
                    lamp = dev.modules.get(Module.Light) if (dev.is_bulb or dev.is_light_strip) else None
                    b = params.get("brightness")
                    percent = None if b is None else max(1, min(100, round((int(b) / 255) * 100) if int(b) > 100 else int(b)))
                    rgb = params.get("rgb") or params.get("rgb_color")
                    kelvin = params.get("color_temp") or params.get("color_temp_kelvin")
                    hue = None
                    if (rgb or kelvin or percent) and lamp is None:
                        raise ValueError(f"{entity_id} cannot change colour or brightness")
                    if rgb:
                        h, sat, _ = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
                        hue = round(h * 360)
                        await lamp.set_hsv(hue, round(sat * 100), percent or dev.brightness or 80)
                    elif kelvin:
                        await lamp.set_color_temp(max(2500, min(6500, int(kelvin))))
                    if percent and not rgb:
                        await dev.set_brightness(percent)
                    result = await _confirm(dev, True)
                    if hue is not None and abs((lamp.hsv.hue - hue + 180) % 360 - 180) > 10:
                        raise RuntimeError(f"{entity_id} did not change colour")
                    if kelvin and not rgb and abs((lamp.color_temp or 0) - max(2500, min(6500, int(kelvin)))) > 200:
                        raise RuntimeError(f"{entity_id} did not change to that white")
                    return result
                elif action in ("turn_off", "switch.turn_off", "light.turn_off"):
                    await dev.turn_off()
                    return await _confirm(dev, False)
                elif action == "set_brightness" and (dev.is_bulb or dev.is_light_strip):
                    b = int(params.get("brightness", 100))
                    b_val = round((b / 255) * 100) if b > 100 else b
                    try:
                        await dev.set_brightness(max(1, min(100, b_val)))
                    except Exception as be:
                        logger.debug("Tapo set_brightness error: %s", be)
                    return {"brightness": b_val}

        if entity_id == "camera.bedroom_camera":
            if action == "snapshot":
                return await self.capture_snapshot()

        raise ValueError(f"Action '{action}' not supported for entity {entity_id}")

    async def capture_snapshot(self) -> str:
        """Capture a fresh JPEG snapshot directly from the camera via FFmpeg."""
        cmd = [
            "ffmpeg", "-rtsp_transport", "tcp", "-y",
            "-i", self.rtsp_url,
            "-vframes", "1",
            self._last_snapshot_path
        ]
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL
        )
        await proc.wait()
        return self._last_snapshot_path

    async def camera_jpeg(self) -> Optional[bytes]:
        try:
            with open(await self.capture_snapshot(), "rb") as f:
                return f.read() or None
        except Exception as e:
            logger.debug("Tapo camera picture failed: %s", e)
            return None

    def get_tools(self) -> List[Callable]:
        """Expose typed tools for AI agent."""
        plugin = self

        async def control_tapo_device(device_name: str, action: str, brightness: Optional[int] = None, color: Optional[str] = None) -> str:
            """
            Turn on, turn off, or toggle a Tapo plug or light bulb.
            device_name: e.g. 'workstation', 'desk', 'bedside'
            action: 'turn_on', 'turn_off', 'toggle'
            brightness: optional 1-100 for dimmable lights
            color: optional, lights only: red, green, blue, yellow, orange, purple, pink, cyan, white, warm white, cool white
            """
            norm = device_name.lower().strip()

            for ip, dev in plugin._devices.items():
                if norm in dev.alias.lower():
                    prefix = "light" if (dev.is_bulb or dev.is_light_strip) else "switch"
                    eid = f"{prefix}.{dev.alias.strip().lower().replace(' ', '_').replace('-', '_')}"
                    p = {"brightness": brightness} if brightness else {}
                    try:
                        protected.check(eid, action)
                    except PermissionError as e:
                        logger.warning("AI command blocked for %s: %s", eid, e)
                        return f"REFUSED, {dev.alias} was not changed: {e}"
                    try:
                        if color:
                            p.update(light_params(color))
                        res = await plugin.handle_action(eid, action, p)
                    except Exception as e:
                        return f"FAILED, {dev.alias} was not changed as asked: {e}"
                    return f"Successfully executed {action} on {dev.alias}: {res}"
            return f"Device '{device_name}' not found among active Tapo devices."

        async def get_tapo_sensor_readings() -> Dict[str, Any]:
            """
            Read the room sensors on the Tapo hub: whether the door or window is open or closed,
            whether motion was detected, and the room temperature and humidity.
            """
            readings = {}
            for ip, dev in plugin._devices.items():
                if dev.device_type == DeviceType.Hub:
                    for child in dev.children:
                        cname = child.alias.strip()
                        r = {}
                        if not _online(child):
                            readings[cname] = {"unavailable": "sensor is offline (flat battery or out of range); no current reading"}
                            continue
                        if "TemperatureSensor" in child.modules:
                            r["temperature"] = f"{child.modules['TemperatureSensor'].temperature} °C"
                        if "HumiditySensor" in child.modules:
                            r["humidity"] = f"{child.modules['HumiditySensor'].humidity} %"
                        if "ContactSensor" in child.modules:
                            r["door_open"] = getattr(child.modules["ContactSensor"], "is_open", False)
                        if "MotionSensor" in child.modules:
                            r["motion_detected"] = getattr(child.modules["MotionSensor"], "motion_detected", False)
                        readings[cname] = r
            return readings

        async def get_energy_readings() -> Dict[str, Any]:
            """
            Get the real-time electrical power consumption (watts) for smart plugs (workstation, desk).
            """
            results = {}
            for ip, dev in plugin._devices.items():
                if dev.has_emeter:
                    energy_mod = dev.modules.get("Energy")
                    power = getattr(energy_mod, "current_consumption", None) if energy_mod else None
                    results[dev.alias.strip()] = {
                        "power_watts": round(float(power), 1) if power is not None else 0.0,
                        "is_on": dev.is_on
                    }
            return results

        return [control_tapo_device, get_tapo_sensor_readings, get_energy_readings]


def _online(child) -> bool:
    return child.sys_info.get("status", "online") == "online"


def _unavailable(child, cid_name: str) -> List[Dict[str, Any]]:
    """Mark an offline sensor's entities, and drop the last readings so nobody takes them as current."""
    kinds = {"TemperatureSensor": (f"sensor.{cid_name}_temperature", "temperature"),
             "HumiditySensor": (f"sensor.{cid_name}_humidity", "humidity"),
             "ContactSensor": (f"binary_sensor.{cid_name}", "open"),
             "MotionSensor": (f"binary_sensor.{cid_name}", "motion_detected")}
    return [{"entity_id": eid, "metric_name": "availability", "value": None, "state": "unavailable",
             "attributes": {"available": False, key: None, "state": "unavailable"}}
            for module, (eid, key) in kinds.items() if module in child.modules]


def _colour_shown(dev) -> Optional[List[int]]:
    """The colour a lamp shows at full strength, or None while it shows a white."""
    lamp = dev.modules.get(Module.Light)
    if lamp is None or getattr(dev, "color_temp", None):
        return None
    try:
        hue, saturation = lamp.hsv[0], lamp.hsv[1]
    except Exception:       # a lamp without colours
        return None
    return [round(c * 255) for c in colorsys.hsv_to_rgb(hue / 360, saturation / 100, 1)]


async def _confirm(dev, on: bool) -> Dict[str, Any]:
    """Re-read the device after an action: success is what it reports, not what was sent."""
    await dev.update()
    if dev.is_on != on:
        raise RuntimeError(f"{dev.alias} is still {'on' if dev.is_on else 'off'}")
    return {"is_on": on, "confirmed": True}
