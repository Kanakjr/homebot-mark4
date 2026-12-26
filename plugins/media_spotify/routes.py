"""Spotify over the web: signing in, what is playing, and moving it between devices."""
import asyncio
import logging
from html import escape
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel

from core.plugin_manager import plugin_manager
from core.state_bus import state_bus

logger = logging.getLogger("homebot.spotify.routes")
router = APIRouter()


@router.get("/api/spotify/login")
async def spotify_login(redirect_uri: Optional[str] = None):
    """Generate Spotify OAuth URL and redirect user to authorize."""
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        raise HTTPException(status_code=404, detail="Spotify plugin not registered")
    auth_url = plugin.get_auth_url(redirect_uri=redirect_uri)
    return RedirectResponse(auth_url)


@router.get("/api/spotify/auth-url")
async def spotify_auth_url(redirect_uri: Optional[str] = None):
    """Return Spotify OAuth URL as JSON for frontend integration."""
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        raise HTTPException(status_code=404, detail="Spotify plugin not registered")
    auth_url = plugin.get_auth_url(redirect_uri=redirect_uri)
    return {"auth_url": auth_url, "client_id": plugin.client_id, "redirect_uri": redirect_uri or plugin.redirect_uri}


@router.get("/api/spotify/callback")
async def spotify_callback(code: Optional[str] = None, error: Optional[str] = None, state: Optional[str] = None):
    """OAuth callback endpoint handling authorization code exchange."""
    if error:
        return HTMLResponse(
            f"""<!DOCTYPE html><html><body style="background:#120F0D;color:#E04F5F;font-family:sans-serif;text-align:center;padding:50px;">
            <h2>Spotify Authorization Error</h2><p>{escape(error)}</p></body></html>""",
            status_code=400,
        )
    if not code:
        raise HTTPException(status_code=400, detail="Missing authorization code")

    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        raise HTTPException(status_code=404, detail="Spotify plugin not found")

    try:
        await plugin.exchange_code(code)
        asyncio.create_task(plugin.poll())
        return HTMLResponse(
            """<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Spotify Connected | HomeBot</title>
  <style>
    body { background-color: #0E0C0A; color: #FFFFFF; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #181412; border: 1px solid rgba(245, 176, 39, 0.3); border-radius: 28px; padding: 40px; text-align: center; max-width: 420px; box-shadow: 0 20px 40px rgba(0,0,0,0.6); }
    .icon { width: 64px; height: 64px; border-radius: 50%; background: rgba(29, 185, 84, 0.15); border: 1px solid rgba(29, 185, 84, 0.3); display: flex; align-items: center; justify-content: center; margin: 0 auto 20px auto; color: #1DB954; font-size: 28px; font-weight: bold; }
    h2 { font-size: 22px; font-weight: 600; margin: 0 0 10px 0; color: #FFFFFF; }
    p { font-size: 14px; line-height: 1.5; color: #A89F91; margin: 0 0 28px 0; }
    .btn { display: inline-block; background: #F27A24; color: #FFFFFF; font-weight: 600; font-size: 14px; padding: 12px 28px; border-radius: 9999px; text-decoration: none; transition: background 0.2s; }
    .btn:hover { background: #F5B027; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✓</div>
    <h2>Spotify Connected!</h2>
    <p>Your Spotify account is now linked to HomeBot. Cross-device media tracking, live cover art, and transport controls are active.</p>
    <a href="/media" class="btn">Return to HomeBot</a>
  </div>
</body>
</html>"""
        )
    except Exception as e:
        logger.error("Spotify code exchange failed: %s", e)
        return HTMLResponse(
            f"""<!DOCTYPE html><html><body style="background:#120F0D;color:#E04F5F;font-family:sans-serif;text-align:center;padding:50px;">
            <h2>Authorization Exchange Failed</h2><p>{escape(str(e))}</p></body></html>""",
            status_code=500,
        )


class SpotifyDirectTokenRequest(BaseModel):
    refresh_token: Optional[str] = None
    code: Optional[str] = None
    redirect_uri: Optional[str] = None


@router.post("/api/spotify/token")
async def spotify_submit_token(payload: SpotifyDirectTokenRequest):
    """Directly configure Spotify tokens (useful for CLI/headless or custom redirect URI)."""
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        raise HTTPException(status_code=404, detail="Spotify plugin not found")

    if payload.refresh_token:
        plugin._save_tokens({
            "refresh_token": payload.refresh_token.strip(),
            "access_token": "",
            "expires_at": 0,
        })
        token = await plugin.refresh_access_token()
        if not token:
            raise HTTPException(status_code=400, detail="Provided refresh token was rejected by Spotify")
        plugin.is_ready = True
        asyncio.create_task(plugin.poll())
        return {"status": "ok", "message": "Refresh token accepted and validated successfully!"}

    if payload.code:
        try:
            await plugin.exchange_code(payload.code.strip(), redirect_uri=payload.redirect_uri)
            asyncio.create_task(plugin.poll())
            return {"status": "ok", "message": "Code exchanged successfully!", "tokens_saved": True}
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))

    raise HTTPException(status_code=400, detail="Provide either 'refresh_token' or 'code'")


@router.get("/api/spotify/status")
async def spotify_status():
    """Return Spotify connection status, user profile, and active player state."""
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        return {"installed": False, "connected": False}

    has_token = bool(plugin._tokens and plugin._tokens.get("refresh_token"))
    playback = plugin._latest_playback or {}
    item = playback.get("item") or {}
    device = playback.get("device") or {}

    return {
        "installed": True,
        "connected": has_token and plugin.is_ready,
        "is_playing": bool(playback.get("is_playing", False)),
        "current_track": {
            "title": item.get("name"),
            "artist": ", ".join(a.get("name", "") for a in item.get("artists", [])),
            "album": item.get("album", {}).get("name"),
            "album_art": (item.get("album", {}).get("images", [{}])[0] or {}).get("url"),
            "duration_sec": (item.get("duration_ms") or 0) // 1000,
            "progress_sec": (playback.get("progress_ms") or 0) // 1000,
        } if item else None,
        "active_device": {
            "name": device.get("name"),
            "type": device.get("type"),
            "volume_percent": device.get("volume_percent"),
        } if device else None,
        "entity_id": "media_player.spotify",
    }


@router.get("/api/spotify/devices")
async def spotify_devices():
    """Return list of available Spotify Connect devices."""
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        return {"devices": []}
    resp = await plugin._make_api_request("GET", "/me/player/devices")
    if not resp or resp.status_code != 200:
        return {"devices": []}
    return resp.json()


class SpotifyTransferRequest(BaseModel):
    device_id: str
    play: Optional[bool] = None
    device_name: Optional[str] = None


@router.post("/api/spotify/transfer")
async def spotify_transfer(payload: SpotifyTransferRequest):
    """Transfer playback to a specific Spotify Connect device."""
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin:
        raise HTTPException(status_code=404, detail="Spotify plugin not found")
    res = await plugin.handle_action(
        "media_player.spotify",
        "transfer_playback",
        {"device_id": payload.device_id, "play": payload.play, "device_name": payload.device_name},
    )
    state_bus.mark_action("media_player.spotify")
    return {"success": True, "result": res}
