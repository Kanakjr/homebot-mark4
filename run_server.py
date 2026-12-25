"""
HomeBot Unified Server & Transparent Proxy
Binds FastAPI directly to port 8321, and provides a zero-overhead async TCP bridge
on port 8322 so all legacy/dashboard requests seamlessly hit the same engine.
"""

import os
from pathlib import Path
from dotenv import load_dotenv

# Load local environment configuration
_root = Path(__file__).resolve().parent
_env_file = _root / ".env"
if _env_file.is_file():
    load_dotenv(_env_file, override=False)

import asyncio
import logging
import uvicorn
from core.server import app

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
from core.log_redaction import install_log_redaction
install_log_redaction()
logger = logging.getLogger("homebot.runner")


async def pipe_streams(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    try:
        while not reader.at_eof():
            data = await reader.read(8192)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
            await writer.wait_closed()
        except Exception:
            pass


async def proxy_connection(client_reader: asyncio.StreamReader, client_writer: asyncio.StreamWriter):
    """Bridge port 8322 connections directly to port 8321."""
    try:
        server_reader, server_writer = await asyncio.open_connection("127.0.0.1", 8321)
        await asyncio.gather(
            pipe_streams(client_reader, server_writer),
            pipe_streams(server_reader, client_writer),
        )
    except Exception as e:
        logger.debug("Proxy bridge error: %s", e)
        client_writer.close()


async def run_proxy():
    proxy_server = await asyncio.start_server(proxy_connection, "0.0.0.0", 8322)
    logger.info("Transparent bridge listening on port 8322 -> 8321")
    async with proxy_server:
        await proxy_server.serve_forever()


async def main():
    config = uvicorn.Config(app, host="0.0.0.0", port=8321, log_level="info")
    server = uvicorn.Server(config)

    logger.info("Starting HomeBot Core Server (8321) & Bridge (8322)...")
    await asyncio.gather(
        server.serve(),
        run_proxy(),
    )


if __name__ == "__main__":
    asyncio.run(main())
