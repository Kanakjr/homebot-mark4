"""Who is on the home network."""
from core.toolbox import Offline, plugin_fn, tool


@tool(slow=True)
async def network_clients() -> dict:
    """Devices connected to the home Wi-Fi and wired network right now: how many, and their names."""
    clients = await plugin_fn("get_network_clients")()
    if not clients:        # the router always lists something, so nothing means it did not answer
        raise Offline("the router did not answer")
    names = sorted({str(c.get("name") or "unnamed") for c in clients if c.get("online", True)})
    return {"connected": len(names), "names": names}
