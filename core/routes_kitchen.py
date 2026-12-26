"""The kitchen for the apps. The rules are in core/kitchen.py."""
from typing import Any, Callable, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core import kitchen

router = APIRouter(prefix="/api/kitchen", tags=["kitchen"])


class Day(BaseModel):
    date: str
    recipe: Optional[str] = None        # without one: another dinner of the same kind


class Have(BaseModel):
    item: str
    have: bool


class Cook(BaseModel):
    action: Literal["start", "next", "back", "go", "timer", "more", "finish", "stop"]
    recipe: Optional[str] = None
    pan: bool = False
    minutes: Optional[float] = Field(None, gt=0, le=120)
    step: Optional[int] = Field(None, ge=0, le=40)


class Mine(BaseModel):
    recipe: str
    minutes: Optional[int] = None


def _do(what: Callable[..., Any], *args: Any) -> dict:
    try:
        what(*args)
        return kitchen.describe()
    except kitchen.No as e:
        raise HTTPException(status_code=400, detail=str(e)[:1].upper() + str(e)[1:] + ".")


@router.get("")
async def state():
    return _do(lambda: None)


@router.get("/book")
async def book():
    """Recipes, fish and cooker settings. They only change with an update."""
    try:
        return kitchen.book()
    except kitchen.No as e:
        raise HTTPException(status_code=503, detail=str(e))


@router.post("/day")
async def set_day(body: Day):
    return _do(kitchen.set_day, body.date, body.recipe)


@router.post("/have")
async def set_have(body: Have):
    return _do(kitchen.set_have, body.item, body.have)


@router.post("/cook")
async def cook(body: Cook):
    return _do(kitchen.cook, body.action, body.recipe, body.pan, body.minutes, body.step)


@router.post("/minutes")
async def keep_minutes(body: Mine):
    return _do(kitchen.keep_minutes, body.recipe, body.minutes)
