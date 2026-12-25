"""One small client for Transmission's RPC (TRANSMISSION_URL)."""
import logging
import os
from typing import Any, Dict, Optional

import httpx

logger = logging.getLogger("homebot.transmission")
_session_id: Optional[str] = None


async def rpc(method: str, arguments: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """The reply, or {} when Transmission cannot be reached."""
    global _session_id
    url = f"{os.getenv('TRANSMISSION_URL', 'http://localhost:9091')}/transmission/rpc"
    payload: Dict[str, Any] = {"method": method, **({"arguments": arguments} if arguments else {})}
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            headers = {"X-Transmission-Session-Id": _session_id or ""}
            response = await client.post(url, headers=headers, json=payload)
            if response.status_code == 409:     # it hands out the session id this way
                _session_id = response.headers.get("X-Transmission-Session-Id")
                response = await client.post(url, headers={"X-Transmission-Session-Id": _session_id or ""}, json=payload)
            return response.json() if response.status_code == 200 else {}
    except Exception as e:
        logger.debug("Transmission %s failed: %s", method, e)
        return {}
