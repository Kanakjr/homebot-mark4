"""Spotify and the Echo speakers behind one tool."""
from typing import Literal, Optional

from core.toolbox import plugin_fn, tool


@tool()
async def music(action: Literal["what", "play", "pause", "next", "previous", "volume", "devices"],
                query: Optional[str] = None, speaker: Literal["spotify", "echo"] = "spotify",
                volume: Optional[int] = None) -> object:
    """Play and control music.

    Args:
        query: song, artist or playlist, with play; leave out to carry on when they just want some music
        speaker: echo only if they ask for the Echo or Alexa
        volume: percent, with volume (Echo only)
    """
    echo = speaker == "echo"
    if action == "what":
        return await plugin_fn("spotify_now_playing")()
    if action == "devices":
        return await plugin_fn("alexa_list_devices" if echo else "spotify_list_devices")()
    if action == "volume":
        if volume is None:
            return "Say how loud, as a percent. Nothing changed."
        return await plugin_fn("alexa_set_volume")(volume=volume)
    if action == "play" and query:
        return await plugin_fn("alexa_play_music" if echo else "spotify_search_and_play")(query=query)
    return await plugin_fn("alexa_control" if echo else "spotify_control")(action=action)
