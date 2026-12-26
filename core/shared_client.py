"""One kept HTTP client for calls made all the time, instead of a new client and connection for each."""
import asyncio
from typing import Any, Optional

import httpx


class SharedClient:
    def __init__(self, **options: Any):
        self._options = options
        self._client: Optional[httpx.AsyncClient] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def get(self) -> httpx.AsyncClient:
        """Made at first use. A client belongs to the event loop it was made on, so another loop gets its own."""
        loop = asyncio.get_running_loop()
        if self._client is None or self._loop is not loop or self._client.is_closed:
            self._client, self._loop = httpx.AsyncClient(**self._options), loop
        return self._client

    async def close(self) -> None:
        client, self._client = self._client, None
        if client and self._loop is asyncio.get_running_loop():
            await client.aclose()
