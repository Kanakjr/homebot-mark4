"""
HomeBot Local Embeddings Engine
Provides sub-10ms 384-dimensional dense text embeddings using BAAI/bge-small-en-v1.5
running in isolated Apple Silicon / ONNX runtime (.embed_env).
"""

import os
import sys
import json
import asyncio
import logging
from collections import OrderedDict
from typing import List, Optional

logger = logging.getLogger("homebot.embeddings")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_default_worker = os.path.join(BASE_DIR, ".embed_env", "bin", "python")
WORKER_PYTHON = os.getenv("EMBED_WORKER_PYTHON", _default_worker if os.path.exists(_default_worker) else sys.executable)
WORKER_SCRIPT = os.path.join(BASE_DIR, "core", "embed_worker.py")


class EmbeddingClient:
    # Small LRU so the tool router and memory retrieval don't embed the same prompt twice.
    _CACHE_MAX = 256

    def __init__(self):
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._lock = asyncio.Lock()
        self._cache: "OrderedDict[str, List[float]]" = OrderedDict()

    async def _ensure_worker(self) -> None:
        if self._proc is not None and self._proc.returncode is None:
            return

        if not os.path.exists(WORKER_PYTHON) or not os.path.exists(WORKER_SCRIPT):
            logger.error("Embedding worker runtime or script missing: %s, %s", WORKER_PYTHON, WORKER_SCRIPT)
            raise RuntimeError("Embed worker not configured")

        logger.info("Spawning local embedding worker process...")
        self._proc = await asyncio.create_subprocess_exec(
            WORKER_PYTHON,
            WORKER_SCRIPT,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        # Wait for "READY"
        try:
            ready_line = await asyncio.wait_for(self._proc.stdout.readline(), timeout=15.0)
            if not ready_line.decode().startswith("READY"):
                logger.warning("Unexpected worker initial output: %s", ready_line)
        except Exception as e:
            logger.error("Timeout or failure waiting for embedding worker to become READY: %s", e)
            await self.close()
            raise

    async def get_embedding(self, text: str) -> List[float]:
        """Compute a single 384-dimensional vector embedding for text."""
        cleaned = text.strip().replace("\n", " ")
        if not cleaned:
            return [0.0] * 384

        cached = self._cache.get(cleaned)
        if cached is not None:
            self._cache.move_to_end(cleaned)
            return cached

        async with self._lock:
            for attempt in range(2):
                try:
                    await self._ensure_worker()
                    assert self._proc and self._proc.stdin and self._proc.stdout
                    self._proc.stdin.write((cleaned + "\n").encode("utf-8"))
                    await self._proc.stdin.drain()

                    line = await asyncio.wait_for(self._proc.stdout.readline(), timeout=5.0)
                    if not line:
                        raise RuntimeError("Worker process returned EOF")

                    vec = json.loads(line.decode("utf-8"))
                    if isinstance(vec, list) and len(vec) == 384:
                        self._cache[cleaned] = vec
                        if len(self._cache) > self._CACHE_MAX:
                            self._cache.popitem(last=False)
                        return vec
                    logger.warning("Invalid vector dimension received: %d", len(vec) if isinstance(vec, list) else 0)
                    return [0.0] * 384
                except Exception as e:
                    logger.warning("Error getting embedding (attempt %d): %s", attempt + 1, e)
                    await self.close()
                    if attempt == 1:
                        raise

        return [0.0] * 384

    async def get_embeddings_batch(self, texts: List[str]) -> List[List[float]]:
        """Compute embeddings for a batch of strings."""
        results = []
        for t in texts:
            emb = await self.get_embedding(t)
            results.append(emb)
        return results

    async def close(self) -> None:
        """Terminate the worker process."""
        if self._proc is not None:
            try:
                if self._proc.returncode is None:
                    self._proc.terminate()
                    await asyncio.wait_for(self._proc.wait(), timeout=2.0)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
            finally:
                self._proc = None


# Global singleton instance
embedding_client = EmbeddingClient()
