"""
HomeBot Xiaomi MiOT Local Plugin
Direct LAN communication with Xiaomi Smart Air Purifier 4 (zhimi.airp.mb5) via MiOT protocol.
"""

import os
import asyncio
import logging
from typing import Any, Callable, Dict, List, Optional
from miio.integrations.airpurifier.zhimi.airpurifier_miot import AirPurifierMiot, OperationMode
from core.plugin_base import BasePlugin

logger = logging.getLogger("homebot.plugin.miio")


class XiaomiAirPurifierPlugin(BasePlugin):
    id = "lan_miio"
    name = "Xiaomi Air Purifier 4"
    description = "Direct MiOT protocol control for Xiaomi Smart Air Purifier 4"
    version = "2.0.0"
    icon = "wind"
    poll_interval = 15

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.ip = self.config.get("host") or os.getenv("MIIO_HOST", "")
        self.token = self.config.get("token") or os.getenv("MIIO_TOKEN", "")
        self.dev: Optional[AirPurifierMiot] = None
        self._io = asyncio.Lock()           # one question at a time: the client counts its messages

    async def _ask(self, call: Callable, *args: Any) -> Any:
        """python-miio waits on the network itself. In a thread, a purifier that does not answer holds up
        nothing else; on the event loop it stopped the whole server for seconds."""
        async with self._io:
            return await asyncio.to_thread(call, *args)

    async def setup(self) -> bool:
        """Initialize MiOT device client."""
        if not self.ip or not self.token:
            logger.info("Xiaomi Air Purifier host or token not configured; skipping MiIO Plugin.")
            return False

        logger.info("Initializing Xiaomi Air Purifier 4 at %s...", self.ip)
        try:
            self.dev = AirPurifierMiot(ip=self.ip, token=self.token)
            status = await self._ask(self.dev.status)
            
            self.register_entity(
                entity_id="fan.air_purifier",
                name="Xiaomi Smart Air Purifier 4",
                domain="fan",
                state="on" if status.is_on else "off",
                attributes={
                    "mode": status.mode.name if status.mode else "auto",
                    "temperature": status.temperature,
                    "humidity": status.humidity,
                    "pm25": status.aqi,
                    "aqi": status.aqi,
                    "filter_life_remaining": getattr(status, "filter_life_remaining", None),
                    "model": "zhimi.airp.mb5",
                    "ip": self.ip
                }
            )
            # Register environment sensors
            self.register_entity(
                entity_id="sensor.air_purifier_pm25",
                name="Air Purifier PM2.5",
                domain="sensor",
                state=str(status.aqi),
                attributes={"unit_of_measurement": "µg/m³", "device_class": "pm25"}
            )
            self.register_entity(
                entity_id="sensor.air_purifier_temperature",
                name="Air Purifier Temperature",
                domain="sensor",
                state=str(status.temperature),
                attributes={"unit_of_measurement": "°C", "device_class": "temperature"}
            )
            self.register_entity(
                entity_id="sensor.air_purifier_humidity",
                name="Air Purifier Humidity",
                domain="sensor",
                state=str(status.humidity),
                attributes={"unit_of_measurement": "%", "device_class": "humidity"}
            )
            return True
        except Exception as e:
            logger.warning("Could not connect to Xiaomi Air Purifier at %s: %s", self.ip, e)
            return False

    async def poll(self) -> List[Dict[str, Any]]:
        if not self.dev:
            return []
        try:
            status = await self._ask(self.dev.status)
            is_on = status.is_on
            temp = float(status.temperature) if status.temperature is not None else None
            hum = float(status.humidity) if status.humidity is not None else None
            aqi = float(status.aqi) if status.aqi is not None else None

            updates = [
                {
                    "entity_id": "fan.air_purifier",
                    "metric_name": "state",
                    "value": 1.0 if is_on else 0.0,
                    "unit": None,
                    "attributes": {
                        "is_on": is_on,
                        "mode": status.mode.name if status.mode else "auto",
                        "pm25": aqi,
                        "temperature": temp,
                        "humidity": hum,
                    }
                }
            ]
            if aqi is not None:
                updates.append({
                    "entity_id": "sensor.air_purifier_pm25",
                    "metric_name": "pm25",
                    "value": aqi,
                    "unit": "µg/m³",
                    "attributes": {"aqi": aqi}
                })
            if temp is not None:
                updates.append({
                    "entity_id": "sensor.air_purifier_temperature",
                    "metric_name": "temperature",
                    "value": temp,
                    "unit": "°C",
                    "attributes": {"temperature": temp}
                })
            if hum is not None:
                updates.append({
                    "entity_id": "sensor.air_purifier_humidity",
                    "metric_name": "humidity",
                    "value": hum,
                    "unit": "%",
                    "attributes": {"humidity": hum}
                })
            return updates
        except Exception as e:
            logger.debug("Error polling Xiaomi Air Purifier: %s", e)
        return []

    async def handle_action(self, entity_id: str, action: str, params: Optional[Dict[str, Any]] = None) -> Any:
        if not self.dev:
            raise RuntimeError("Xiaomi Air Purifier client not initialized")
        params = params or {}

        if action in ("toggle", "fan.toggle"):
            status = await self._ask(self.dev.status)
            if status.is_on:
                await self._ask(self.dev.off)
            else:
                await self._ask(self.dev.on)
            return {"is_on": not status.is_on}

        elif action in ("turn_on", "fan.turn_on"):
            await self._ask(self.dev.on)
            return {"is_on": True}

        elif action in ("turn_off", "fan.turn_off"):
            await self._ask(self.dev.off)
            return {"is_on": False}

        elif action == "set_mode":
            mode_str = params.get("mode", "auto").lower()
            if "auto" in mode_str:
                await self._ask(self.dev.set_mode, OperationMode.Auto)
            elif "silent" in mode_str or "sleep" in mode_str:
                await self._ask(self.dev.set_mode, OperationMode.Silent)
            elif "fan" in mode_str or "favorite" in mode_str:
                await self._ask(self.dev.set_mode, OperationMode.Favorite)
            return {"mode": mode_str}

        raise ValueError(f"Action '{action}' not supported on {entity_id}")

    def get_tools(self) -> List[Callable]:
        plugin = self

        async def control_air_purifier(action: str, mode: Optional[str] = None) -> str:
            """
            Turn on, turn off, or change mode of the Xiaomi Smart Air Purifier 4.
            action: 'turn_on', 'turn_off', 'toggle', 'set_mode'
            mode: 'auto', 'silent', 'favorite'
            """
            p = {"mode": mode} if mode else {}
            res = await plugin.handle_action("fan.air_purifier", action, p)
            return f"Xiaomi Air Purifier action '{action}' executed: {res}"

        async def get_indoor_air_quality() -> Dict[str, Any]:
            """
            Get the indoor air quality, PM2.5, temperature, and humidity from the air purifier.
            """
            if not plugin.dev:
                return {"error": "Air purifier not connected"}
            s = await plugin._ask(plugin.dev.status)
            return {
                "pm2_5_aqi": s.aqi,
                "temperature": f"{s.temperature} °C",
                "humidity": f"{s.humidity} %",
                "mode": s.mode.name if s.mode else "auto",
                "is_running": s.is_on
            }

        return [control_air_purifier, get_indoor_air_quality]
