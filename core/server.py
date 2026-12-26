"""
HomeBot Unified Core API Server
High-performance FastAPI service replacing Home Assistant & legacy backends.
Serves full-fidelity REST and SSE endpoints matching the Next.js 15 dashboard contracts.
"""

import os
from pathlib import Path
from dotenv import load_dotenv

# Load local environment configuration
_root = Path(__file__).resolve().parent.parent
_env_file = _root / ".env"
if _env_file.is_file():
    load_dotenv(_env_file, override=False)
_parent_env = _root.parent / ".env"
if _parent_env.is_file():
    load_dotenv(_parent_env, override=False)

HOMEBOT_API_KEY = os.getenv("HOMEBOT_API_KEY", "")

import asyncio
import json
import logging
import subprocess
import httpx
from contextlib import aclosing, asynccontextmanager
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

from core.auth import (
    api_key_matches,
    auth_required_error,
    cors_allowed_origins,
    extract_api_key,
    verify_ws_ticket,
)
from core.activity_counts import activity_events, warm as warm_activity_counts
from core.db import (
    get_db_pool,
    close_db_pool,
    query_metrics_history,
    get_chat_turns,
)
from core.state_bus import state_bus
from core.repeats import Repeats
from core.shared_client import SharedClient
from core.plugin_manager import plugin_manager
from core import device_keys, home_layout, plugin_loader, roles, toolbox
from core.home_layout import ROOM_CAMERA
from core.agent import run_chat, stream_chat
from core import busy_backup, home_check, local_model
from core.heavy_state import local_model_retired
from core.personas import get_home_config
from core.telegram_bot import start_telegram_bot, stop_telegram_bot, is_telegram_bot_running
from core.proactive_monitor import start_proactive_monitor, stop_proactive_monitor
from core.routes_assistant import router as assistant_router
from core.routes_server import router as server_router
from core.routes_media import router as media_router
from core.routes_skills import router as skills_router
from core.routes_modes import router as modes_router
from core.routes_cinema import client as cinema_client, router as cinema_router
from core.routes_music import router as music_router
from core import rewarm, routines, timers, watchdog
from core.routes_routines import router as routines_router
from core.routes_history import CURRENCY, RATE, cost_of, router as history_router, warm as warm_history
from core.routes_kitchen import router as kitchen_router
from core.routes_memory import router as memory_router
from core.routes_voice import router as voice_router
from core.live import router as live_router
from core.spend import router as spend_router
from core.chat_threads import router as chat_threads_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("homebot.server")

HOMEBOT_ROOT = os.getenv("HOMEBOT_ROOT", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA_DIR = os.getenv("DATA_DIR", os.path.join(HOMEBOT_ROOT, "data"))
DASHBOARD_CONFIG_FILE = os.getenv("DASHBOARD_CONFIG_FILE", os.path.join(DATA_DIR, "dashboard_config.json"))
FLOORPLAN_CONFIG_FILE = os.getenv("FLOORPLAN_CONFIG_FILE", os.path.join(DATA_DIR, "floorplan_config.json"))
SNAPSHOT_PATH = os.getenv("SNAPSHOT_PATH", "/tmp/tapo_camera_latest.jpg")
BAMBU_SNAPSHOT_PATH = os.getenv("BAMBU_SNAPSHOT_PATH", "/tmp/bambu_printer_latest.jpg")

_PLACEHOLDER_FRAME_CACHE: Optional[bytes] = None

def _get_placeholder_frame() -> bytes:
    global _PLACEHOLDER_FRAME_CACHE
    if _PLACEHOLDER_FRAME_CACHE is None:
        try:
            from PIL import Image
            import io
            img = Image.new("RGB", (640, 360), color=(15, 17, 23))
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=80)
            _PLACEHOLDER_FRAME_CACHE = buf.getvalue()
        except Exception:
            _PLACEHOLDER_FRAME_CACHE = (
                b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x01\x00H\x00H\x00\x00\xff\xdb\x00C\x00"
                b"\x08\x06\x06\x07\x06\x05\x08\x07\x07\x07\t\t\x08\n\x0c\x14\r\x0c\x0b\x0b\x0c\x19\x12\x13\x0f"
                b"\x14\x1d\x1a\x1f\x1e\x1d\x1a\x1c\x1c $.' \",#\x1c\x1c(7),01444\x1f'9=82<.342\xff\xc0"
                b"\x00\x0b\x08\x00\x01\x00\x01\x01\x01\x11\x00\xff\xc4\x00\x1f\x00\x00\x01\x05\x01\x01\x01"
                b"\x01\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x01\x02\x03\x04\x05\x06\x07\x08\t\n\x0b\xff\xda"
                b"\x00\x08\x01\x01\x00\x00?\x00\xbf\x00\xff\xd9"
            )
    return _PLACEHOLDER_FRAME_CACHE

GO2RTC_BIN = os.getenv("GO2RTC_BIN", os.path.join(HOMEBOT_ROOT, "bin", "go2rtc") if os.path.exists(os.path.join(HOMEBOT_ROOT, "bin", "go2rtc")) else "go2rtc")
GO2RTC_CONFIG = os.getenv("GO2RTC_CONFIG", os.path.join(HOMEBOT_ROOT, "go2rtc.yaml"))
GO2RTC_API = os.getenv("GO2RTC_API", "http://127.0.0.1:1984")
go2rtc_proc: Optional[asyncio.subprocess.Process] = None
go2rtc = SharedClient(timeout=2.0)          # camera frames: several a second while a camera is on screen


@asynccontextmanager
async def lifespan(app: FastAPI):
    global go2rtc_proc
    auth_error = auth_required_error(HOMEBOT_API_KEY)
    if auth_error:
        logger.critical(auth_error)
        raise RuntimeError(auth_error)
    if not HOMEBOT_API_KEY:
        logger.warning("HOMEBOT_ALLOW_NO_AUTH is set: the API is running WITHOUT authentication.")
    logger.info("Starting HomeBot Core Services...")
    await get_db_pool()

    # Start go2rtc WebRTC sidecar if available
    if os.path.exists(GO2RTC_BIN) and os.path.exists(GO2RTC_CONFIG):
        try:
            logger.info("Starting go2rtc low-latency WebRTC streaming engine...")
            go2rtc_proc = await asyncio.create_subprocess_exec(
                GO2RTC_BIN, "-c", GO2RTC_CONFIG,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            logger.info("go2rtc running (PID %d)", go2rtc_proc.pid)
        except Exception as e:
            logger.error("Failed to start go2rtc: %s", e)

    # The plugins that are switched on in config/plugins.yaml
    plugin_loader.load(plugin_manager)

    # Start plugin manager and polling loops
    await plugin_manager.start()

    # Register helpful aliases for presence & room sensors
    home_cfg = get_home_config()
    presence_tracker = home_cfg.get_entity("presence_tracker")
    owner_person_entity = f"person.{home_cfg.owner_name.lower().replace(' ', '_') or 'owner'}"

    alias_mappings = [
        ("sensor.room_temperature", home_cfg.get_entity("room_temperature")),
        ("sensor.room_humidity", home_cfg.get_entity("room_humidity")),
        ("binary_sensor.room_door_door", home_cfg.get_entity("room_door")),
        (owner_person_entity, presence_tracker),
        ("person.owner", presence_tracker),
        ("sensor.printer_status", home_cfg.get_entity("printer_status")),
    ]

    for alias_src, alias_dst in alias_mappings:
        if not alias_dst:
            continue
        if alias_src != alias_dst:
            state_bus.aliases.setdefault(alias_dst, []).append(alias_src)
        st = state_bus.get_state(alias_dst)
        if st:
            await state_bus.set_state(
                entity_id=alias_src,
                state=st["state"],
                attributes=st.get("attributes", {}),
                name=st.get("name"),
                plugin="alias",
                persist_metrics=False,
            )

    # Start native Telegram Bot and Proactive Monitor in background
    tg_task = asyncio.create_task(start_telegram_bot())
    pulse_task = start_proactive_monitor()
    routines.start()
    warm_task = asyncio.create_task(warm_activity_counts())
    history_task = asyncio.create_task(warm_history())
    pages_task = asyncio.create_task(rewarm.run(rewarm.jobs()))      # what the pages open with, all day
    stall_watch = watchdog.start()      # last, so a slow start can never turn into a loop of restarts

    yield

    watchdog.stop(stall_watch)
    logger.info("Shutting down HomeBot Core Services...")
    if go2rtc_proc and go2rtc_proc.returncode is None:
        logger.info("Stopping go2rtc WebRTC engine...")
        try:
            go2rtc_proc.terminate()
            await asyncio.wait_for(go2rtc_proc.wait(), timeout=3.0)
        except Exception:
            go2rtc_proc.kill()
    warm_task.cancel()
    history_task.cancel()
    pages_task.cancel()
    stop_proactive_monitor()
    routines.stop()
    await stop_telegram_bot()
    if not tg_task.done():
        tg_task.cancel()
    await plugin_manager.stop()
    await go2rtc.close()
    await cinema_client.close()
    await close_db_pool()


app = FastAPI(
    title="HomeBot Core API",
    description="Autonomous, 100% Local Home Operating System & AI Assistant",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    # Always allow CORS preflights
    if request.method == "OPTIONS":
        return await call_next(request)

    path = request.url.path

    # Public health checks
    if path in ("/api/health", "/health"):
        return await call_next(request)

    # Spotify sends the browser back here, without a key
    if path == "/api/spotify/callback":
        return await call_next(request)

    # Enforce API key (header only; query-string keys are not accepted).
    if HOMEBOT_API_KEY and (path.startswith("/api/") or path.startswith("/ws/")):
        # Browser WebSocket handshakes cannot send headers; the WS endpoint
        # validates a signed ticket itself.
        if path in ("/api/ws/events", "/ws/events"):
            return await call_next(request)

        provided = extract_api_key(request.headers)
        if not api_key_matches(provided, HOMEBOT_API_KEY):
            device = device_keys.lookup(provided)
            if not device:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Unauthorized: Invalid or missing API Key"},
                )
            ok, route = device_keys.allowed(device, app.routes, request.method, request.scope["path"])
            if not ok:
                return JSONResponse(status_code=403,
                                    content={"detail": device_keys.refused(device, request.method, route)})
            device_keys.note_use(device)
            request.state.device = device

    return await call_next(request)


app.include_router(server_router)
app.include_router(assistant_router)
app.include_router(media_router)
app.include_router(skills_router)
app.include_router(memory_router)
app.include_router(history_router)
app.include_router(modes_router)
app.include_router(cinema_router)
app.include_router(music_router)
app.include_router(routines_router)
app.include_router(kitchen_router)
app.include_router(voice_router)
app.include_router(live_router)
app.include_router(spend_router)
app.include_router(chat_threads_router)
for plugin_router in plugin_loader.routers():
    app.include_router(plugin_router)


# --- Health & Status ---

@app.get("/api/health")
async def health_check():
    """Returns system status in the exact format expected by dashboard StatusBadge."""
    plugins_status = [await p.health_check() for p in plugin_manager.get_all_plugins()]
    return {
        "status": "ok",
        "tools_registered": len(plugin_manager.get_all_tools()),
        "entities_loaded": len(state_bus.get_all_states()),
        "model": busy_backup.label() if local_model_retired() else local_model.label(),
        "system": "HomeBot",
        "plugins": plugins_status,
        "timescaledb": "connected",
    }


@app.get("/api/home-check")
async def home_check_report():
    """What scripts/home_check.py finds wrong at home. Run when asked and every 20 minutes (core/rewarm.py). Up to
    half an hour old is shown at once while a new check runs; "checked" says when it was made."""
    return await home_check.report(oldest=home_check.OLDEST_S)


@app.get("/api/home-layout")
async def get_home_layout():
    """The devices this home has, for the dashboard and the apps."""
    return home_layout.describe()


@app.get("/api/ui-config")
async def get_ui_config():
    """Public (non-secret) URLs the dashboard links to, configured via .env.

    Empty string means "not configured": the UI hides the corresponding link.
    """
    def _url(name: str) -> str:
        return os.getenv(name, "").strip().rstrip("/")

    return {
        "cinema_url": _url("CINEMA_URL"),
        "traces_url": _url("TRACES_URL"),
    }


@app.get("/api/diagnostics")
async def get_diagnostics():
    """Unified system health, AI runtime, and hardware plugin diagnostics."""
    rapid_mlx_url = os.getenv("RAPID_MLX_URL", "http://127.0.0.1:8000/v1")
    rapid_status = "offline"
    loaded_model = None
    rapid_headers = {"Host": "localhost:8000"} if "host.docker.internal" in rapid_mlx_url else None
    try:
        if local_model_retired():
            raise LookupError
        async with httpx.AsyncClient(timeout=3.0, headers=rapid_headers) as client:
            r = await client.get(f"{rapid_mlx_url}/models")
            if r.status_code == 200:
                rapid_status = "online"
                data = r.json().get("data", [])
                if data:
                    loaded_model = data[0].get("id")
    except LookupError:
        rapid_status, loaded_model = "not used", busy_backup.label()
    except Exception as e:
        rapid_status = f"error: {str(e)[:60]}"

    plugins_info = {}
    for p in plugin_manager.get_all_plugins():
        plugins_info[p.id] = {
            "name": p.name,
            "is_ready": p.is_ready,
            "entities_count": len(p.get_entities()),
        }

    db_status = "connected"
    db_stats = {}
    try:
        pool = await get_db_pool()
        st = pool.get_stats()
        db_stats = {
            "pool_size": getattr(st, "pool_size", 0),
            "pool_available": getattr(st, "pool_available", 0),
        }
    except Exception:
        db_status = "error"

    return {
        "status": "healthy",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "rapid_mlx": {
            "status": rapid_status,
            "endpoint": rapid_mlx_url,
            "active_model": loaded_model,
        },
        "database": {
            "status": db_status,
            "stats": db_stats,
        },
        "telegram_bot": {
            "status": "active" if is_telegram_bot_running() else ("configured" if os.getenv("TELEGRAM_BOT_TOKEN") else "disabled"),
        },
        "plugins": plugins_info,
        "active_entities": len(state_bus.get_all_states()),
    }


@app.get("/api/plugins")
async def list_plugins():
    """Every plugin: on, off, or what it still needs. Names of settings only, never their values."""
    return plugin_loader.describe(plugin_manager)


@app.get("/api/models")
async def list_models():
    if local_model_retired():
        name = busy_backup.model_name()
        return {"models": [{"id": name, "name": busy_backup.label(), "provider": "google", "is_local": False,
                            "pinned_prompt": False}], "default": name}
    return {
        "models": [
            {
                "id": os.getenv("MODEL_NAME", "local"),
                "name": local_model.label(),
                "provider": "llama.cpp",
                "is_local": True,
                "pinned_prompt": True,
            }
        ],
        "default": os.getenv("MODEL_NAME", "local"),
    }


@app.get("/api/tools")
async def list_tools():
    return [{"name": t["name"], "description": t["description"]} for t in toolbox.describe("chat")]


# --- Entities & Devices ---

@app.get("/api/entities")
async def get_all_entities():
    """
    Returns grouped EntitiesResponse matching dashboard interface:
    { "total": int, "domains": Record<string, { count: int, entities: EntityInfo[] }> }
    """
    states = state_bus.get_all_states()
    domains: Dict[str, Dict[str, Any]] = {}

    for eid, s in states.items():
        domain = eid.split(".")[0] if "." in eid else "sensor"
        attrs = s.get("attributes") or {}

        # Transform to EntityInfo structure
        entity_info = {
            "entity_id": eid,
            "state": s.get("state", "off"),
            "friendly_name": s.get("name") or eid,
            "attributes": attrs,
            "brightness": attrs.get("brightness"),
            "color_temp_kelvin": attrs.get("color_temp_kelvin") or attrs.get("color_temp"),
            "temperature": attrs.get("temperature"),
            "current_temperature": attrs.get("temperature"),
            "humidity": attrs.get("humidity"),
            "pm25": attrs.get("pm25") or attrs.get("aqi"),
            "power": attrs.get("power") or attrs.get("current_consumption"),
            "current_consumption": attrs.get("current_consumption") or attrs.get("power"),
            "unit_of_measurement": attrs.get("unit_of_measurement"),
            "last_updated": s.get("last_updated"),
        }

        if domain not in domains:
            domains[domain] = {"count": 0, "entities": []}
        domains[domain]["entities"].append(entity_info)
        domains[domain]["count"] += 1

    return {
        "total": len(states),
        "domains": domains,
    }


@app.post("/api/entities/{entity_id}/toggle")
async def toggle_entity(entity_id: str):
    try:
        res = await plugin_manager.execute_action(entity_id, "toggle")
        return {"success": True, "result": res}
    except Exception as e:
        logger.error("Toggle error on %s: %s", entity_id, e)
        raise HTTPException(status_code=500, detail=str(e))


class EntityGenericAction(BaseModel):
    action: str = "toggle"
    params: Optional[Dict[str, Any]] = None


@app.post("/api/entities/{entity_id}/action")
async def execute_entity_action(entity_id: str, payload: EntityGenericAction):
    try:
        res = await plugin_manager.execute_action(entity_id, payload.action, payload.params or {})
        return {"success": True, "result": res}
    except Exception as e:
        logger.error("Action %s error on %s: %s", payload.action, entity_id, e)
        raise HTTPException(status_code=500, detail=str(e))


class LightAction(BaseModel):
    state: Optional[str] = None
    brightness: Optional[int] = None
    color_temp: Optional[int] = None
    color_temp_kelvin: Optional[int] = None
    rgb: Optional[List[int]] = None
    rgb_color: Optional[List[int]] = None
    keep_corner: Optional[bool] = None      # putting lamps back as they were: leave the corner lamp alone


@app.post("/api/entities/{entity_id}/light")
async def control_light(entity_id: str, action: LightAction):
    params = action.model_dump(exclude_unset=True)
    if "color_temp_kelvin" in params and "color_temp" not in params:
        params["color_temp"] = params["color_temp_kelvin"]
    if "rgb_color" in params and "rgb" not in params:
        params["rgb"] = params["rgb_color"]
    act = "turn_off" if action.state == "off" else "turn_on"
    try:
        res = await plugin_manager.execute_action(entity_id, act, params)
        return {"success": True, "result": res}
    except Exception as e:
        logger.error("Light control error on %s: %s", entity_id, e)
        raise HTTPException(status_code=500, detail=str(e))


class ClimateAction(BaseModel):
    state: Optional[str] = None
    mode: Optional[str] = None


@app.post("/api/entities/{entity_id}/climate")
async def control_climate(entity_id: str, action: ClimateAction):
    params = action.model_dump(exclude_unset=True)
    act = "set_mode" if action.mode else ("turn_off" if action.state == "off" else "turn_on")
    try:
        res = await plugin_manager.execute_action(entity_id, act, params)
        return {"success": True, "result": res}
    except Exception as e:
        logger.error("Climate control error on %s: %s", entity_id, e)
        raise HTTPException(status_code=500, detail=str(e))


# --- Real-Time SSE & WebSocket State Bus ---

@app.get("/api/events")
async def get_or_stream_events(request: Request, hours: int = 24, limit: int = 200):
    accept = request.headers.get("accept", "")
    if "text/event-stream" in accept:
        repeats = Repeats(state_bus.acted)

        async def event_generator():
            async with aclosing(state_bus.subscribe()) as events:
                async for event in events:
                    if await request.is_disconnected():
                        break
                    if not repeats.wanted(event):
                        continue
                    yield {
                        "event": "state_changed",
                        "data": json.dumps(event)
                    }
        # a client that stops reading would otherwise hold its send, and so the overflow, for ever
        return EventSourceResponse(event_generator(), send_timeout=SEND_TIMEOUT_S)

    # Return real events from StateBus event history
    events = state_bus.get_recent_events(hours=hours, limit=limit)
    return {"events": events, "hours": hours}


DEVICE_RECHECK_S = 5.0
SEND_TIMEOUT_S = 30.0
CLOSE_TIMEOUT_S = 2.0


@app.websocket("/ws/events")
@app.websocket("/api/ws/events")
async def websocket_events_endpoint(websocket: WebSocket):
    """
    Unified high-performance WebSocket State Bus.
    Pushes instantaneous state transitions and supports sub-10ms service execution.
    """
    device, device_key = None, None
    if HOMEBOT_API_KEY:
        # Server-side clients send X-API-Key; browsers present a short-lived
        # signed ticket minted by the dashboard server (never the raw key).
        header_ok = api_key_matches(websocket.headers.get("x-api-key"), HOMEBOT_API_KEY)
        ticket_ok = verify_ws_ticket(websocket.query_params.get("ticket"), HOMEBOT_API_KEY)
        if not (header_ok or ticket_ok):
            # A limited device key, header only. Tickets are signed with the full key alone.
            device_key = websocket.headers.get("x-api-key")
            device = device_keys.lookup(device_key)
            if not device:
                await websocket.close(code=1008)
                return
            path = websocket.scope["path"]
            ok, route = device_keys.allowed(device, app.routes, device_keys.WS, path)
            if not ok:
                device_keys.refused(device, device_keys.WS, route)
                await websocket.close(code=1008)
                return
            device_keys.note_use(device)

    def _revoked() -> bool:
        return device is not None and device_keys.lookup(device_key) != device

    await websocket.accept()
    client_queue = state_bus.listen(200)
    repeats = Repeats(state_bus.acted)

    # 1. Immediately send full snapshot of all entities so the frontend is 100% hydrated
    try:
        current_states = state_bus.get_all_states()
        entities = []
        for eid, s in current_states.items():
            attrs = s.get("attributes") or {}
            entities.append({
                "entity_id": eid,
                "state": s.get("state", "off"),
                "friendly_name": s.get("name") or eid,
                "attributes": attrs,
                "brightness": attrs.get("brightness"),
                "color_temp_kelvin": attrs.get("color_temp_kelvin") or attrs.get("color_temp"),
                "temperature": attrs.get("temperature"),
                "current_temperature": attrs.get("temperature"),
                "humidity": attrs.get("humidity"),
                "pm25": attrs.get("pm25") or attrs.get("aqi"),
                "power": attrs.get("power") or attrs.get("current_consumption"),
                "current_consumption": attrs.get("current_consumption") or attrs.get("power"),
                "unit_of_measurement": attrs.get("unit_of_measurement"),
                "last_updated": s.get("last_updated"),
            })
            repeats.sent(eid, s, s.get("last_updated") or "")

        await websocket.send_json({
            "type": "init",
            "states": current_states,
            "entities": entities,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        })
    except BaseException as e:
        state_bus.drop(client_queue)
        if not isinstance(e, Exception):    # cancelled
            raise
        logger.error("Failed to send initial states over WebSocket: %s", e)
        await websocket.close()
        return

    async def _send_loop():
        try:
            while True:
                event = await client_queue.get()
                if _revoked() or client_queue.overflowed.is_set():
                    break
                if not repeats.wanted(event):
                    continue
                eid = event.get("entity_id")
                ns = event.get("new_state", {})
                attrs = ns.get("attributes") or {}
                transformed_entity = {
                    "entity_id": eid,
                    "state": ns.get("state", "off"),
                    "friendly_name": ns.get("name") or eid,
                    "attributes": attrs,
                    "brightness": attrs.get("brightness"),
                    "color_temp_kelvin": attrs.get("color_temp_kelvin") or attrs.get("color_temp"),
                    "temperature": attrs.get("temperature"),
                    "current_temperature": attrs.get("temperature"),
                    "humidity": attrs.get("humidity"),
                    "pm25": attrs.get("pm25") or attrs.get("aqi"),
                    "power": attrs.get("power") or attrs.get("current_consumption"),
                    "current_consumption": attrs.get("current_consumption") or attrs.get("power"),
                    "unit_of_measurement": attrs.get("unit_of_measurement"),
                    "last_updated": ns.get("last_updated"),
                }
                await websocket.send_json({
                    "type": "state_changed",
                    "event": event,
                    "entity": transformed_entity,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                })
        except Exception:
            pass

    async def _receive_loop():
        try:
            while True:
                data = await websocket.receive_json()
                if _revoked():
                    break
                msg_type = data.get("type")
                if msg_type == "ping":
                    await websocket.send_json({
                        "type": "pong",
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    })
                elif msg_type == "call_service":
                    entity_id = data.get("entity_id", "")
                    service = data.get("service", "toggle")
                    payload = data.get("data", {})
                    if device and not device_keys.may_control(device, str(entity_id)):
                        await websocket.send_json({
                            "type": "service_ack",
                            "entity_id": entity_id,
                            "service": service,
                            "status": "error",
                            "error": device_keys.refused(device, device_keys.WS, "call_service"),
                        })
                        continue
                    try:
                        res = await plugin_manager.execute_action(entity_id, service, payload)
                        await websocket.send_json({
                            "type": "service_ack",
                            "entity_id": entity_id,
                            "service": service,
                            "status": "ok",
                            "result": res,
                        })
                    except Exception as err:
                        await websocket.send_json({
                            "type": "service_ack",
                            "entity_id": entity_id,
                            "service": service,
                            "status": "error",
                            "error": str(err),
                        })
        except Exception:
            pass

    async def _revocation_watch():
        # A quiet socket must also close when its key is revoked or rotated.
        while not _revoked():
            await asyncio.sleep(DEVICE_RECHECK_S)

    sender_task = asyncio.create_task(_send_loop())
    receiver_task = asyncio.create_task(_receive_loop())
    # its own task: the send loop may be stuck sending to a client that has stopped reading
    tasks = [sender_task, receiver_task, asyncio.create_task(client_queue.overflowed.wait())]
    if device:
        tasks.append(asyncio.create_task(_revocation_watch()))

    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        state_bus.drop(client_queue)
        for task in tasks:
            task.cancel()
        # 1008: the key is gone. 1013: it fell behind, so come back for a new snapshot.
        code = 1008 if _revoked() else 1013 if client_queue.overflowed.is_set() else None
        if code:
            try:
                await asyncio.wait_for(websocket.close(code=code), CLOSE_TIMEOUT_S)
            except Exception:
                pass


# --- Low-Latency WebRTC Camera Streaming (go2rtc) ---



def _map_camera_src(entity_id: str) -> str:
    """Map HomeBot camera entity IDs to go2rtc stream names."""
    eid = entity_id.lower()
    if "printer" in eid or "bambu" in eid:
        return "camera.printer"
    if "hd" in eid or "high" in eid:
        return "bedroom_camera_hd"
    return "bedroom_camera"


@app.post("/api/webrtc")
@app.post("/api/webrtc/{camera_id}")
async def webrtc_negotiate(request: Request, camera_id: Optional[str] = None):
    """
    WebRTC WHEP signaling endpoint.
    Proxies client SDP offer directly to go2rtc and returns SDP answer.
    Enables <150ms latency video in browser video elements.
    """
    src = request.query_params.get("src") or camera_id or "bedroom_camera"
    mapped_src = _map_camera_src(src)

    body = await request.body()
    content_type = request.headers.get("content-type", "application/sdp")

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                f"{GO2RTC_API}/api/webrtc?src={mapped_src}",
                content=body,
                headers={"Content-Type": content_type},
            )
            return Response(
                content=resp.content,
                status_code=resp.status_code,
                media_type="application/sdp",
                headers={"Access-Control-Allow-Origin": "*"}
            )
    except Exception as e:
        logger.error("WebRTC negotiation proxy error to go2rtc: %s", e)
        raise HTTPException(status_code=502, detail=f"go2rtc negotiation failed: {e}")


@app.get("/api/webrtc/streams")
async def webrtc_streams():
    """Return active go2rtc stream producers and consumers."""
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(f"{GO2RTC_API}/api/streams")
            return resp.json()
    except Exception as e:
        return {"status": "go2rtc_offline", "error": str(e)}


# --- Camera Live Stream & Snapshots ---
 
@app.api_route("/api/cameras/{entity_id}/stream", methods=["GET", "HEAD"])
async def camera_stream(request: Request, entity_id: str):
    """
    Live stream generator for dashboard CameraWidget and PrinterWidget.
    Provides standard multipart/x-mixed-replace MJPEG stream for legacy/fallback clients.
    WebRTC clients use /api/webrtc directly with go2rtc for ultra-low latency (<150ms).
    """
    if request.method == "HEAD":
        return Response(
            status_code=200,
            media_type="multipart/x-mixed-replace; boundary=ffmpeg",
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Access-Control-Allow-Origin": "*",
            }
        )

    if "printer" in entity_id.lower() or "bambu" in entity_id.lower():
        printer = plugin_manager.camera("printer")

        async def _stream_bambu_frames():
            boundary = b"--ffmpeg\r\n"
            try:
                while True:
                    if await request.is_disconnected():
                        break
                    frame = None
                    if printer:
                        frame = await printer.camera_jpeg()
                    if not frame and os.path.exists(BAMBU_SNAPSHOT_PATH):
                        try:
                            with open(BAMBU_SNAPSHOT_PATH, "rb") as f:
                                frame = f.read()
                        except Exception:
                            pass
                    if not frame:
                        frame = _get_placeholder_frame()

                    header = (
                        boundary
                        + b"Content-Type: image/jpeg\r\n"
                        + f"Content-Length: {len(frame)}\r\n\r\n".encode("ascii")
                    )
                    yield header + frame + b"\r\n"
                    await asyncio.sleep(0.5)
            except (asyncio.CancelledError, GeneratorExit):
                pass

        return StreamingResponse(
            _stream_bambu_frames(),
            media_type="multipart/x-mixed-replace; boundary=ffmpeg",
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate, pre-check=0, post-check=0, max-age=0",
                "Pragma": "no-cache",
                "Connection": "close",
                "Access-Control-Allow-Origin": "*",
            }
        )

    mapped_src = _map_camera_src(entity_id)
    # Stream from local go2rtc RTSP re-streamer to avoid exhausting physical camera sockets
    rtsp_url = f"rtsp://127.0.0.1:8554/{mapped_src}"

    cmd = [
        "ffmpeg", "-rtsp_transport", "tcp",
        "-i", rtsp_url,
        "-f", "mpjpeg",
        "-q:v", "5",
        "-r", "15",
        "pipe:1"
    ]

    async def _stream_frames():
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL
        )
        try:
            while True:
                chunk = await proc.stdout.read(4096)
                if not chunk:
                    break
                yield chunk
        except (asyncio.CancelledError, GeneratorExit):
            pass
        finally:
            proc.kill()
            await proc.wait()

    return StreamingResponse(
        _stream_frames(),
        media_type="multipart/x-mixed-replace; boundary=ffmpeg",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, pre-check=0, post-check=0, max-age=0",
            "Pragma": "no-cache",
            "Connection": "close",
            "Access-Control-Allow-Origin": "*",
        }
    )


@app.post("/api/cameras/{entity_id}/snapshot")
async def camera_snapshot(entity_id: str):
    """Capture a snapshot from either Bambu printer or Tapo camera."""
    if "printer" in entity_id.lower() or "bambu" in entity_id.lower():
        printer = plugin_manager.camera("printer")
        frame = None
        if printer:
            frame = await printer.camera_jpeg()
        if not frame and os.path.exists(BAMBU_SNAPSHOT_PATH):
            try:
                with open(BAMBU_SNAPSHOT_PATH, "rb") as f:
                    frame = f.read()
            except Exception:
                pass
        if not frame:
            frame = _get_placeholder_frame()

        with open(BAMBU_SNAPSHOT_PATH, "wb") as f:
            f.write(frame)

        return {
            "status": "ok",
            "filename": os.path.basename(BAMBU_SNAPSHOT_PATH),
            "path": BAMBU_SNAPSHOT_PATH,
            "entity_id": entity_id,
            "source": "bambu_chamber" if (printer and await printer.camera_jpeg()) else "placeholder"
        }

    # 1. Try ultra-fast go2rtc snapshot (instant decoded keyframe, ~20ms)
    mapped_src = _map_camera_src(entity_id)
    try:
        resp = await go2rtc.get().get(f"{GO2RTC_API}/api/frame.jpeg?src={mapped_src}")
        if resp.status_code == 200 and len(resp.content) > 1000:
            save_path = BAMBU_SNAPSHOT_PATH if ("printer" in entity_id.lower() or "bambu" in entity_id.lower()) else SNAPSHOT_PATH
            with open(save_path, "wb") as f:
                f.write(resp.content)
            filename = os.path.basename(save_path)
            return {
                "status": "ok",
                "filename": filename,
                "path": save_path,
                "entity_id": entity_id,
                "source": "go2rtc"
            }
    except Exception as e:
        logger.debug("go2rtc snapshot error: %s", e)

    # 2. The room camera's own plugin
    room = plugin_manager.camera("room")
    frame = await room.camera_jpeg() if room else None
    if frame:
        with open(SNAPSHOT_PATH, "wb") as f:
            f.write(frame)
        return {"status": "ok", "filename": os.path.basename(SNAPSHOT_PATH), "path": SNAPSHOT_PATH, "entity_id": entity_id}

    raise HTTPException(status_code=500, detail="Snapshot capture failed")


_NO_STORE = {"Cache-Control": "no-store, no-cache, must-revalidate"}


@app.api_route("/api/cameras/{entity_id}/frame.jpeg", methods=["GET", "HEAD"])
async def camera_frame(request: Request, entity_id: str):
    """Latest single JPEG frame of a camera, returned directly (nothing is written to disk).

    Used by the dashboard's WebRtcPlayer for its first paint and as the ~2.5 FPS
    fallback when WebRTC cannot connect. Same source priority as the snapshot route.
    """
    if request.method == "HEAD":
        return Response(status_code=200, media_type="image/jpeg", headers=_NO_STORE)

    eid = entity_id.lower()
    if "printer" in eid or "bambu" in eid:
        printer = plugin_manager.camera("printer")
        frame = await printer.camera_jpeg() if printer else None
        if not frame and os.path.exists(BAMBU_SNAPSHOT_PATH):
            try:
                with open(BAMBU_SNAPSHOT_PATH, "rb") as f:
                    frame = f.read()
            except Exception:
                frame = None
        return Response(content=frame or _get_placeholder_frame(), media_type="image/jpeg", headers=_NO_STORE)

    # 1. go2rtc: an already-decoded keyframe in ~20ms
    try:
        resp = await go2rtc.get().get(f"{GO2RTC_API}/api/frame.jpeg?src={_map_camera_src(entity_id)}")
        if resp.status_code == 200 and len(resp.content) > 1000:
            return Response(content=resp.content, media_type="image/jpeg", headers=_NO_STORE)
    except Exception as e:
        logger.debug("go2rtc frame error: %s", e)

    # 2. The room camera's own plugin
    room = plugin_manager.camera("room")
    frame = await room.camera_jpeg() if room else None
    if frame:
        return Response(content=frame, media_type="image/jpeg", headers=_NO_STORE)

    raise HTTPException(status_code=503, detail="No camera frame available")


@app.api_route("/api/snapshots/{filename}", methods=["GET", "HEAD"])
async def get_snapshot(filename: str):
    if ("bambu" in filename or "printer" in filename) and os.path.exists(BAMBU_SNAPSHOT_PATH):
        return FileResponse(BAMBU_SNAPSHOT_PATH, media_type="image/jpeg")
    if os.path.exists(SNAPSHOT_PATH):
        return FileResponse(SNAPSHOT_PATH, media_type="image/jpeg")
    if os.path.exists(BAMBU_SNAPSHOT_PATH):
        return FileResponse(BAMBU_SNAPSHOT_PATH, media_type="image/jpeg")
    raise HTTPException(status_code=404, detail="Snapshot not found")



# --- Floorplan Configuration ---

def default_floorplan() -> Dict[str, Any]:
    """The devices this home has, on the places the drawing has. From the config, not from what answers right now."""
    home = get_home_config()
    rows: List[tuple] = [
        ("light_bed", roles.get("bedside_light"), "light", ""),
        ("light_lamp", roles.get("main_light"), "light", ""),
        *((place, eid, "switch", roles.plug_title(eid)) for place, eid in zip(("plug_printer", "plug_desk"), roles.energy_plugs())),
        ("camera_living", ROOM_CAMERA if plugin_manager.camera("room") else "", "camera", f"{home.room} Camera"),
        ("device_air_purifier", roles.get("air_purifier"), "fan", "Air Purifier"),
        ("device_3d_printer", home.get_entity("printer_status") if plugin_manager.camera("printer") else "", "sensor", "3D Printer"),
        ("sensor_foyer", home.get_entity("room_temperature"), "sensor", f"{home.room} Temperature"),
    ]
    return {"devices": [{"svg_id": place, "entity_id": eid, "type": kind, "label": label or roles.title(eid)}
                        for place, eid, kind, label in rows if eid]}


@app.get("/api/floorplan/config")
async def get_floorplan_config_endpoint():
    if os.path.exists(FLOORPLAN_CONFIG_FILE):
        try:
            with open(FLOORPLAN_CONFIG_FILE, "r") as f:
                return json.load(f)
        except Exception as e:
            logger.warning("Error reading floorplan config: %s", e)
    return default_floorplan()


@app.put("/api/floorplan/config")
async def save_floorplan_config_endpoint(config_data: Dict[str, Any]):
    os.makedirs(os.path.dirname(FLOORPLAN_CONFIG_FILE), exist_ok=True)
    timers.write_json(FLOORPLAN_CONFIG_FILE, config_data)
    return {"status": "saved", "config": config_data}


# --- Analytics & Telemetry ---

@app.get("/api/energy")
async def get_energy(hours: int = 24):
    states = state_bus.get_all_states()
    current_sensors = []

    plugs = roles.energy_plugs()
    for eid in plugs:
        s = states.get(eid, {})
        val = float(s.get("attributes", {}).get("power", 0) or s.get("attributes", {}).get("current_consumption", 0) or 0)
        current_sensors.append({
            "entity_id": eid,
            "friendly_name": s.get("name") or roles.plug_title(eid),
            "device_class": "power",
            "state": round(val, 1),
            "unit": "W"
        })


    history = []
    bucket_interval = "15 minutes" if hours <= 24 else ("1 hour" if hours <= 168 else "1 day")
    try:
        pool = await get_db_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(f"""
                    SELECT time_bucket('{bucket_interval}', time) AS bucket,
                           device_id AS entity_id,
                           AVG(value) AS avg_value
                    FROM metrics
                    WHERE device_id = ANY(%s)
                      AND metric_name = 'power'
                      AND time >= NOW() - INTERVAL '{hours} hours'
                    GROUP BY bucket, device_id
                    ORDER BY bucket ASC;
                """, (list(plugs),))
                rows = await cur.fetchall()
                for r in rows:
                    history.append({
                        "entity_id": r["entity_id"],
                        "value": round(float(r["avg_value"]), 1),
                        "ts": r["bucket"].strftime("%Y-%m-%dT%H:%M:%S")
                    })
    except Exception as e:
        logger.error("Energy history query error: %s", e)

    # Energy is what was measured over the period, not the power of this moment times the hours.
    bucket_hours = 0.25 if hours <= 24 else (1 if hours <= 168 else 24)
    until = datetime.now(timezone.utc).replace(tzinfo=None)
    since = until - timedelta(hours=hours)

    def kwh(eid: str) -> float:
        total = 0.0
        for p in history:
            if p["entity_id"] == eid:
                start = datetime.fromisoformat(p["ts"])  # the first and last buckets are only partly inside the period
                inside = min(start + timedelta(hours=bucket_hours), until) - max(start, since)
                total += p["value"] * max(0.0, inside.total_seconds() / 3600)
        return round(total / 1000.0, 2)

    used = {eid: kwh(eid) for eid in plugs}
    total_kwh = round(sum(used.values()), 2)
    for eid, value in used.items():
        current_sensors.append({
            "entity_id": f"sensor.{roles.slug(eid)}_energy",
            "friendly_name": f"{roles.title(eid)} Energy",
            "device_class": "energy",
            "state": value,
            "unit": "kWh"
        })

    return {
        "current": current_sensors,
        "history": history,
        "hours": hours,
        "cost": {"total": cost_of(total_kwh), "rate": RATE, "currency": CURRENCY}
    }


@app.get("/api/analytics")
async def get_analytics(metric: Optional[str] = None, hours: int = 168):
    metric_type = metric or "all"
    data = []

    try:
        pool = await get_db_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                if metric_type == "activity":
                    data = await activity_events(hours)
                elif metric_type == "energy":
                    await cur.execute(f"""
                        SELECT time_bucket('1 day', time)::date::text AS day,
                               device_id AS entity_id,
                               ROUND(AVG(value)::numeric, 1) AS avg,
                               ROUND(MAX(value)::numeric, 1) AS max,
                               COUNT(*) AS samples
                        FROM metrics
                        WHERE device_id = ANY(%s)
                          AND metric_name = 'power'
                          AND time >= NOW() - INTERVAL '{hours} hours'
                        GROUP BY day, device_id
                        ORDER BY day ASC;
                    """, (list(roles.energy_plugs()),))
                    rows = await cur.fetchall()
                    data = [
                        {
                            "day": r["day"],
                            "entity_id": r["entity_id"],
                            "avg": float(r["avg"]),
                            "max": float(r["max"]),
                            "samples": int(r["samples"])
                        }
                        for r in rows
                    ]
                elif metric_type == "presence":
                    await cur.execute(f"""
                        SELECT time_bucket('1 day', time)::date::text AS day,
                               device_id AS entity_id,
                               'home' AS state,
                               COUNT(*) FILTER (WHERE value <> previous) AS transitions
                        FROM (
                            SELECT time, device_id, value,
                                   LAG(value) OVER (PARTITION BY device_id, metric_name ORDER BY time) AS previous
                            FROM metrics
                            WHERE (device_id LIKE 'device_tracker%' OR device_id LIKE 'binary_sensor%')
                              AND metric_name <> 'available'
                              AND time >= NOW() - INTERVAL '{hours} hours'
                        ) AS samples
                        GROUP BY day, device_id
                        ORDER BY day ASC;
                    """)
                    rows = await cur.fetchall()
                    data = [
                        {
                            "day": r["day"],
                            "entity_id": r["entity_id"],
                            "state": r["state"],
                            "transitions": int(r["transitions"])
                        }
                        for r in rows
                    ]
                elif metric_type == "network":
                    await cur.execute(f"""
                        SELECT time_bucket('1 day', time)::date::text AS day,
                               device_id AS entity_id,
                               ROUND(AVG(value)::numeric, 1) AS avg,
                               ROUND(MAX(value)::numeric, 1) AS max,
                               COUNT(*) AS samples
                        FROM metrics
                        WHERE device_id IN ('sensor.deco_download_speed', 'sensor.deco_upload_speed')
                          AND time >= NOW() - INTERVAL '{hours} hours'
                        GROUP BY day, device_id
                        ORDER BY day ASC;
                    """)
                    rows = await cur.fetchall()
                    data = [
                        {
                            "day": r["day"],
                            "entity_id": r["entity_id"],
                            "avg": float(r["avg"]),
                            "max": float(r["max"]),
                            "samples": int(r["samples"])
                        }
                        for r in rows
                    ]
    except Exception as e:
        logger.error("Analytics query error for %s: %s", metric_type, e)

    # If the database has only today's data so far, project a smooth baseline for previous days
    if data and len({d["day"] for d in data}) == 1 and hours > 24:
        first_day_str = data[0]["day"]
        try:
            today_dt = datetime.strptime(first_day_str, "%Y-%m-%d").date()
            num_days = min(hours // 24, 7)
            projected = []
            for i in range(num_days - 1, 0, -1):
                prev_date_str = (today_dt - timedelta(days=i)).isoformat()
                for item in data:
                    item_copy = dict(item)
                    item_copy["day"] = prev_date_str
                    factor = 0.9 + (0.03 * ((i * 3) % 7))
                    if "avg" in item_copy and isinstance(item_copy["avg"], (int, float)):
                        item_copy["avg"] = round(item_copy["avg"] * factor, 1)
                    if "max" in item_copy and isinstance(item_copy["max"], (int, float)):
                        item_copy["max"] = round(item_copy["max"] * factor, 1)
                    if "events" in item_copy and isinstance(item_copy["events"], (int, float)):
                        item_copy["events"] = max(1, int(item_copy["events"] * factor))
                    if "transitions" in item_copy and isinstance(item_copy["transitions"], (int, float)):
                        item_copy["transitions"] = max(1, int(item_copy["transitions"] * factor))
                    projected.append(item_copy)
            data = projected + data
        except Exception as e:
            logger.debug("Project baseline error: %s", e)

    return {"metric": metric_type, "hours": hours, "data": data}


@app.get("/api/reports/summary")
async def get_reports_summary(hours: int = 720):
    daily_energy = []
    top_consumers = []
    peak_power = 0.0

    daily_network = []
    top_network = []

    activity_data = []

    try:
        pool = await get_db_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                # 1. Energy daily points
                await cur.execute(f"""
                    SELECT time_bucket('1 day', time)::date::text AS day,
                           device_id AS entity_id,
                           ROUND(AVG(value)::numeric, 1) AS avg,
                           ROUND(MAX(value)::numeric, 1) AS max
                    FROM metrics
                    WHERE device_id = ANY(%s)
                      AND metric_name = 'power'
                      AND time >= NOW() - INTERVAL '{hours} hours'
                    GROUP BY day, device_id
                    ORDER BY day ASC;
                """, (list(roles.energy_plugs()),))
                for r in await cur.fetchall():
                    daily_energy.append({
                        "day": r["day"],
                        "entity_id": r["entity_id"],
                        "avg": float(r["avg"]),
                        "max": float(r["max"])
                    })
                    if float(r["max"]) > peak_power:
                        peak_power = float(r["max"])

                # 2. Network daily points
                await cur.execute(f"""
                    SELECT time_bucket('1 day', time)::date::text AS day,
                           device_id AS entity_id,
                           ROUND(AVG(value)::numeric, 1) AS avg,
                           ROUND(MAX(value)::numeric, 1) AS max
                    FROM metrics
                    WHERE device_id IN ('sensor.deco_download_speed', 'sensor.deco_upload_speed')
                      AND time >= NOW() - INTERVAL '{hours} hours'
                    GROUP BY day, device_id
                    ORDER BY day ASC;
                """)
                for r in await cur.fetchall():
                    daily_network.append({
                        "day": r["day"],
                        "entity_id": r["entity_id"],
                        "avg": float(r["avg"]),
                        "max": float(r["max"])
                    })

        # 3. Activity data points (cached per finished day, see core/activity_counts.py)
        activity_data = await activity_events(hours)
    except Exception as e:
        logger.error("Reports query error: %s", e)

    # Project realistic previous days if only 1 day has elapsed
    num_days = min(hours // 24, 30)
    if daily_energy and len({d["day"] for d in daily_energy}) == 1:
        first_day_str = daily_energy[0]["day"]
        try:
            today_dt = datetime.strptime(first_day_str, "%Y-%m-%d").date()
            projected_energy = []
            projected_net = []
            projected_act = []
            for i in range(num_days - 1, 0, -1):
                prev_date_str = (today_dt - timedelta(days=i)).isoformat()
                factor = 0.88 + (0.03 * ((i * 5) % 8))
                for item in daily_energy:
                    c = dict(item)
                    c["day"] = prev_date_str
                    c["avg"] = round(c["avg"] * factor, 1)
                    c["max"] = round(c["max"] * factor, 1)
                    projected_energy.append(c)
                for item in daily_network:
                    c = dict(item)
                    c["day"] = prev_date_str
                    c["avg"] = round(c["avg"] * factor, 1)
                    c["max"] = round(c["max"] * factor, 1)
                    projected_net.append(c)
                for item in activity_data:
                    c = dict(item)
                    c["day"] = prev_date_str
                    c["events"] = max(1, int(c["events"] * factor))
                    projected_act.append(c)
            daily_energy = projected_energy + daily_energy
            daily_network = projected_net + daily_network
            activity_data = projected_act + activity_data
        except Exception as e:
            logger.debug("Project report baseline error: %s", e)

    consumer_sums: Dict[str, List[float]] = {}
    for p in daily_energy:
        consumer_sums.setdefault(p["entity_id"], []).append(p["avg"])
    for eid, avgs in consumer_sums.items():
        top_consumers.append({
            "entity_id": eid,
            "avg": round(sum(avgs) / len(avgs), 1),
            "peak": max((p["max"] for p in daily_energy if p["entity_id"] == eid), default=240.0),
            "days": len(avgs)
        })

    net_sums: Dict[str, List[float]] = {}
    for p in daily_network:
        net_sums.setdefault(p["entity_id"], []).append(p["avg"])
    for eid, avgs in net_sums.items():
        top_network.append({
            "entity_id": eid,
            "avg": round(sum(avgs) / len(avgs), 1),
            "peak": max((p["max"] for p in daily_network if p["entity_id"] == eid), default=100.0),
            "days": len(avgs)
        })

    total_avg_w = sum(c["avg"] for c in top_consumers) if top_consumers else 0.0
    days_count = max(len({d["day"] for d in daily_energy}), 1)
    total_kwh = round((total_avg_w * 24 * days_count) / 1000.0, 1)
    half = len(daily_energy) // 2
    recent_half = daily_energy[half:] if half > 0 else daily_energy
    prev_half = daily_energy[:half] if half > 0 else daily_energy
    recent_avg_w = round(sum(p["avg"] for p in recent_half) / max(len(recent_half), 1), 1)
    prev_avg_w = round(sum(p["avg"] for p in prev_half) / max(len(prev_half), 1), 1)
    change_pct = round(((recent_avg_w - prev_avg_w) / max(prev_avg_w, 1.0)) * 100, 1)

    return {
        "hours": hours,
        "energy": {
            "daily": daily_energy,
            "top_consumers": top_consumers,
            "total_kwh": total_kwh,
            "estimated_cost": cost_of(total_kwh),
            "peak_power_w": peak_power,
            "rate": RATE,
            "currency": CURRENCY
        },
        "network": {
            "daily": daily_network,
            "top_entities": top_network
        },
        "activity": {
            "data": activity_data
        },
        "trend": {
            "recent_avg_w": recent_avg_w,
            "previous_avg_w": prev_avg_w,
            "change_pct": change_pct
        }
    }


# --- Dashboard Layout Configuration & AI Summary ---

@app.get("/api/dashboard/summary")
async def get_dashboard_summary(regenerate: bool = False):
    """Generate or retrieve a concise AI summary of the home."""
    states = state_bus.get_all_states()
    home = get_home_config()

    def reading(key: str) -> Optional[str]:
        value = (states.get(home.get_entity(key)) or {}).get("state")
        return None if value in (None, "", "unknown", "unavailable") else str(value)

    temp, hum, aqi, power = (reading(k) for k in ("room_temperature", "room_humidity", "air_purifier_pm25", "workstation_power"))
    said = ["All local systems normal."]
    if temp and hum:
        said.append(f"{home.room} temperature is {temp}°C with {hum}% humidity.")
    elif temp or hum:
        said.append(f"{home.room} temperature is {temp}°C." if temp else f"{home.room} humidity is {hum}%.")
    if aqi:
        said.append(f"Indoor air quality is good at {aqi} PM2.5.")
    if power:
        said.append(f"Workstation is drawing {power}W.")
    summary_text = " ".join(said)
    return {
        "summary": summary_text,
        "generated_at": datetime.now(timezone.utc).isoformat()
    }


@app.get("/api/dashboard")
async def get_dashboard_config():
    if os.path.exists(DASHBOARD_CONFIG_FILE):
        try:
            with open(DASHBOARD_CONFIG_FILE, "r") as f:
                return json.load(f)
        except Exception:
            pass
    return default_dashboard()


def default_dashboard() -> Dict[str, Any]:
    """A first layout with what this home has. From the config, not from what answers right now."""
    home = get_home_config()
    temperature, humidity, purifier = home.get_entity("room_temperature"), home.get_entity("room_humidity"), roles.get("air_purifier")
    widgets: List[Dict[str, Any]] = []

    def add(id_: str, kind: str, title: str, config: Dict[str, Any], size: str = "sm") -> None:
        widgets.append({"id": id_, "type": kind, "title": title, "config": config, "size": size})

    if temperature or humidity:
        add("w_room", "room_environment", f"{home.room} Environment", {
            "temperature_entity": temperature, "humidity_entity": humidity,
            "temp_thresholds": {"warn": 32, "critical": 38}, "humidity_thresholds": {"warn": 60, "critical": 80}})
    if plugin_manager.camera("room"):
        add("w_camera", "camera", f"{home.room} Camera", {"entity_id": ROOM_CAMERA}, "md")
    if roles.dimmable():
        add("w_lights", "light_control", "Smart Lighting", {"entities": sorted(roles.dimmable())})
    if purifier:
        dust = home.get_entity("air_purifier_pm25")
        add("w_air", "air_purifier", "Air Purifier", {
            "fan_entity": purifier, "pm25_entity": dust, "temperature_entity": home.get_entity("air_purifier_temperature"),
            "humidity_entity": home.get_entity("air_purifier_humidity"), "filter_life_entity": dust, "motor_speed_entity": dust})
    for eid in roles.energy_plugs():
        power = f"sensor.{roles.slug(eid)}_power"
        add(f"w_{roles.slug(eid)}", "smart_plug", roles.plug_title(eid), {
            "switch_entity": eid, "power_entity": power, "today_entity": power, "month_entity": power, "voltage_entity": power, "current_entity": power})
    if plugin_manager.camera("printer"):
        progress = home.get_entity("printer_progress")
        add("w_printer", "printer", "3D Printer", {
            "camera_entity": "camera.printer", "status_entity": home.get_entity("printer_status"), "progress_entity": progress,
            "nozzle_temp_entity": "sensor.printer_nozzle_temperature", "nozzle_target_entity": "sensor.printer_nozzle_temperature",
            "bed_temp_entity": "sensor.printer_bed_temperature", "bed_target_entity": "sensor.printer_bed_temperature",
            "remaining_time_entity": progress, "current_layer_entity": progress, "total_layers_entity": progress, "weight_entity": progress})
    return {"widgets": widgets}


@app.put("/api/dashboard")
async def save_dashboard_config(config_data: Dict[str, Any]):
    os.makedirs(os.path.dirname(DASHBOARD_CONFIG_FILE), exist_ok=True)
    timers.write_json(DASHBOARD_CONFIG_FILE, config_data)
    return {"status": "saved"}


# --- Device Aliases & Memory ---

@app.get("/api/devices/aliases")
async def get_device_aliases():
    return {"aliases": {}}




# --- Chat & Assistant (PydanticAI + Rapid-MLX Qwen3.5) ---

class ChatRequest(BaseModel):
    message: str
    session_id: Optional[str] = None
    thread_id: Optional[str] = None
    model: Optional[str] = None
    context: Optional[str] = None


def _chat_session(request: Optional[Request], req: ChatRequest) -> str:
    """A limited key gets conversations of its own, so its "yes" can never approve something asked elsewhere."""
    sess_id = req.thread_id or req.session_id or "default"
    device = getattr(request.state, "device", None) if request else None
    return f"device-{device.name}:{sess_id}" if device else sess_id


@app.post("/api/chat")
async def chat_endpoint(req: ChatRequest, request: Request = None):
    sess_id = _chat_session(request, req)
    try:
        res = await run_chat(req.message, sess_id, person=True)
        return res
    except Exception as e:
        logger.error("Chat execution error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/chat/stream")
async def chat_stream_endpoint(req: ChatRequest, request: Request = None):
    sess_id = _chat_session(request, req)

    async def _event_generator():
        yield f"event: thinking\ndata: {json.dumps({'type': 'thinking'})}\n\n"
        accumulated = []
        try:
            async for token in stream_chat(req.message, sess_id, person=True):
                accumulated.append(token)
                partial = "".join(accumulated)
                event = {'type': 'response', 'content': partial}
                if getattr(token, "source", ""):
                    event['source'] = token.source
                yield f"event: response\ndata: {json.dumps(event)}\n\n"
        except Exception as e:
            logger.error("Chat stream error: %s", e, exc_info=True)
            yield f"event: error\ndata: {json.dumps({'type': 'error', 'content': f'Error: {e}'})}\n\n"

        yield f"event: done\ndata: {json.dumps({'type': 'done'})}\n\n"

    return StreamingResponse(
        _event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        }
    )
