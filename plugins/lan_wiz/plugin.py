"""
HomeBot WiZ Local Plugin
Direct UDP unicast control for WiZ RGBW/tunable smart lights and WiZ smart sockets via pywizlight.
"""

import os
import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple
from pywizlight import wizlight, PilotBuilder
from pywizlight.bulblibrary import BulbClass
from core import protected
from core.plugin_base import BasePlugin

from core.colours import light_params
logger = logging.getLogger("homebot.plugin.wiz")


@dataclass
class _WizDeviceEntry:
    entity_id: str
    name: str
    host: str
    domain: str  # "light" or "switch"
    configured_domain: Optional[str] = None
    device: Optional[wizlight] = None
    hw_model: str = ""
    mac: str = ""
    kelvin_range: Optional[Tuple[int, int]] = None
    supports_brightness: bool = False
    supports_color_temp: bool = False
    supports_rgb: bool = False


class WizPlugin(BasePlugin):
    id = "lan_wiz"
    name = "WiZ Smart Devices"
    description = "Direct local UDP control for WiZ smart lights and smart sockets"
    version = "2.1.0"
    icon = "sun"
    poll_interval = 15

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self._entries: Dict[str, _WizDeviceEntry] = {}
        for entry in self._parse_config_entries():
            self._entries[entry.entity_id] = entry

        # Backward compatibility for any caller inspecting self.light_ip / self.light
        first_light = next(
            (e for e in self._entries.values() if e.domain == "light"),
            next(iter(self._entries.values()), None),
        )
        self.light_ip = first_light.host if first_light else ""
        self.light: Optional[wizlight] = None

    def _parse_config_entries(self) -> List[_WizDeviceEntry]:
        devices_cfg = self.config.get("devices")
        entries: List[_WizDeviceEntry] = []

        if isinstance(devices_cfg, list) and devices_cfg:
            for item in devices_cfg:
                if isinstance(item, str):
                    host = item.strip()
                    if not host:
                        continue
                    slug = host.replace(".", "_")
                    entries.append(
                        _WizDeviceEntry(
                            entity_id=f"light.wiz_{slug}",
                            name=f"WiZ {host}",
                            host=host,
                            domain="light",
                            configured_domain=None,
                        )
                    )
                elif isinstance(item, dict):
                    host = str(item.get("host") or "").strip()
                    if not host:
                        continue
                    raw_domain = item.get("domain")
                    configured_domain = str(raw_domain).strip().lower() if raw_domain else None
                    entity_id = str(item.get("entity_id") or "").strip()
                    name = str(item.get("name") or "").strip()

                    if entity_id and "." in entity_id:
                        eid_domain = entity_id.split(".", 1)[0].strip().lower()
                        domain = configured_domain or eid_domain
                    elif name:
                        domain = configured_domain or "light"
                        slug = name.lower().replace(" ", "_").replace("-", "_")
                        entity_id = f"{domain}.{slug}"
                    else:
                        domain = configured_domain or "light"
                        slug = host.replace(".", "_")
                        entity_id = f"{domain}.wiz_{slug}"

                    if not name:
                        name = entity_id.split(".", 1)[-1].replace("_", " ").title()

                    entries.append(
                        _WizDeviceEntry(
                            entity_id=entity_id,
                            name=name,
                            host=host,
                            domain=domain,
                            configured_domain=configured_domain,
                        )
                    )
            return entries

        # Legacy single-device config: host or WIZ_LIGHT_IP
        legacy_host = (self.config.get("host") or os.getenv("WIZ_LIGHT_IP", "")).strip()
        if legacy_host:
            entries.append(
                _WizDeviceEntry(
                    entity_id="light.table_lamp",
                    name="Table Lamp",
                    host=legacy_host,
                    domain="light",
                    configured_domain=None,
                )
            )
        return entries

    @staticmethod
    def _extract_pilot(dev: wizlight):
        return dev.state[0] if isinstance(dev.state, list) else dev.state

    async def _connect_entry(self, entry: _WizDeviceEntry) -> bool:
        """Connect to a single WiZ device, detect capabilities, and register its entity."""
        dev = wizlight(entry.host)
        try:
            await dev.updateState()
            bulb_type = None
            try:
                bulb_type = await dev.get_bulbtype()
            except Exception as bt_err:
                logger.debug("Could not read bulb type for %s (%s): %s", entry.entity_id, entry.host, bt_err)

            is_socket = entry.configured_domain == "switch" or (
                entry.configured_domain is None
                and bulb_type is not None
                and bulb_type.bulb_type == BulbClass.SOCKET
            )

            # Reconcile domain if auto-detected on a legacy/untyped entry
            if is_socket and entry.domain != "switch":
                old_id = entry.entity_id
                entry.domain = "switch"
                if old_id.startswith("light."):
                    slug = old_id.split(".", 1)[1]
                    if slug == "table_lamp" and not entry.configured_domain:
                        # Keep explicit legacy entity_id unchanged unless configured as switch
                        pass
                    else:
                        new_id = f"switch.{slug}"
                        entry.entity_id = new_id
                        if old_id in self._entries:
                            del self._entries[old_id]
                            self._entries[new_id] = entry

            entry.device = dev
            if entry.entity_id == "light.table_lamp" or (self.light is None and entry.domain == "light"):
                self.light = dev

            pilot = self._extract_pilot(dev)
            is_on = bool(pilot.get_state()) if pilot else False
            pilot_result = getattr(pilot, "pilotResult", {}) if pilot else {}
            entry.mac = str(pilot_result.get("mac") or "")

            if bulb_type is not None:
                entry.hw_model = str(bulb_type.name or "")
                feats = bulb_type.features
                if entry.domain == "switch":
                    entry.supports_brightness = False
                    entry.supports_color_temp = False
                    entry.supports_rgb = False
                else:
                    entry.supports_brightness = bool(feats.brightness)
                    entry.supports_color_temp = bool(feats.color_tmp)
                    entry.supports_rgb = bool(feats.color)
                    if bulb_type.kelvin_range is not None:
                        entry.kelvin_range = (
                            int(bulb_type.kelvin_range.min),
                            int(bulb_type.kelvin_range.max),
                        )
            elif entry.domain == "light":
                entry.supports_brightness = True
                entry.supports_color_temp = True
                entry.supports_rgb = True

            attrs = self._build_attributes(entry, pilot, is_on)
            self.register_entity(
                entity_id=entry.entity_id,
                name=entry.name,
                domain=entry.domain,
                state="on" if is_on else "off",
                attributes=attrs,
            )
            logger.info(
                "Registered WiZ %s %s (%s) at %s [hw=%s]",
                entry.domain,
                entry.name,
                entry.entity_id,
                entry.host,
                entry.hw_model or "unknown",
            )
            return True
        except Exception as e:
            logger.warning("Could not reach WiZ device %s (%s) at %s: %s", entry.name, entry.entity_id, entry.host, e)
            try:
                await dev.async_close()
            except Exception:
                pass
            return False

    def _build_attributes(self, entry: _WizDeviceEntry, pilot: Any, is_on: bool) -> Dict[str, Any]:
        attrs: Dict[str, Any] = {
            "friendly_name": entry.name,
            "is_on": is_on,
            "ip": entry.host,
        }
        if entry.mac:
            attrs["mac"] = entry.mac
        if entry.hw_model:
            attrs["hw_model"] = entry.hw_model

        if entry.domain == "switch":
            attrs["model"] = "WiZ Smart Socket"
            attrs["supported_features"] = []
            return attrs

        features: List[str] = []
        if entry.supports_brightness:
            features.append("brightness")
        if entry.supports_color_temp:
            features.append("color_temp")
        if entry.supports_rgb:
            features.append("rgb")

        attrs["model"] = "WiZ RGBW Tunable" if entry.supports_rgb else "WiZ Smart Light"
        attrs["supported_features"] = features
        if entry.kelvin_range:
            attrs["min_color_temp_kelvin"] = entry.kelvin_range[0]
            attrs["max_color_temp_kelvin"] = entry.kelvin_range[1]

        if pilot:
            brightness = pilot.get_brightness()
            colortemp = pilot.get_colortemp()
            rgb = pilot.get_rgb()
            if brightness is not None:
                attrs["brightness"] = int(brightness)
            # A lamp shows a white or a colour. The other one is sent as None, or its last value would stay on show.
            attrs["color_temp_kelvin"] = attrs["colortemp"] = int(colortemp) if colortemp else None
            attrs["rgb"] = attrs["rgb_color"] = None
            if not colortemp and isinstance(rgb, (list, tuple)) and len(rgb) == 3 and all(c is not None for c in rgb):
                rgb_list = [int(c) for c in rgb]
                attrs["rgb"] = rgb_list
                attrs["rgb_color"] = rgb_list
        return attrs

    async def setup(self) -> bool:
        """Connect to all configured WiZ lights and smart sockets on local UDP port 38899."""
        if not self._entries:
            logger.info("WiZ devices not configured; skipping WiZ Plugin.")
            return False

        logger.info("Initializing WiZ plugin for %d device(s)...", len(self._entries))
        connected = 0
        for entry in list(self._entries.values()):
            if await self._connect_entry(entry):
                connected += 1
        return connected > 0

    async def teardown(self) -> None:
        for entry in self._entries.values():
            if entry.device:
                try:
                    await entry.device.async_close()
                except Exception:
                    pass
                entry.device = None
        self.light = None

    async def poll(self) -> List[Dict[str, Any]]:
        """Poll all configured WiZ devices over UDP and retry any missing ones."""
        updates: List[Dict[str, Any]] = []
        for entry in list(self._entries.values()):
            if not entry.device:
                if await self._connect_entry(entry):
                    pilot = self._extract_pilot(entry.device)
                    is_on = bool(pilot.get_state()) if pilot else False
                    updates.append({
                        "entity_id": entry.entity_id,
                        "name": entry.name,
                        "metric_name": "state",
                        "value": 1.0 if is_on else 0.0,
                        "unit": None,
                        "attributes": self._build_attributes(entry, pilot, is_on),
                    })
                continue

            try:
                await entry.device.updateState()
                pilot = self._extract_pilot(entry.device)
                if pilot:
                    is_on = bool(pilot.get_state())
                    updates.append({
                        "entity_id": entry.entity_id,
                        "name": entry.name,
                        "metric_name": "state",
                        "value": 1.0 if is_on else 0.0,
                        "unit": None,
                        "attributes": self._build_attributes(entry, pilot, is_on),
                    })
            except Exception as e:
                logger.debug("WiZ polling error for %s (%s): %s", entry.entity_id, entry.host, e)
        return updates

    def _resolve_entry(self, entity_id: str) -> _WizDeviceEntry:
        entry = self._entries.get(entity_id)
        if not entry:
            raise ValueError(f"Unknown WiZ entity: {entity_id}")
        if not entry.device:
            raise RuntimeError(f"WiZ device '{entry.name}' ({entity_id}) not connected")
        return entry

    async def handle_action(self, entity_id: str, action: str, params: Optional[Dict[str, Any]] = None) -> Any:
        entry = self._resolve_entry(entity_id)
        # a socket set up by address alone is still called light.<name>
        for eid in (entry.entity_id, f"{entry.domain}.{entry.entity_id.split('.', 1)[-1]}"):
            protected.check(eid, action)
        dev = entry.device
        assert dev is not None
        params = params or {}
        act = action.strip().lower()

        if act in ("toggle", "light.toggle", "switch.toggle"):
            try:
                await dev.updateState()
            except Exception:
                pass
            pilot = self._extract_pilot(dev)
            is_on = bool(pilot.get_state()) if pilot else False
            if is_on:
                await dev.turn_off()
            else:
                await dev.turn_on()
            return {"is_on": not is_on}

        if act in ("turn_on", "light.turn_on", "switch.turn_on"):
            if entry.domain == "switch" or not entry.supports_brightness:
                await dev.turn_on()
                return {"is_on": True}

            pilot_kwargs: Dict[str, Any] = {}
            if "brightness" in params and params["brightness"] is not None:
                b = int(params["brightness"])
                pilot_kwargs["brightness"] = min(max(b, 1), 255)
            ct_raw = params.get("color_temp") or params.get("color_temp_kelvin")
            if ct_raw is not None and entry.supports_color_temp:
                ct = int(ct_raw)
                min_k, max_k = entry.kelvin_range or (2200, 6500)
                pilot_kwargs["colortemp"] = min(max(ct, min_k), max_k)
            rgb_raw = params.get("rgb") or params.get("rgb_color")
            if isinstance(rgb_raw, (list, tuple)) and len(rgb_raw) == 3 and entry.supports_rgb:
                pilot_kwargs["rgb"] = tuple(min(max(int(c), 0), 255) for c in rgb_raw)
                pilot_kwargs.pop("colortemp", None)     # a lamp takes one or the other

            builder = PilotBuilder(**pilot_kwargs) if pilot_kwargs else PilotBuilder()
            await dev.turn_on(builder)
            await dev.updateState()
            pilot = self._extract_pilot(dev)
            if not (pilot and pilot.get_state()):
                raise RuntimeError(f"{entity_id} did not turn on")
            if "rgb" in pilot_kwargs:
                # the library turns the grey part of a colour into white light, so compare with what was really sent
                got, want = pilot.get_rgb() or (None, None, None), [builder.pilot_params[c] for c in "rgb"]
                if None in got or any(abs(g - c) > 40 for g, c in zip(got, want)):
                    raise RuntimeError(f"{entity_id} did not change colour (reports {got})")
            if "colortemp" in pilot_kwargs:
                got_k = pilot.get_colortemp()
                if not got_k or abs(got_k - pilot_kwargs["colortemp"]) > 200:
                    raise RuntimeError(f"{entity_id} did not change to that white (reports {got_k})")
            return {"is_on": True, "confirmed": True, **params}

        if act in ("turn_off", "light.turn_off", "switch.turn_off"):
            await dev.turn_off()
            for wait in (0.0, 0.7):
                await asyncio.sleep(wait)
                await dev.updateState()
                pilot = self._extract_pilot(dev)
                if pilot and not pilot.get_state():
                    return {"is_on": False, "confirmed": True}
                await dev.turn_off()
            raise RuntimeError(f"{entity_id} did not turn off")

        raise ValueError(f"Action '{action}' not supported on {entity_id}")

    def get_tools(self) -> List[Callable]:
        plugin = self
        tools: List[Callable] = []

        if "light.table_lamp" in self._entries:
            async def control_table_lamp(action: str, brightness: Optional[int] = None, color_temp: Optional[int] = None, color: Optional[str] = None) -> str:
                """
                Control the WiZ Table Lamp.
                action: 'turn_on', 'turn_off', 'toggle'
                brightness: 1 to 255
                color_temp: 2200 (warm candle) to 6500 (cool daylight)
                color: optional: red, green, blue, yellow, orange, purple, pink, cyan, white, warm white, cool white
                """
                p: Dict[str, Any] = {}
                if brightness is not None:
                    p["brightness"] = brightness
                if color_temp is not None:
                    p["color_temp"] = color_temp
                try:
                    if color:
                        p.update(light_params(color))
                    res = await plugin.handle_action("light.table_lamp", action, p)
                except Exception as e:
                    return f"FAILED, the table lamp was not changed as asked: {e}"
                return f"WiZ Table Lamp action '{action}' executed: {res}"

            tools.append(control_table_lamp)

        if "switch.corner_lamp" in self._entries:
            async def control_corner_lamp(action: str) -> str:
                """
                Turn on, turn off, or toggle the WiZ Corner Lamp smart plug (on/off only, not dimmable).
                action: 'turn_on', 'turn_off', 'toggle'
                """
                try:
                    res = await plugin.handle_action("switch.corner_lamp", action)
                except Exception as e:
                    return f"FAILED, the corner lamp was not changed: {e}"
                return f"WiZ Corner Lamp action '{action}' executed: {res}"

            tools.append(control_corner_lamp)

        return tools
