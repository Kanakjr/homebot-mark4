"""
HomeBot Alexa Media Player Plugin
Direct integration for Amazon Echo and Alexa devices via alexapy.
Supports:
  - Spoken text-to-speech (TTS) notifications & announcements across Echo speakers
  - Volume control (0 - 100%)
  - Media playback controls (play, pause, stop, next, previous)
  - Music playback via Amazon Music, Spotify, TuneIn
  - Real-time entity states registered on StateBus
Completely decoupled from Home Assistant with offline session persistence in data/alexa/.
"""

import asyncio
import json
import logging
import os
import re
from typing import Any, Callable, Dict, List, Optional, Tuple

from alexapy import AlexaAPI, AlexaLogin
from core import timers
from core.plugin_base import BasePlugin

logger = logging.getLogger("homebot.plugin.alexa")

HOMEBOT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_DATA_DIR = os.path.join(HOMEBOT_ROOT, "data", "alexa")


class AlexaDeviceWrapper:
    """Wrapper exposing required properties for alexapy.AlexaAPI."""
    def __init__(self, raw: Dict[str, Any]):
        self.raw = raw
        self.device_serial_number = raw.get("serialNumber", "")
        self._device_type = raw.get("deviceType", "")
        self._device_family = raw.get("deviceFamily", "")
        self._cluster_members = raw.get("clusterMembers", [])
        self._locale = raw.get("locale", "en-US")
        self.account_name = raw.get("accountName", "Echo Device")
        self.online = raw.get("online", False)


class AlexaMediaPlugin(BasePlugin):
    id = "media_alexa"
    name = "Alexa Media Player"
    description = "Direct integration for Amazon Echo & Alexa devices (TTS, volume, media playback)"
    version = "2.0.0"
    icon = "speaker"
    poll_interval = 30

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.email = self.config.get("email") or os.getenv("ALEXA_EMAIL", "")
        self.url = self.config.get("url") or os.getenv("ALEXA_URL", "amazon.com")
        self.speaker = str(self.config.get("speaker") or os.getenv("ALEXA_SPEAKER", "")).strip().lower()
        self.data_dir = self.config.get("data_dir") or DEFAULT_DATA_DIR

        self._login: Optional[AlexaLogin] = None
        self._devices: Dict[str, AlexaDeviceWrapper] = {}
        self._apis: Dict[str, AlexaAPI] = {}
        self._entity_map: Dict[str, str] = {}
        self._device_states: Dict[str, Dict[str, Any]] = {}

    def _ensure_session_data(self) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """
        The saved login in data/alexa: config.json with the oauth part, and the cookie file.
        """
        os.makedirs(self.data_dir, exist_ok=True)
        cfg_file = os.path.join(self.data_dir, "config.json")
        cookie_file = os.path.join(self.data_dir, f"alexa_media.{self.email}.cookies")

        oauth_data = None
        if os.path.exists(cfg_file):
            try:
                with open(cfg_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    oauth_data = data.get("oauth")
                    if data.get("email"):
                        self.email = data["email"]
                    if data.get("url"):
                        self.url = data["url"]
            except Exception as e:
                logger.warning("Could not read %s: %s", cfg_file, e)

        return oauth_data, cookie_file

    async def setup(self) -> bool:
        if not self.config.get("enabled", True):
            logger.info("Alexa Media plugin is disabled in configuration.")
            return False

        logger.info("Initializing Alexa Media Plugin (%s)...", self.url)
        oauth_data, cookie_file = self._ensure_session_data()

        if not oauth_data and not (cookie_file and os.path.exists(cookie_file)):
            logger.warning("No Alexa credentials found; skipping Alexa Media Plugin.")
            return False

        try:
            self._login = AlexaLogin(
                url=self.url,
                email=self.email,
                password="",
                outputpath=lambda p: os.path.join(self.data_dir, p),
                oauth=oauth_data,
                oauth_login=True,
            )
            cookies = await self._login.load_cookie()
            await self._login.login(cookies=cookies)

            if not self._login.status.get("login_successful"):
                logger.warning("Alexa login was not successful: %s", self._login.status)
                return False

            raw_devices = await AlexaAPI.get_devices(self._login) or []
            logger.info("Alexa discovered %d raw devices.", len(raw_devices))

            for d in raw_devices:
                serial = d.get("serialNumber")
                name = d.get("accountName")
                dev_family = d.get("deviceFamily", "")
                if not serial or not name or dev_family == "VOX":
                    continue

                wrapper = AlexaDeviceWrapper(d)
                self._devices[serial] = wrapper
                self._apis[serial] = AlexaAPI(wrapper, self._login)

                clean_name = re.sub(r"[^a-z0-9_]+", "_", name.lower()).strip("_")
                entity_id = f"media_player.{clean_name}"
                self._entity_map[serial] = entity_id

                self.register_entity(
                    entity_id=entity_id,
                    name=name,
                    domain="media_player",
                    state="idle",
                    attributes={
                        "friendly_name": name,
                        "device_family": dev_family,
                        "device_type": wrapper._device_type,
                        "serial_number": serial,
                        "volume_level": 0.5,
                        "is_volume_muted": False,
                        "supported_features": [
                            "speak",
                            "volume_set",
                            "play",
                            "pause",
                            "stop",
                            "next",
                            "previous",
                            "play_music",
                        ],
                    },
                )
                logger.info("Registered Alexa device: %s (%s)", name, entity_id)

            return True
        except Exception as e:
            logger.error("Failed to initialize Alexa Media Plugin: %s", e)
            return False

    async def teardown(self) -> None:
        if self._login:
            try:
                await self._login.close()
            except Exception:
                pass
            self._login = None

    async def poll(self) -> List[Dict[str, Any]]:
        if not self._login or not self._apis:
            return []

        updates = []
        for serial, api in self._apis.items():
            entity_id = self._entity_map.get(serial)
            dev_wrapper = self._devices.get(serial)
            if not entity_id or not dev_wrapper:
                continue

            # Poll primary Echo speakers
            if dev_wrapper._device_family not in ("ECHO", "KNIGHT", "ROOK", "WHA"):
                continue

            try:
                state_data = await api.get_state()
                if state_data and "playerInfo" in state_data:
                    pinfo = state_data["playerInfo"]
                    raw_state = str(pinfo.get("state") or "idle").lower()
                    vol_info = pinfo.get("volume") or {}
                    vol_val = vol_info.get("volume")
                    vol_level = (vol_val / 100.0) if vol_val is not None else 0.5
                    muted = bool(vol_info.get("muted", False))

                    media_info = pinfo.get("infoText") or {}
                    title = media_info.get("title")
                    artist = media_info.get("subText1")
                    album = media_info.get("subText2")
                    main_art = pinfo.get("mainArt") or {}
                    mini_art = pinfo.get("miniArt") or {}
                    art_url = main_art.get("url") or mini_art.get("url") or ""
                    provider_info = pinfo.get("provider") or {}
                    provider_name = provider_info.get("providerName") or ""
                    progress_info = pinfo.get("progress") or {}
                    media_pos = progress_info.get("mediaProgress")
                    media_dur = progress_info.get("mediaLength")

                    updates.append({
                        "entity_id": entity_id,
                        "metric_name": "state",
                        "value": 1.0 if raw_state == "playing" else 0.0,
                        "unit": None,
                        "attributes": {
                            "state": raw_state,
                            "volume_level": vol_level,
                            "is_volume_muted": muted,
                            "media_title": title or "",
                            "media_artist": artist or "",
                            "media_album_name": album or "",
                            "entity_picture": art_url,
                            "media_provider": provider_name,
                            "media_position": media_pos,
                            "media_duration": media_dur,
                        },
                    })
            except Exception as e:
                logger.debug("Failed polling Alexa state for %s: %s", serial, e)

        return updates

    async def handle_action(
        self,
        entity_id: str,
        action: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Any:
        params = params or {}
        serial = None
        for s, eid in self._entity_map.items():
            if eid == entity_id:
                serial = s
                break
        if not serial or serial not in self._apis:
            raise ValueError(f"Entity {entity_id} not mapped to an active Alexa device")

        api = self._apis[serial]
        act = action.lower()
        if act in ("play", "media_play"):
            await api.play()
        elif act in ("pause", "media_pause"):
            await api.pause()
        elif act in ("toggle", "media_play_pause"):
            curr = self._entities.get(entity_id, {}).get("state", "idle")
            if curr == "playing":
                await api.pause()
            else:
                await api.play()
        elif act in ("stop", "media_stop"):
            await api.stop()
        elif act in ("next", "media_next_track", "skip"):
            await api.next()
        elif act in ("previous", "media_previous_track", "prev", "back"):
            await api.previous()
        elif act in ("volume_set", "set_volume"):
            vol = params.get("volume_level") or params.get("volume", 0.5)
            cust_id = getattr(self._login, "customer_id", None)
            await api.set_volume(float(vol), customer_id=cust_id)
        elif act == "play_music":
            q = params.get("query", "")
            prov = params.get("provider", "SPOTIFY")
            cust_id = getattr(self._login, "customer_id", None)
            await api.play_music(prov, q, customer_id=cust_id)
        else:
            raise NotImplementedError(f"Unsupported action '{action}' on {entity_id}")
        return {"status": "ok", "action": action, "entity_id": entity_id}

    def _resolve_device(self, target: Optional[str]) -> Tuple[Optional[AlexaDeviceWrapper], Optional[AlexaAPI]]:
        if not self._apis:
            return None, None
        if not target or target.strip().lower() in ("all", "default", "echo", "main"):
            for s, w in self._devices.items():
                if self.speaker and self.speaker in w.account_name.lower():
                    return w, self._apis[s]
            first_s = next(iter(self._apis))
            return self._devices[first_s], self._apis[first_s]

        tl = target.strip().lower()
        for s, w in self._devices.items():
            if tl in w.account_name.lower() or tl in s.lower() or tl in self._entity_map.get(s, "").lower():
                return w, self._apis[s]

        first_s = next(iter(self._apis))
        return self._devices[first_s], self._apis[first_s]

    def get_tools(self) -> List[Callable]:
        plugin = self

        async def alexa_speak(message: str, target: Optional[str] = None) -> Dict[str, Any]:
            """
            Broadcast a spoken announcement or text-to-speech (TTS) voice notification across Alexa Echo speakers.
            Args:
                message: The sentence or announcement text to speak out loud.
                target: Optional target speaker name (e.g. 'Echo Dot', 'Bedroom', 'all'). Defaults to the preferred speaker.
            """
            dev, api = plugin._resolve_device(target)
            if not dev or not api:
                return {"success": False, "error": "No Alexa speakers connected"}
            try:
                cust_id = getattr(plugin._login, "customer_id", None)
                await api.send_announcement(message, customer_id=cust_id)
                return {"success": True, "message": f"Spoke '{message}' on {dev.account_name}"}
            except Exception as e:
                logger.error("Failed to speak on Alexa: %s", e)
                return {"success": False, "error": str(e)}

        async def alexa_set_volume(volume: int, target: Optional[str] = None) -> Dict[str, Any]:
            """
            Set the playback volume level on an Alexa Echo speaker.
            Args:
                volume: Volume percentage from 0 to 100.
                target: Optional target speaker name. Defaults to the preferred speaker.
            """
            dev, api = plugin._resolve_device(target)
            if not dev or not api:
                return {"success": False, "error": "No Alexa speakers connected"}
            v_clamped = max(0, min(100, int(volume)))
            v_float = v_clamped / 100.0
            try:
                cust_id = getattr(plugin._login, "customer_id", None)
                await api.set_volume(v_float, customer_id=cust_id)
                return {"success": True, "message": f"Set volume to {v_clamped}% on {dev.account_name}"}
            except Exception as e:
                return {"success": False, "error": str(e)}

        async def alexa_control(action: str, target: Optional[str] = None) -> Dict[str, Any]:
            """
            Control media playback on an Alexa Echo speaker (play, pause, stop, next, previous).
            Args:
                action: One of 'play', 'pause', 'stop', 'next', 'previous'.
                target: Optional target speaker name.
            """
            dev, api = plugin._resolve_device(target)
            if not dev or not api:
                return {"success": False, "error": "No Alexa speakers connected"}
            act = action.strip().lower()
            try:
                if act == "play":
                    await api.play()
                elif act == "pause":
                    await api.pause()
                elif act in ("stop", "off"):
                    await api.stop()
                elif act in ("next", "skip"):
                    await api.next()
                elif act in ("previous", "prev", "back"):
                    await api.previous()
                else:
                    return {"success": False, "error": f"Invalid action '{action}'. Use play, pause, stop, next, or previous."}
                return {"success": True, "message": f"Dispatched '{act}' command to {dev.account_name}"}
            except Exception as e:
                return {"success": False, "error": str(e)}

        async def alexa_play_music(query: str, provider: str = "AMAZON_MUSIC", target: Optional[str] = None) -> Dict[str, Any]:
            """
            Play music, artist, playlist, or radio station on an Alexa Echo speaker.
            Args:
                query: Search query (e.g. 'Lofi Chill beats', 'The Beatles', 'Radio Mirchi').
                provider: Music provider ('AMAZON_MUSIC', 'SPOTIFY', 'TUNEIN', 'APPLE_MUSIC'). Default: 'AMAZON_MUSIC'.
                target: Optional target speaker name.
            """
            dev, api = plugin._resolve_device(target)
            if not dev or not api:
                return {"success": False, "error": "No Alexa speakers connected"}
            try:
                cust_id = getattr(plugin._login, "customer_id", None)
                await api.play_music(provider, query, customer_id=cust_id)
                return {"success": True, "message": f"Requested '{query}' via {provider} on {dev.account_name}"}
            except Exception as e:
                return {"success": False, "error": str(e)}

        async def alexa_list_devices() -> Dict[str, Any]:
            """List which Alexa / Echo speakers are available (names, types, online status), e.g. to see
            which speakers you can play music or announcements on."""
            items = []
            for s, w in plugin._devices.items():
                items.append({
                    "name": w.account_name,
                    "serial": s,
                    "family": w._device_family,
                    "type": w._device_type,
                    "online": w.online,
                    "entity_id": plugin._entity_map.get(s),
                })
            return {"count": len(items), "devices": items}

        return [
            alexa_speak,
            alexa_set_volume,
            alexa_control,
            alexa_play_music,
            alexa_list_devices,
        ]
