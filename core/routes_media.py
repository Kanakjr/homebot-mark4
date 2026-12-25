"""Transmission downloads for the dashboard. Films and series themselves live in Cinema."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core.transmission import rpc

router = APIRouter(prefix="/api/media", tags=["media"])


def _torrent_status_label(status: int) -> str:
    return {
        0: "stopped",
        1: "queued_verify",
        2: "verifying",
        3: "queued_download",
        4: "downloading",
        5: "queued_seed",
        6: "seeding",
    }.get(status, "unknown")


class AddTorrentRequest(BaseModel):
    url: str = Field(..., description="Magnet link or torrent URL")


class TorrentActionRequest(BaseModel):
    action: str = Field(..., description="Action: 'pause' or 'resume'")


@router.get("/downloads")
async def media_downloads():
    """List all Transmission torrents with status, progress, and speeds."""
    data = await rpc("torrent-get", {
        "fields": ["id", "name", "status", "percentDone", "rateDownload",
                   "rateUpload", "eta", "totalSize", "sizeWhenDone",
                   "uploadedEver", "downloadedEver", "addedDate", "error", "errorString"]
    })
    torrents = data.get("arguments", {}).get("torrents", [])
    items = []
    for t in torrents:
        items.append({
            "id": t["id"],
            "name": t.get("name", "Unknown"),
            "status": _torrent_status_label(t.get("status", -1)),
            "progress": round(t.get("percentDone", 0) * 100, 1),
            "download_speed": t.get("rateDownload", 0),
            "upload_speed": t.get("rateUpload", 0),
            "eta": t.get("eta", -1),
            "size": t.get("sizeWhenDone", 0),
            "downloaded": t.get("downloadedEver", 0),
            "uploaded": t.get("uploadedEver", 0),
            "added": t.get("addedDate", 0),
            "error": t.get("error", 0),
            "error_string": t.get("errorString", ""),
        })
    return {"torrents": items, "count": len(items)}


@router.post("/downloads")
async def media_add_download(req: AddTorrentRequest):
    """Add a torrent to Transmission by URL or magnet link."""
    result = await rpc("torrent-add", {"filename": req.url})
    added = result.get("arguments", {}).get("torrent-added")
    if added:
        return {"status": "added", "name": added.get("name"), "id": added.get("id")}
    dup = result.get("arguments", {}).get("torrent-duplicate")
    if dup:
        return {"status": "duplicate", "name": dup.get("name")}
    raise HTTPException(status_code=400, detail="Failed to add torrent")


@router.post("/downloads/{torrent_id}/action")
async def media_torrent_action(torrent_id: int, req: TorrentActionRequest):
    """Pause or resume a torrent."""
    method = "torrent-stop" if req.action == "pause" else "torrent-start"
    result = await rpc(method, {"ids": [torrent_id]})
    return {
        "status": "ok",
        "action": req.action,
        "torrent_id": torrent_id,
        "result": result.get("result", "unknown")
    }
