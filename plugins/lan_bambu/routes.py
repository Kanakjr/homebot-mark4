"""Recent prints of the printer: the list, their pictures and their 3D shapes."""
import time

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from core.plugin_manager import plugin_manager

router = APIRouter()


@router.get("/api/printer/prints")
async def printer_prints():
    """The newest prints, newest first, and which of them is printing now."""
    bambu = plugin_manager.get_plugin("lan_bambu")
    if not bambu:
        return {"current": None, "prints": []}
    t = bambu._latest_telemetry
    fresh = time.time() - t["last_seen"] < 60
    now = bambu.shelf.find(t["subtask_name"]) if fresh and t["gcode_state"].lower() in ("running", "pause", "prepare") else None
    return {"current": now["id"] if now else None,
            "prints": [{k: p[k] for k in ("id", "title", "plate", "started", "minutes", "grams", "picture")} | {"model": bool(p.get("model"))}
                       for p in bambu.shelf.prints]}


@router.get("/api/printer/prints/{print_id}/picture.png")
async def printer_print_picture(print_id: str):
    bambu = plugin_manager.get_plugin("lan_bambu")
    path = bambu.shelf.picture_path(print_id) if bambu else None
    if not path:
        raise HTTPException(status_code=404, detail="No picture of that print")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "private, max-age=604800"})


@router.get("/api/printer/prints/{print_id}/model")
async def printer_print_model(print_id: str):
    """The outside lines of every layer, to be drawn in 3D; see plugins/lan_bambu/shape.py."""
    bambu = plugin_manager.get_plugin("lan_bambu")
    path = bambu.shelf.model_path(print_id) if bambu else None
    if not path:
        raise HTTPException(status_code=404, detail="No 3D shape of that print")
    return FileResponse(path, media_type="application/octet-stream", headers={"Cache-Control": "private, max-age=604800"})
