"""The Music page: crates of records from what is really played, playlists as tapes, when music is on, and songs for a mood.

Everything comes from Spotify and from HomeBot's own record of what played. Playing goes through the usual
media_player.spotify action; only a mood starts playing by itself.
"""
import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Dict, Iterable, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from core.db import get_db_pool
from core.kept import Kept
from core.state_bus import state_bus

logger = logging.getLogger("homebot.music")
router = APIRouter(prefix="/api/music", tags=["music"])

PLAYER = "media_player.spotify"
MODEL = "gemini-3.5-flash-lite"
FILM = re.compile(r"motion picture|soundtrack|\bOST\b|original score|[(\[]from\b", re.I)
SAMPLE = timedelta(seconds=60)      # readings come every few seconds while music plays; a longer gap is not listening
SONGS = 12                          # most songs a mood plays

_kept = Kept()
OLDEST = 24 * 3600                  # shelves may be a day old; anything older is made again first


async def keep(key: str, seconds: float, make: Callable[[], Awaitable[Any]]) -> Any:
    """The last answer, renewed behind it after `seconds`; an older one again when making a new one fails."""
    try:
        return await _kept.get(key, make, seconds, max(seconds, OLDEST))
    except HTTPException:
        had = _kept.last(key)
        if had is not None:
            return had
        raise


def spotify() -> Any:
    from core.plugin_manager import plugin_manager
    plugin = plugin_manager.get_plugin("media_spotify")
    if not plugin or not plugin.is_ready:
        raise HTTPException(503, "Spotify isn’t connected")
    return plugin


async def get(path: str, **params: Any) -> Dict[str, Any]:
    r = await spotify()._make_api_request("GET", path, params=params or None)
    if r is None or r.status_code != 200:
        raise HTTPException(502, "Spotify didn’t answer")
    return r.json()


async def pages(path: str, most: int = 200) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    while len(out) < most:
        page = await get(path, limit=50, offset=len(out))
        out += page.get("items") or []
        if not page.get("next") or not page.get("items"):
            break
    return [x for x in out if x][:most]


def art(images: Optional[List[Dict[str, Any]]], around: int = 300) -> Optional[str]:
    """The picture nearest the size that is shown (Spotify lists 640, 300 and 64)."""
    sized = [i for i in images or [] if i.get("url")]
    return min(sized, key=lambda i: abs((i.get("width") or 640) - around))["url"] if sized else None


def song(t: Dict[str, Any]) -> Dict[str, Any]:
    album = t.get("album") or {}
    return {"uri": t["uri"], "title": t.get("name") or "", "artist": ", ".join(a["name"] for a in t.get("artists") or []),
            "album": album.get("name") or "", "art": art(album.get("images"), 640), "seconds": (t.get("duration_ms") or 0) // 1000}


def songs(tracks: Iterable[Optional[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Playable songs, each once. The same recording on two albums counts as one."""
    out, seen = [], set()
    for t in tracks:
        if not t or not str(t.get("uri") or "").startswith("spotify:track:"):
            continue
        s = song(t)
        name = (s["title"].lower(), s["artist"].lower())
        if name not in seen:
            seen.add(name)
            out.append(s)
    return out


def is_film(t: Dict[str, Any]) -> bool:
    return bool(FILM.search(f"{t.get('name') or ''} {(t.get('album') or {}).get('name') or ''}"))


async def crates() -> Dict[str, Any]:
    async def top(span: str) -> List[Dict[str, Any]]:
        return (await get("/me/top/tracks", time_range=span, limit=50)).get("items") or []

    month, half, year, recent, liked, albums, lists = await asyncio.gather(
        top("short_term"), top("medium_term"), top("long_term"), get("/me/player/recently-played", limit=50),
        pages("/me/tracks", 400), pages("/me/albums", 50), pages("/me/playlists"))
    film = songs(t for t in [*month, *half, *year, *(x.get("track") or {} for x in liked)] if is_film(t))
    boxes = [("repeat", "On repeat", "Last 4 weeks", songs(month)), ("film", "Film songs", "The ones you play most", film[:50]),
             ("always", "Always yours", "The whole year", songs(year)),
             ("recent", "Just played", "Latest first", songs(x.get("track") for x in recent.get("items") or []))]
    return {
        "crates": [{"id": i, "name": n, "note": d, "songs": s} for i, n, d, s in boxes if s],
        "albums": [{"uri": a["uri"], "name": a.get("name") or "", "by": ", ".join(x["name"] for x in a.get("artists") or []),
                    "count": a.get("total_tracks") or 0, "art": art(a.get("images"), 640)} for a in (x.get("album") or {} for x in albums) if a.get("uri")],
        "tapes": [{"uri": p["uri"], "name": p.get("name") or "Untitled", "by": (p.get("owner") or {}).get("display_name") or "",
                   "count": (p.get("tracks") or p.get("items") or {}).get("total") or 0, "art": art(p.get("images"))} for p in lists if p.get("uri")],
    }


def by_hour(readings: Iterable[Tuple[datetime, float]], tz: Any) -> List[float]:
    """Minutes of music in each hour of the day, all days added up."""
    minutes = [0.0] * 24
    before: Optional[Tuple[datetime, float]] = None
    for at, value in readings:
        if before and before[1] > 0:
            minutes[before[0].astimezone(tz).hour] += min(at - before[0], SAMPLE).total_seconds() / 60
        before = (at, value)
    return minutes


async def hours() -> Dict[str, Any]:
    from core.routes_history import _tz
    async with (await get_db_pool()).connection() as conn, conn.cursor() as cur:
        await cur.execute("SELECT time, value FROM metrics WHERE device_id = %s AND metric_name = 'state' AND time > %s ORDER BY time",
                          (PLAYER, datetime.now(timezone.utc) - timedelta(days=365)))
        rows = await cur.fetchall()
    first = next((r["time"] for r in rows if r["value"] > 0), None)
    return {"minutes": [round(m, 1) for m in by_hour(((r["time"], r["value"]) for r in rows), _tz())] if first else [],
            "since": first.timestamp() if first else None}


# For core/rewarm.py: read again when an hour old, and wait until it is done.

async def renew_shelves() -> None:
    spotify()                       # raises until the plugin is ready, which can be a while
    await _kept.get("crates", crates, 3600, 3600)


async def renew_hours() -> None:
    await _kept.get("hours", hours, 3600, 3600)


@router.get("")
async def music() -> Dict[str, Any]:
    shelves, when = await asyncio.gather(keep("crates", 3600, crates), keep("hours", 6 * 3600, hours), return_exceptions=True)
    if isinstance(shelves, BaseException):
        raise shelves
    if isinstance(when, BaseException):
        logger.warning("listening hours are missing: %s", type(when).__name__)
        when = {"minutes": [], "since": None}
    return {**shelves, "hours": when}


@router.get("/next")
async def coming() -> Dict[str, Any]:
    """The songs after this one. Empty when nothing is playing."""
    queue = (await get("/me/player/queue")).get("queue") or []
    return {"songs": songs(queue)[:12]}


# --- Songs for a mood ---

class Mood(BaseModel):
    text: str = Field(min_length=2, max_length=200)


ASK = """Pick songs for one person's mood. They wrote: {text}
Artists they play most: {artists}.
Choose {n} real, well-known recordings that fit the mood, in a good playing order. Lean on their taste, but the mood comes first:
if they name an artist, a language, a film or an era, keep to it. No more than two songs by the same artist unless they asked for that artist.
"line" is one short, plain sentence about the set, without quoting them back and without pet names."""
SHAPE = {"type": "object", "required": ["line", "songs"], "properties": {
    "line": {"type": "string"},
    "songs": {"type": "array", "items": {"type": "object", "required": ["title", "artist"], "properties": {"title": {"type": "string"}, "artist": {"type": "string"}}}}}}


async def choose(text: str, artists: List[str]) -> Dict[str, Any]:
    from core import spend
    from core.live import make_client
    client = make_client()
    r = await asyncio.wait_for(client.aio.models.generate_content(
        model=MODEL, contents=ASK.format(text=json.dumps(text, ensure_ascii=False), artists=", ".join(artists) or "unknown", n=SONGS + 4),
        config={"response_mime_type": "application/json", "response_json_schema": SHAPE}), 15)
    if r.usage_metadata:
        await spend.save("music_mood", MODEL, spend.tokens_of(r.usage_metadata))
    return json.loads(r.text or "{}")


def _words(s: str) -> set:
    return set(re.findall(r"\w+", s.lower()))


async def find(wanted: Dict[str, str]) -> Optional[Dict[str, Any]]:
    """The song on Spotify, or None: only a result that shares both title and artist counts."""
    title, artist = str(wanted.get("title") or "")[:100], str(wanted.get("artist") or "")[:100]
    try:
        found = (await get("/search", q=f"{title} {artist}", type="track", limit=5))["tracks"]["items"]
    except (HTTPException, KeyError):
        return None
    for t in found:
        if t and _words(title) & _words(t.get("name") or "") and _words(artist) & _words(" ".join(a["name"] for a in t.get("artists") or [])):
            return t
    return None


@router.post("/mood")
async def mood(m: Mood) -> Dict[str, Any]:
    plugin = spotify()
    try:
        artists = await keep("artists", 24 * 3600, lambda: get("/me/top/artists", time_range="medium_term", limit=15))
        picked = await choose(m.text.strip(), [a["name"] for a in artists.get("items") or []])
    except HTTPException:
        raise
    except Exception as e:
        logger.warning("no songs for the mood: %s", type(e).__name__)
        raise HTTPException(502, "I couldn’t think of songs just now. Try again.") from None
    few = asyncio.Semaphore(4)

    async def look(w: Dict[str, str]) -> Optional[Dict[str, Any]]:
        async with few:
            return await find(w)
    wanted = [w for w in picked.get("songs") or [] if isinstance(w, dict)][:SONGS + 4]
    playing = songs(await asyncio.gather(*(look(w) for w in wanted)))[:SONGS]
    if not playing:
        raise HTTPException(409, "I couldn’t find songs for that on Spotify")
    try:
        await plugin.handle_action(PLAYER, "play", {"uris": [s["uri"] for s in playing]})
        state_bus.mark_action(PLAYER)       # not through execute_action: tell the live connections
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None
    return {"line": str(picked.get("line") or "")[:160], "songs": playing}
