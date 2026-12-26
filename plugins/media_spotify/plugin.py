"""
HomeBot Spotify Web API Plugin
Direct integration for Spotify playback tracking, album artwork, and device control.
Features:
  - Real-time polling of currently playing track across ANY active device (iPhone, Mac, Echo, etc.)
  - High-resolution album artwork URL synchronization on StateBus
  - Seamless transport controls (play, pause, toggle, next, previous, volume)
  - Playlist / Track search & playback triggers
  - Device listing and playback transfer between Spotify Connect endpoints
  - Automatic OAuth token lifecycle management with offline storage in data/spotify/token.json
"""

import asyncio
import base64
import json
import logging
import os
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx
from core import timers
from core.plugin_base import BasePlugin
from core.shared_client import SharedClient

logger = logging.getLogger("homebot.plugin.spotify")

HOMEBOT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_DATA_DIR = os.path.join(HOMEBOT_ROOT, "data", "spotify")
SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize"
SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token"
SPOTIFY_API_BASE = "https://api.spotify.com/v1"

WAKE_LIMIT = 10.0    # seconds a Play may take in all; the apps give up after 12
WAKE_CHECKS, WAKE_PAUSE = 4, 0.6

SCOPES = [
    "user-read-playback-state",
    "user-modify-playback-state",
    "user-read-currently-playing",
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-library-read",
    "user-read-playback-position",
    "user-read-recently-played",
    "user-top-read",
]


class SpotifyPlugin(BasePlugin):
    id = "media_spotify"
    name = "Spotify"
    description = "Direct Spotify Web API integration for cross-device playback tracking, cover art, and transport controls"
    version = "2.0.0"
    icon = "music"
    poll_interval = 5  # Poll every 5s for snappy media card updates

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.client_id = (
            self.config.get("client_id")
            or os.getenv("SPOTIFY_CLIENT_ID")
            or ""
        )
        self.client_secret = (
            self.config.get("client_secret")
            or os.getenv("SPOTIFY_CLIENT_SECRET")
            or ""
        )
        self.redirect_uri = (
            self.config.get("redirect_uri")
            or os.getenv("SPOTIFY_REDIRECT_URI")
            or "http://127.0.0.1:8321/api/spotify/callback"
        )
        self.data_dir = self.config.get("data_dir") or DEFAULT_DATA_DIR
        self.token_file = os.path.join(self.data_dir, "token.json")

        self._tokens: Optional[Dict[str, Any]] = None
        # Reads come every few seconds (the poll), so their connection is kept. A command sent into a connection
        # Spotify has just closed would fail, and it may not be sent twice ("next"), so those keep one very briefly.
        self._reads = SharedClient(timeout=8.0, limits=httpx.Limits(keepalive_expiry=30.0))
        self._commands = SharedClient(timeout=8.0, limits=httpx.Limits(keepalive_expiry=2.0))
        self._latest_playback: Dict[str, Any] = {}
        self._rate_limited_until: float = 0.0
        self._play_lock = asyncio.Lock()
        self._last_device: Optional[str] = None

    def _ensure_dir(self) -> None:
        os.makedirs(self.data_dir, exist_ok=True)

    def _load_tokens(self) -> Optional[Dict[str, Any]]:
        if os.path.exists(self.token_file):
            try:
                with open(self.token_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if data.get("refresh_token"):
                        self._tokens = data
                        return data
            except Exception as e:
                logger.warning("Failed reading %s: %s", self.token_file, e)

        # Fallback: check environment variable for standalone refresh token
        env_refresh = os.getenv("SPOTIFY_REFRESH_TOKEN")
        if env_refresh:
            self._tokens = {
                "refresh_token": env_refresh,
                "access_token": "",
                "expires_at": 0,
            }
            return self._tokens

        return None

    def _save_tokens(self, tokens: Dict[str, Any]) -> None:
        self._ensure_dir()
        self._tokens = tokens
        try:
            timers.write_json(self.token_file, tokens)
            logger.info("Saved updated Spotify tokens to %s", self.token_file)
        except Exception as e:
            logger.error("Failed writing %s: %s", self.token_file, e)

    def get_auth_url(self, redirect_uri: Optional[str] = None, state: Optional[str] = None) -> str:
        """Construct Spotify OAuth authorization URL."""
        import urllib.parse
        r_uri = redirect_uri or self.redirect_uri
        params = {
            "client_id": self.client_id,
            "response_type": "code",
            "redirect_uri": r_uri,
            "scope": " ".join(SCOPES),
            "show_dialog": "true",
        }
        if state:
            params["state"] = state
        return f"{SPOTIFY_AUTH_URL}?{urllib.parse.urlencode(params)}"

    def _get_auth_header(self) -> str:
        creds = f"{self.client_id}:{self.client_secret}"
        encoded = base64.b64encode(creds.encode("ascii")).decode("ascii")
        return f"Basic {encoded}"

    async def exchange_code(self, code: str, redirect_uri: Optional[str] = None) -> Dict[str, Any]:
        """Exchange authorization code for access and refresh tokens."""
        r_uri = redirect_uri or self.redirect_uri
        headers = {
            "Authorization": self._get_auth_header(),
            "Content-Type": "application/x-www-form-urlencoded",
        }
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": r_uri,
        }
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(SPOTIFY_TOKEN_URL, data=data, headers=headers)
            if resp.status_code != 200:
                raise ValueError(f"Spotify token exchange error {resp.status_code}: {resp.text}")
            res_data = resp.json()
            tokens = {
                "access_token": res_data["access_token"],
                "refresh_token": res_data.get("refresh_token") or (self._tokens or {}).get("refresh_token", ""),
                "expires_at": time.time() + res_data.get("expires_in", 3600) - 60,
                "token_type": res_data.get("token_type", "Bearer"),
                "scope": res_data.get("scope", ""),
            }
            self._save_tokens(tokens)
            self.is_ready = True
            logger.info("Successfully exchanged code for Spotify tokens!")
            return tokens

    async def refresh_access_token(self) -> Optional[str]:
        """Use refresh_token to request a fresh access token."""
        if not self._tokens or not self._tokens.get("refresh_token"):
            return None

        headers = {
            "Authorization": self._get_auth_header(),
            "Content-Type": "application/x-www-form-urlencoded",
        }
        data = {
            "grant_type": "refresh_token",
            "refresh_token": self._tokens["refresh_token"],
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(SPOTIFY_TOKEN_URL, data=data, headers=headers)
                if resp.status_code != 200:
                    logger.warning("Spotify token refresh failed (%s): %s", resp.status_code, resp.text)
                    return None
                res_data = resp.json()
                new_tokens = dict(self._tokens)
                new_tokens["access_token"] = res_data["access_token"]
                new_tokens["expires_at"] = time.time() + res_data.get("expires_in", 3600) - 60
                if res_data.get("refresh_token"):
                    new_tokens["refresh_token"] = res_data["refresh_token"]
                self._save_tokens(new_tokens)
                return new_tokens["access_token"]
        except Exception as e:
            logger.error("Exception during Spotify token refresh: %s", e)
            return None

    async def get_valid_access_token(self) -> Optional[str]:
        """Return current valid access token, refreshing automatically if close to expiry."""
        if not self._tokens:
            self._load_tokens()
        if not self._tokens:
            return None

        # If token is still valid for at least 60 seconds, use it
        if self._tokens.get("access_token") and self._tokens.get("expires_at", 0) > time.time():
            return self._tokens["access_token"]

        return await self.refresh_access_token()

    async def setup(self) -> bool:
        if not self.config.get("enabled", True):
            logger.info("Spotify plugin is disabled in configuration.")
            return False

        logger.info("Initializing Spotify Web API Plugin...")
        self._ensure_dir()
        self._load_tokens()

        # Always register the primary media_player entity so dashboard has the slot ready
        self.register_entity(
            entity_id="media_player.spotify",
            name="Spotify",
            domain="media_player",
            state="idle",
            attributes={
                "friendly_name": "Spotify",
                "volume_level": 0.5,
                "is_volume_muted": False,
                "media_title": "",
                "media_artist": "",
                "media_album_name": "",
                "entity_picture": "",
                "media_position": 0,
                "media_duration": 0,
                "device_name": "",
                "supported_features": [
                    "play",
                    "pause",
                    "toggle",
                    "next",
                    "previous",
                    "volume_set",
                    "shuffle",
                    "repeat",
                    "transfer_playback",
                    "search_and_play",
                ],
            },
        )

        token = await self.get_valid_access_token()
        if not token:
            logger.warning(
                "Spotify credentials loaded, but no valid refresh token is present in %s. Please authorize via /api/spotify/login.",
                self.token_file,
            )
            return False

        logger.info("Spotify Plugin initialized successfully!")
        return True

    async def teardown(self) -> None:
        for client in (self._reads, self._commands):
            try:
                await client.close()
            except Exception:
                pass

    async def _send(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        if method.upper() != "GET":
            return await self._commands.get().request(method, url, **kwargs)
        try:
            return await self._reads.get().request(method, url, **kwargs)
        except (httpx.ConnectError, httpx.RemoteProtocolError, httpx.ReadError, httpx.WriteError):
            # most likely the kept connection was closed at the other end; reading twice does no harm
            return await self._reads.get().request(method, url, **kwargs)

    async def _make_api_request(
        self,
        method: str,
        endpoint: str,
        params: Optional[Dict[str, Any]] = None,
        json_data: Optional[Dict[str, Any]] = None,
    ) -> Optional[httpx.Response]:
        """Make an authenticated Spotify Web API request with automatic token refresh on 401."""
        if time.time() < self._rate_limited_until:
            return None

        token = await self.get_valid_access_token()
        if not token:
            return None

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

        url = f"{SPOTIFY_API_BASE}{endpoint}" if not endpoint.startswith("http") else endpoint

        try:
            resp = await self._send(
                method,
                url,
                headers=headers,
                params=params,
                json=json_data,
            )

            # Token expired -> Refresh and retry once
            if resp.status_code == 401:
                logger.debug("Spotify 401 Unauthorized; attempting fresh token...")
                new_token = await self.refresh_access_token()
                if new_token:
                    headers["Authorization"] = f"Bearer {new_token}"
                    resp = await self._send(
                        method,
                        url,
                        headers=headers,
                        params=params,
                        json=json_data,
                    )

            # Rate limiting
            if resp.status_code == 429:
                retry_after = int(resp.headers.get("Retry-After", 5))
                self._rate_limited_until = time.time() + retry_after
                logger.warning("Spotify rate limited for %d seconds", retry_after)
                return None

            return resp
        except Exception as e:
            logger.debug("Spotify API request error (%s %s): %s", method, endpoint, e)
            return None

    async def poll(self) -> List[Dict[str, Any]]:
        """Poll currently playing track & device state from Spotify Web API."""
        resp = await self._make_api_request("GET", "/me/player")
        if not resp:
            return []

        # 204 No Content: Player is inactive / nothing currently playing
        if resp.status_code == 204:
            self._latest_playback = {}
            return [
                {
                    "entity_id": "media_player.spotify",
                    "metric_name": "state",
                    "value": 0.0,
                    "unit": None,
                    "attributes": {
                        "friendly_name": "Spotify",
                        "state": "idle",
                        "media_title": "",
                        "media_artist": "",
                        "media_album_name": "",
                        "entity_picture": "",
                        "media_position": 0,
                        "media_duration": 0,
                    },
                }
            ]

        if resp.status_code != 200:
            return []

        try:
            data = resp.json()
            self._latest_playback = data
            self._last_device = (data.get("device") or {}).get("id") or self._last_device

            is_playing = bool(data.get("is_playing", False))
            item = data.get("item") or {}
            title = item.get("name", "")
            artists = ", ".join(a.get("name", "") for a in item.get("artists", []))
            album = item.get("album", {})
            album_name = album.get("name", "")
            images = album.get("images", [])
            art_url = images[0]["url"] if images else ""

            duration_sec = int((item.get("duration_ms") or 0) / 1000)
            position_sec = int((data.get("progress_ms") or 0) / 1000)

            device_info = data.get("device") or {}
            device_name = device_info.get("name", "")
            vol_pct = device_info.get("volume_percent")
            volume_level = (vol_pct / 100.0) if vol_pct is not None else 0.5

            raw_state = "playing" if is_playing else "paused"

            return [
                {
                    "entity_id": "media_player.spotify",
                    "metric_name": "state",
                    "value": 1.0 if is_playing else 0.0,
                    "state": raw_state,
                    "unit": None,
                    "attributes": {
                        "friendly_name": "Spotify",
                        "state": raw_state,
                        "volume_level": volume_level,
                        "is_volume_muted": False,
                        "media_title": title,
                        "media_artist": artists,
                        "media_album_name": album_name,
                        "entity_picture": art_url,
                        "media_duration": duration_sec,
                        "media_position": position_sec,
                        "device_name": device_name,
                        "device_type": device_info.get("type", ""),
                        "shuffle": bool(data.get("shuffle_state", False)),
                        "repeat": data.get("repeat_state", "off"),
                        "uri": item.get("uri", ""),
                    },
                }
            ]
        except Exception as e:
            logger.debug("Error parsing Spotify player data: %s", e)
            return []

    async def _player(self) -> Optional[Dict[str, Any]]:
        """What Spotify says right now: {} when nothing is active, None when it did not answer."""
        resp = await self._make_api_request("GET", "/me/player")
        if resp is None or resp.status_code not in (200, 204):
            return None
        return resp.json() if resp.status_code == 200 else {}

    async def _pick_device(self) -> str:
        resp = await self._make_api_request("GET", "/me/player/devices")
        if resp is None or resp.status_code != 200:
            raise RuntimeError("Spotify did not answer")
        devices = [d for d in resp.json().get("devices", []) if d.get("id") and not d.get("is_restricted")]
        if not devices:
            raise RuntimeError("No Spotify speaker is available. Open Spotify on a phone or computer first.")
        best = next((d for d in devices if d.get("is_active")), None) \
            or next((d for d in devices if d["id"] == self._last_device), devices[0])
        return best["id"]

    async def _play(self, body: Optional[Dict[str, Any]] = None, device_id: Optional[str] = None) -> None:
        """Start or resume playback, waking a speaker when none is active."""
        try:
            async with asyncio.timeout(WAKE_LIMIT):
                async with self._play_lock:     # a second press waits, then finds the music playing
                    await self._start(body, device_id)
        except TimeoutError:
            raise RuntimeError("The speaker did not start in time") from None
        self._latest_playback["is_playing"] = True

    async def _start(self, body: Optional[Dict[str, Any]], device_id: Optional[str]) -> None:
        now = await self._player()
        current = (now or {}).get("device") or {}
        here = bool(current.get("is_active")) and device_id in (None, current.get("id"))
        if here and now.get("is_playing") and not body:
            return
        if here:
            try:
                return await self._command("PUT", "/me/player/play", json_data=body)
            except RuntimeError as e:
                logger.info("Play on the active speaker failed (%s), waking it", e)

        # A sleeping speaker refuses Play until playback has been moved to it.
        target = device_id or await self._pick_device()
        # An Echo Dot answers "Not found" to moving and playing in one step (25 Dec 2026), so it is moved first, then played.
        for left in reversed(range(WAKE_CHECKS)):
            try:
                await self._command("PUT", "/me/player", json_data={"device_ids": [target], "play": False})
                break
            except RuntimeError:
                if not left:
                    raise
                await asyncio.sleep(WAKE_PAUSE)
        error: Optional[RuntimeError] = None
        for _ in range(WAKE_CHECKS):
            await asyncio.sleep(WAKE_PAUSE)
            device = (now := await self._player() or {}).get("device") or {}
            if not device.get("is_active") or device.get("id") != target:
                continue
            if now.get("is_playing") and not body:
                return
            try:
                return await self._command("PUT", f"/me/player/play?device_id={target}", json_data=body)
            except RuntimeError as e:
                error = e
        raise error or RuntimeError("The speaker did not wake up")

    async def _command(self, method: str, endpoint: str, **kwargs: Any) -> None:
        """A playback command. Raises unless Spotify accepted it, so nobody is told it worked when it did not."""
        resp = await self._make_api_request(method, endpoint, **kwargs)
        if resp is None:
            raise RuntimeError("Spotify did not answer")
        if resp.status_code >= 300:
            try:
                reason = resp.json()["error"]["message"]
            except Exception:
                reason = f"status {resp.status_code}"
            raise RuntimeError(f"Spotify refused: {reason}")

    async def playing_now(self, tries: int = 4) -> Optional[Dict[str, Any]]:
        """What is audibly playing shortly after a play command, or None."""
        for _ in range(tries):
            await asyncio.sleep(0.6)
            resp = await self._make_api_request("GET", "/me/player")
            if resp is not None and resp.status_code == 200:
                data = resp.json()
                if data.get("is_playing"):
                    return {"title": (data.get("item") or {}).get("name"), "device": (data.get("device") or {}).get("name")}
        return None

    async def handle_action(
        self,
        entity_id: str,
        action: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Any:
        """Handle playback commands dispatched from dashboard, Telegram, or agent tools."""
        params = params or {}
        act = action.lower()

        if act in ("play", "media_play"):
            json_body = {}
            if params.get("context_uri"):
                json_body["context_uri"] = params["context_uri"]
            elif params.get("uris"):
                json_body["uris"] = params["uris"]

            await self._play(json_body or None, params.get("device_id"))

        elif act in ("pause", "media_pause"):
            await self._command("PUT", "/me/player/pause")
            if self._latest_playback is not None:
                self._latest_playback["is_playing"] = False

        elif act in ("toggle", "media_play_pause"):
            currently_playing = bool(self._latest_playback.get("is_playing", False))
            if currently_playing:
                await self._command("PUT", "/me/player/pause")
                if self._latest_playback is not None:
                    self._latest_playback["is_playing"] = False
            else:
                await self._play(device_id=params.get("device_id"))

        elif act in ("seek", "media_seek"):
            pos_sec = params.get("position") or params.get("position_sec") or 0
            pos_ms = int(float(pos_sec) * 1000)
            await self._command("PUT", f"/me/player/seek?position_ms={pos_ms}")

        elif act in ("next", "media_next_track", "skip"):
            await self._command("POST", "/me/player/next")

        elif act in ("previous", "media_previous_track", "prev", "back"):
            await self._command("POST", "/me/player/previous")

        elif act in ("volume_set", "set_volume"):
            vol = params.get("volume_level") or params.get("volume", 0.5)
            vol_pct = max(0, min(100, int(float(vol) * 100)))
            await self._command("PUT", f"/me/player/volume?volume_percent={vol_pct}")

        elif act == "shuffle":
            state = bool(params.get("state", True))
            await self._command("PUT", f"/me/player/shuffle?state={'true' if state else 'false'}")

        elif act == "repeat":
            rep_state = params.get("state", "context")
            await self._command("PUT", f"/me/player/repeat?state={rep_state}")

        elif act == "transfer_playback":
            dev_id = params.get("device_id")
            if dev_id:
                play_flag = params.get("play")
                if play_flag is None:
                    play_flag = bool(self._latest_playback.get("is_playing", False))
                await self._command("PUT", "/me/player", json_data={"device_ids": [dev_id], "play": play_flag}
                )
                if self._latest_playback is not None:
                    dev_entry = self._latest_playback.setdefault("device", {})
                    dev_entry["id"] = dev_id
                    if params.get("device_name"):
                        dev_entry["name"] = params["device_name"]

        else:
            raise NotImplementedError(f"Action '{action}' is not supported by SpotifyPlugin")

        # Quick poll to immediately reflect updated state on StateBus
        asyncio.create_task(self.poll())
        return {"status": "ok", "action": action, "entity_id": entity_id}

    def get_tools(self) -> List[Callable]:
        plugin = self

        async def spotify_now_playing() -> Dict[str, Any]:
            """
            Check what song, artist, album, and device is currently playing on Spotify.
            Returns title, artist, album, progress, duration, album art URL, and active device.
            """
            updates = await plugin.poll()
            if updates and updates[0].get("attributes"):
                attrs = updates[0]["attributes"]
                if attrs.get("state") == "playing":
                    return {
                        "status": "playing",
                        "title": attrs.get("media_title"),
                        "artist": attrs.get("media_artist"),
                        "album": attrs.get("media_album_name"),
                        "progress": f"{attrs.get('media_position')}s / {attrs.get('media_duration')}s",
                        "device": attrs.get("device_name"),
                        "album_art": attrs.get("entity_picture"),
                    }
            return {"status": "idle", "message": "Spotify is not actively playing right now"}

        async def spotify_control(action: str) -> Dict[str, Any]:
            """
            Control Spotify music playback.
            Args:
                action: One of 'play', 'pause', 'toggle', 'next', 'previous'.
            """
            res = await plugin.handle_action("media_player.spotify", action)
            return {"success": True, "action": action, "result": res}

        async def spotify_search_and_play(query: str, search_type: str = "track") -> Dict[str, Any]:
            """
            Search for a track, playlist, or album on Spotify and immediately start playing it.
            Args:
                query: Song name, artist, or playlist title (e.g. 'Starboy', 'Lofi Beats', 'Daft Punk').
                search_type: Type of search ('track', 'playlist', 'album'). Default is 'track'.
            """
            st = search_type.lower()
            if st not in ("track", "playlist", "album"):
                st = "track"

            resp = await plugin._make_api_request(
                "GET", "/search", params={"q": query, "type": st, "limit": 1}
            )
            if not resp or resp.status_code != 200:
                return {"success": False, "error": f"Search failed for '{query}'"}

            data = resp.json()
            key = f"{st}s"
            items = data.get(key, {}).get("items", [])
            if not items:
                return {"success": False, "error": f"No {st} found matching '{query}'"}

            target = items[0]
            uri = target.get("uri")
            name = target.get("name")

            if st == "track":
                await plugin.handle_action("media_player.spotify", "play", {"uris": [uri]})
            else:
                await plugin.handle_action("media_player.spotify", "play", {"context_uri": uri})

            now = await plugin.playing_now()
            if not now:
                return {"success": False, "error": f"Spotify accepted '{name}' but nothing started playing"}
            return {"success": True, "message": f"Playing '{now['title']}' on {now['device']}"}

        async def spotify_list_devices() -> Dict[str, Any]:
            """List the Spotify Connect devices available for playback (Mac, iPhone, Echo, web player),
            e.g. to see which speakers or devices music can play on."""
            resp = await plugin._make_api_request("GET", "/me/player/devices")
            if not resp or resp.status_code != 200:
                return {"devices": [], "error": "Could not fetch devices"}
            devices = resp.json().get("devices", [])
            return {
                "count": len(devices),
                "devices": [
                    {
                        "name": d.get("name"),
                        "type": d.get("type"),
                        "id": d.get("id"),
                        "is_active": d.get("is_active"),
                        "volume": d.get("volume_percent"),
                    }
                    for d in devices
                ],
            }

        return [
            spotify_now_playing,
            spotify_control,
            spotify_search_and_play,
            spotify_list_devices,
        ]
