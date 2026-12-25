"""The Bambu 3D printer behind one tool."""
from typing import Literal, Optional

from core.toolbox import plugin_fn, tool


@tool(chat_only=("stop",), confirm={"stop": "cancel the current 3D print (it cannot be resumed)"})
async def printer(action: Literal["status", "pause", "resume", "light_on", "light_off", "speed", "stop"],
                  speed: Optional[Literal["silent", "standard", "sport", "ludicrous"]] = None) -> object:
    """The 3D printer: progress, pause, resume, chamber light, speed."""
    if action == "status":
        return await plugin_fn("get_3d_printer_status")()
    if action in ("light_on", "light_off"):
        return await plugin_fn("toggle_printer_chamber_light")(state=action == "light_on")
    if action == "speed":
        return await plugin_fn("set_printer_speed")(speed=speed) if speed else "Which speed? Nothing changed."
    return await plugin_fn(f"{action}_3d_printer")()
