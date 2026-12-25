"""Room modes and lamp colours for the dashboard and the apps. The lists are in core/modes.py and core/colours.py."""
from fastapi import APIRouter, HTTPException

from core import colours, modes

router = APIRouter()


@router.get("/api/modes")
async def list_modes():
    return modes.describe()


@router.get("/api/colours")
async def list_colours():
    return colours.describe()


@router.post("/api/modes/{mode_id}")
async def run_mode(mode_id: str):
    if mode_id not in modes.available():
        raise HTTPException(status_code=404, detail="No such mode")
    return await modes.apply(mode_id)
