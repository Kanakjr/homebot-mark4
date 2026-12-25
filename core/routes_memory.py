"""
HomeBot Semantic Memory Router
Backed by TimescaleDB PostgreSQL + pgvector (384-dimensional dense vectors).
Provides persistent user preference storage, fact retrieval, and semantic search.
"""

import logging
from typing import List, Optional
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from core.db import (
    get_all_memory_facts,
    get_memory_fact,
    upsert_memory_fact,
    delete_memory_fact,
    search_memory_by_vector,
)
from core.embeddings import embedding_client

logger = logging.getLogger("homebot.routes_memory")

router = APIRouter(tags=["memory"])


class MemoryCreateRequest(BaseModel):
    key: str
    value: str
    category: Optional[str] = "preference"


@router.get("/api/memory")
async def list_memories():
    """List all stored memory facts matching the dashboard MemoryResponse schema."""
    facts = await get_all_memory_facts()
    return {"facts": facts}


@router.post("/api/memory")
async def add_or_update_memory(req: MemoryCreateRequest):
    """Add or update a semantic memory fact and calculate its dense vector embedding."""
    k = req.key.strip()
    v = req.value.strip()
    if not k or not v:
        raise HTTPException(status_code=400, detail="Key and value must not be empty")

    embedding = None
    try:
        fact_text = f"{k.replace('_', ' ').capitalize()}: {v}"
        embedding = await embedding_client.get_embedding(fact_text)
    except Exception as e:
        logger.warning("Could not calculate vector embedding for memory '%s': %s", k, e)

    fact = await upsert_memory_fact(
        key=k,
        value=v,
        category=req.category or "preference",
        embedding=embedding,
    )
    return {"status": "ok", "key": k, "fact": fact}


@router.delete("/api/memory/{key:path}")
async def remove_memory(key: str):
    """Delete a memory fact by key."""
    deleted = await delete_memory_fact(key)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Memory key '{key}' not found")
    return {"status": "ok", "key": key}


@router.get("/api/memory/search")
async def search_memories(q: str = Query(..., description="Query to semantically search")):
    """Perform a pgvector cosine similarity search across long-term memories."""
    try:
        query_vector = await embedding_client.get_embedding(q)
        results = await search_memory_by_vector(query_vector, limit=5, min_similarity=0.2)
        return {"query": q, "results": results}
    except Exception as e:
        logger.error("Semantic search failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
