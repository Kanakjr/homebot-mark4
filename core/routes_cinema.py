"""Cinema on the wall display: what to carry on with, what to watch, and the remote for the screen it plays on.

Cinema's own plugin "homebot" does the work (POST /api/homebot with {do: ...}, signed in with CINEMA_MCP_TOKEN);
these routes pass requests on and say plainly what is wrong when Cinema cannot do it.
"""
import logging
import os
from typing import Any, Dict, Literal, Optional
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, Field

from core.kept import Kept
from core.shared_client import SharedClient

logger = logging.getLogger("homebot.cinema")
router = APIRouter(prefix="/api/cinema", tags=["cinema"])

Kind = Literal["movie", "series"]
TITLE = r"^tt\d{1,10}$"
OLD = "Cinema needs its update before HomeBot can use it"
FRESH_S = 30                # the home shelf and title lists, as they are
OLDEST_S = 15 * 60          # and while being renewed behind the answer
kept = Kept()               # also cleared by the cinema tool in core/toolbox when it changes something
# Cinema (Node) drops a quiet connection after 5 s, so ours go first: a POST sent into a closing one fails.
client = SharedClient(timeout=20, limits=httpx.Limits(keepalive_expiry=3.0))


def address() -> str:
    parts = urlsplit(os.getenv("CINEMA_MCP_URL", "http://127.0.0.1:3002/api/mcp"))
    return f"{parts.scheme}://{parts.netloc}/api/homebot"


async def ask(do: str, **args: Any) -> Dict[str, Any]:
    token = os.getenv("CINEMA_MCP_TOKEN")
    if not token:
        raise HTTPException(503, "HomeBot has no key for Cinema yet")
    body = {"do": do, **{k: v for k, v in args.items() if v is not None}}
    try:
        r = await client.get().post(address(), json=body, headers={"Authorization": f"Bearer {token}"})
        reply = r.json() if "json" in r.headers.get("content-type", "") else {}
    except (httpx.HTTPError, ValueError) as e:
        logger.warning("Cinema did not answer %s: %s", do, type(e).__name__)
        raise HTTPException(503, "Cinema isn’t answering") from None
    if r.status_code == 200 and isinstance(reply, dict):
        return reply
    message = reply.get("message") if isinstance(reply, dict) else None
    if not message and r.status_code in (401, 403, 404):    # an older Cinema, or its HomeBot plugin is off
        raise HTTPException(503, OLD)
    # never 401 or 403 from here: the app would take that for a wrong HomeBot key
    raise HTTPException(409 if r.status_code < 500 else 502, message or "Cinema could not do that")


class Title(BaseModel):
    id: str = Field(pattern=TITLE)
    type: Kind


class Play(Title):
    screen: str = Field(max_length=80)
    season: Optional[int] = Field(None, ge=0)
    episode: Optional[int] = Field(None, ge=0)
    from_start: bool = False


class Control(BaseModel):
    screen: str = Field(max_length=80)
    action: Literal["pause", "resume", "seek", "volume", "next", "stop"]
    seconds: Optional[float] = Field(None, ge=0)
    volume: Optional[int] = Field(None, ge=0, le=100)


class Dismiss(Title):
    undo: bool = False


async def shelf(do: str, oldest: float = OLDEST_S, **args: Any) -> Dict[str, Any]:
    """A home shelf or title list: the last one at once, renewed behind it."""
    return await kept.get((do, *sorted(args.items())), lambda: ask(do, **args), FRESH_S, oldest)


async def change(do: str, **args: Any) -> Dict[str, Any]:
    """Something that alters what the shelves show: they are read again, so what was dismissed never comes back.
    Also after a failure, because Cinema may have done it and only the answer was lost."""
    try:
        return await ask(do, **args)
    finally:
        kept.clear()


# For core/rewarm.py: read again now, and wait until it is done.

async def renew_home() -> None:
    if os.getenv("CINEMA_MCP_TOKEN"):
        await shelf("home", oldest=FRESH_S)


async def renew_titles() -> None:
    """The list the Cinema page opens with."""
    if os.getenv("CINEMA_MCP_TOKEN"):
        await shelf("foryou", oldest=FRESH_S, mood="all", type=None)


@router.get("/home")
async def home() -> Dict[str, Any]:
    return await shelf("home")


@router.get("/titles")
async def titles(mood: Literal["all", "scary", "funny", "hindi", "short", "anime", "saved"] = "all", type: Optional[Kind] = None,
                 q: Optional[str] = Query(None, max_length=100)) -> Dict[str, Any]:
    if q and len(q.strip()) >= 2:
        return await ask("search", query=q.strip())
    return await shelf("saved", type=type) if mood == "saved" else await shelf("foryou", mood=mood, type=type)


@router.get("/title/{type}/{imdb_id}")
async def title(type: Kind, imdb_id: str = Path(pattern=TITLE)) -> Dict[str, Any]:
    return await ask("title", id=imdb_id, type=type)


@router.get("/screens")
async def screens() -> Dict[str, Any]:
    return await ask("screens")


@router.post("/play")
async def play(p: Play) -> Dict[str, Any]:
    return await change("play", screen=p.screen, id=p.id, type=p.type, season=p.season, episode=p.episode, fromStart=p.from_start)


@router.post("/control")
async def control(c: Control) -> Dict[str, Any]:
    return await change("control", screen=c.screen, action=c.action, seconds=c.seconds, volume=c.volume)


@router.post("/save")
async def save(t: Title) -> Dict[str, Any]:
    return await change("save", id=t.id, type=t.type)


@router.post("/dismiss")
async def dismiss(t: Dismiss) -> Dict[str, Any]:
    return await change("dismiss", id=t.id, type=t.type, undo=t.undo)
