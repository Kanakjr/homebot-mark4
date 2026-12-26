"""Films and series, through the Cinema server's MCP endpoint (CINEMA_MCP_URL, CINEMA_MCP_TOKEN)."""
import os
from typing import List, Literal, Optional

import httpx

from core import routes_cinema
from core.toolbox import tool

Kind = Literal["movie", "series"]


def enabled() -> bool:
    return bool(os.getenv("CINEMA_MCP_TOKEN"))


async def mcp(name: str, **args) -> str:
    url = os.getenv("CINEMA_MCP_URL", "http://127.0.0.1:3002/api/mcp")
    headers = {"Authorization": f"Bearer {os.environ['CINEMA_MCP_TOKEN']}",
               "Accept": "application/json, text/event-stream"}
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": name, "arguments": {k: v for k, v in args.items() if v is not None}}}
    async with httpx.AsyncClient(timeout=45) as client:
        response = await client.post(url, json=body, headers=headers)
        response.raise_for_status()
        reply = response.json()
    if "error" in reply:
        return f"FAILED: {reply['error'].get('message')}"
    result = reply["result"]
    text = "\n".join(c.get("text", "") for c in result.get("content", []))
    return ("FAILED: " if result.get("isError") else "") + text


@tool()
async def cinema_find(action: Literal["search", "discover", "similar", "details"], query: Optional[str] = None,
                      imdb_id: Optional[str] = None, type: Optional[Kind] = None, genres: Optional[List[str]] = None,
                      min_rating: Optional[float] = None, year_from: Optional[int] = None, year_to: Optional[int] = None,
                      language: Optional[str] = None,
                      sort: Optional[Literal["rating", "popularity", "votes", "newest"]] = None) -> str:
    """Find films and series: search by title, discover by filters, similar to or details of an imdb_id.
    Before suggesting something they have not seen, check cinema_mine history. Say about a title only what the
    result says."""
    if action == "search":
        return await mcp("search_titles", query=query, type=type) if query else "Search for what?"
    if action == "discover":
        return await mcp("discover_titles", type=type or "movie", genres=genres, min_rating=min_rating,
                         year_from=year_from, year_to=year_to, language=language, sort=sort)
    if not imdb_id:
        return "Needs an imdb_id: search first."
    return await mcp("similar_titles" if action == "similar" else "get_title", imdb_id=imdb_id, type=type)


@tool()
async def cinema_mine(action: Literal["continue_watching", "history", "downloads", "upcoming", "library"],
                      query: Optional[str] = None, days: Optional[int] = None) -> str:
    """Their own viewing: resume list (the last thing watched), history, downloads, new episodes, library."""
    if action == "history":
        return await mcp("watch_history", query=query, days=days, limit=15)
    if action == "library":
        return await mcp("list_library", query=query, limit=20)
    name = {"continue_watching": "continue_watching", "downloads": "get_downloads", "upcoming": "upcoming_episodes"}
    return await mcp(name[action], **({"limit": 8} if action == "continue_watching" else {}))


@tool(confirm={"download": "download it to the server and use disk space",
               "follow": "follow the show: new episodes from now on, or the whole season if one is given"})
async def cinema_get(action: Literal["save", "download", "count_season", "follow"], imdb_id: str, type: Kind = "movie",
                     season: Optional[int] = None, episode: Optional[int] = None) -> str:
    """Save a title to their list, download a movie or episode, or follow a series. Before following a whole
    season, call count_season and tell them how many episodes that is."""
    if action != "count_season":
        # by voice or chat: the app's shelves must not go on showing what was there before
        try:
            return await _change(action, imdb_id, type, season, episode)
        finally:
            routes_cinema.kept.clear()
    # Cinema only counts until told to confirm
    return await mcp("follow_show", imdb_id=imdb_id, seasons=[season]) if season else "Which season?"


async def _change(action: str, imdb_id: str, type: str, season: Optional[int], episode: Optional[int]) -> str:
    if action == "save":
        saved = await mcp("add_to_library", imdb_id=imdb_id, type=type)
        if saved.startswith("FAILED"):
            return saved
        return saved + "\nBookmarked only, NOT downloaded, so it may not be ready to watch. Say so and offer to download it."
    if action == "follow":
        return await mcp("follow_show", imdb_id=imdb_id, seasons=[season] if season else None, confirm=True)
    return await mcp("download_title", imdb_id=imdb_id, type=type, season=season, episode=episode)
