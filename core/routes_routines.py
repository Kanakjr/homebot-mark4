"""Automatic routines and timers for the dashboard and the apps. The rules are in core/routines.py and core/timers.py."""
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core import quick_commands, routines, timers

router = APIRouter()


class Switch(BaseModel):
    on: bool


class Pause(BaseModel):
    paused: bool


class NewTimer(BaseModel):
    kind: Literal["do", "remind", "say"]        # say: the whole thing in words
    text: str = Field("", max_length=200)
    minutes: Optional[float] = Field(None, gt=0, le=7 * 24 * 60)


@router.get("/api/routines")
async def list_routines():
    return routines.describe()


@router.post("/api/routines/pause")
async def pause_routines(body: Pause):
    routines.pause(body.paused)
    return routines.describe()


@router.post("/api/routines/{routine_id}")
async def switch_routine(routine_id: str, body: Switch):
    if routine_id not in routines.ROUTINES:
        raise HTTPException(status_code=404, detail="No such routine")
    routines.switch(routine_id, body.on)
    return routines.describe()


@router.post("/api/timers")
async def add_timer(body: NewTimer):
    if body.kind == "say":
        command = quick_commands.match(body.text)
        if not command or command.tool != "timer" or command.args["action"] in ("list", "cancel"):
            raise HTTPException(status_code=400, detail="I did not understand that. Try: lights off at 11 pm")
        answer = await quick_commands.run(body.text)
        said = answer[0].replace("That did not work: ", "NOT DONE: ", 1) if answer else "NOT DONE: that did not work."
    elif body.minutes is None:
        raise HTTPException(status_code=422, detail="minutes is missing")
    else:
        said = timers.add(body.kind, body.text, body.minutes * 60)
    if said.startswith("NOT DONE"):
        raise HTTPException(status_code=400, detail=said.split(": ", 1)[1])
    return routines.describe()


@router.delete("/api/timers/{timer_id}")
async def cancel_timer(timer_id: str):
    if not any(t["id"] == timer_id for t in timers.listed()):
        raise HTTPException(status_code=404, detail="No such timer")
    timers.cancel(timer_id)
    return routines.describe()
