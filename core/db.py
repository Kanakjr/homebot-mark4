"""
HomeBot Database Layer
High-throughput PostgreSQL 16 + TimescaleDB + pgvector asynchronous connection pool and helpers.
"""

import os
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import psycopg
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from core.chat_ids import make_chat_title

logger = logging.getLogger("homebot.db")

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()

_pool: Optional[AsyncConnectionPool] = None


async def get_db_pool() -> AsyncConnectionPool:
    """Get or initialize the global async connection pool."""
    global _pool
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not set. Put it in .env, with a password of your own (see .env.example).")
    if _pool is None or _pool.closed:
        _pool = AsyncConnectionPool(
            DATABASE_URL,
            min_size=2,
            max_size=15,
            open=False,
            kwargs={"row_factory": dict_row}
        )
        await _pool.open()
        logger.info("Connected to TimescaleDB pool (%s)", DATABASE_URL.split("@")[-1])
    return _pool


async def close_db_pool() -> None:
    """Close the global database pool."""
    global _pool
    if _pool is not None and not _pool.closed:
        await _pool.close()
        _pool = None
        logger.info("TimescaleDB pool closed")


async def log_metric(
    entity_id: str,
    metric_name: str,
    value: float,
    unit: Optional[str] = None,
    attributes: Optional[Dict[str, Any]] = None,
    time: Optional[datetime] = None,
) -> None:
    """Log a single time-series metric into the TimescaleDB hypertable."""
    pool = await get_db_pool()
    t = time or datetime.now(timezone.utc)
    attrs = dict(attributes or {})
    if unit:
        attrs["unit"] = unit
    attrs_json = json.dumps(attrs) if attrs else None
    query = """
        INSERT INTO metrics (time, device_id, metric_name, value, attributes)
        VALUES (%s, %s, %s, %s, %s);
    """
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(query, (t, entity_id, metric_name, float(value), attrs_json))
    except Exception as e:
        logger.error("Failed to log metric %s for %s: %s", metric_name, entity_id, e)


async def log_metrics_batch(metrics: List[Dict[str, Any]]) -> None:
    """Batch-insert multiple metric entries in a single transaction."""
    if not metrics:
        return
    pool = await get_db_pool()
    query = """
        INSERT INTO metrics (time, device_id, metric_name, value, attributes)
        VALUES (%s, %s, %s, %s, %s);
    """
    params = []
    now = datetime.now(timezone.utc)
    for m in metrics:
        t = m.get("time") or now
        attrs = dict(m.get("attributes") or {})
        if m.get("unit"):
            attrs["unit"] = m["unit"]
        attrs_json = json.dumps(attrs) if attrs else None
        params.append((
            t,
            m["entity_id"],
            m["metric_name"],
            float(m["value"]),
            attrs_json
        ))
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.executemany(query, params)
    except Exception as e:
        logger.error("Failed to batch insert %d metrics: %s", len(metrics), e)


async def query_metrics_history(
    entity_id: str,
    metric_name: Optional[str] = None,
    hours: int = 24,
    bucket_minutes: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Query time-series telemetry with optional TimescaleDB time_bucket rollup."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            if bucket_minutes:
                if metric_name:
                    query = f"""
                        SELECT time_bucket('{bucket_minutes} minutes', time) AS bucket,
                               device_id AS entity_id,
                               metric_name,
                               AVG(value) AS avg_value,
                               MIN(value) AS min_value,
                               MAX(value) AS max_value
                        FROM metrics
                        WHERE device_id = %s
                          AND metric_name = %s
                          AND time >= NOW() - INTERVAL '{hours} hours'
                        GROUP BY bucket, device_id, metric_name
                        ORDER BY bucket ASC;
                    """
                    await cur.execute(query, (entity_id, metric_name))
                else:
                    query = f"""
                        SELECT time_bucket('{bucket_minutes} minutes', time) AS bucket,
                               device_id AS entity_id,
                               metric_name,
                               AVG(value) AS avg_value,
                               MIN(value) AS min_value,
                               MAX(value) AS max_value
                        FROM metrics
                        WHERE device_id = %s
                          AND time >= NOW() - INTERVAL '{hours} hours'
                        GROUP BY bucket, device_id, metric_name
                        ORDER BY bucket ASC;
                    """
                    await cur.execute(query, (entity_id,))
            else:
                if metric_name:
                    query = f"""
                        SELECT time, device_id AS entity_id, metric_name, value, attributes
                        FROM metrics
                        WHERE device_id = %s
                          AND metric_name = %s
                          AND time >= NOW() - INTERVAL '{hours} hours'
                        ORDER BY time ASC;
                    """
                    await cur.execute(query, (entity_id, metric_name))
                else:
                    query = f"""
                        SELECT time, device_id AS entity_id, metric_name, value, attributes
                        FROM metrics
                        WHERE device_id = %s
                          AND time >= NOW() - INTERVAL '{hours} hours'
                        ORDER BY time ASC;
                    """
                    await cur.execute(query, (entity_id,))
            return await cur.fetchall()


async def upsert_device(
    device_id: str,
    name: str,
    plugin: str,
    ip_address: Optional[str] = None,
    mac_address: Optional[str] = None,
    model: Optional[str] = None,
    is_online: bool = True,
) -> None:
    """Insert or update a registered device in the database."""
    pool = await get_db_pool()
    query = """
        INSERT INTO devices (id, name, plugin_type, ip, mac, model, is_online, last_seen)
        VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            plugin_type = EXCLUDED.plugin_type,
            ip = COALESCE(EXCLUDED.ip, devices.ip),
            mac = COALESCE(EXCLUDED.mac, devices.mac),
            model = COALESCE(EXCLUDED.model, devices.model),
            is_online = EXCLUDED.is_online,
            last_seen = NOW();
    """
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(query, (device_id, name, plugin, ip_address, mac_address, model, is_online))
    except Exception as e:
        logger.error("Failed to upsert device %s: %s", device_id, e)


async def get_all_devices() -> List[Dict[str, Any]]:
    """Retrieve all registered devices from the database."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("SELECT * FROM devices ORDER BY name ASC;")
            return await cur.fetchall()


async def save_chat_turn(
    session_id: str,
    role: str,
    content: str,
    tool_calls: Optional[Any] = None,
) -> None:
    """Save a chat message turn to the database."""
    pool = await get_db_pool()
    tc_json = json.dumps(tool_calls) if tool_calls else None
    query = """
        INSERT INTO chat_messages (session_id, role, content, tool_calls, created_at)
        VALUES (%s, %s, %s, %s, NOW());
    """
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            # The first user message names the conversation; later turns never rename it.
            title = make_chat_title(content) if role == "user" else None
            await cur.execute(
                """
                INSERT INTO chat_sessions (id, title, created_at, updated_at)
                VALUES (%s, %s, NOW(), NOW())
                ON CONFLICT (id) DO UPDATE
                    SET updated_at = NOW(),
                        title = COALESCE(chat_sessions.title, EXCLUDED.title);
                """,
                (session_id, title)
            )
            await cur.execute(query, (session_id, role, content, tc_json))


async def get_chat_turns(session_id: str, limit: int = 50) -> List[Dict[str, Any]]:
    """Retrieve chat history turns for a given session."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id, role, content, tool_calls, created_at
                FROM (
                    SELECT id, role, content, tool_calls, created_at
                    FROM chat_messages
                    WHERE session_id = %s
                    ORDER BY created_at DESC
                    LIMIT %s
                ) sub
                ORDER BY created_at ASC;
                """,
                (session_id, limit)
            )
            return await cur.fetchall()


# --- Skills / Routines ---

async def get_all_skills() -> List[Dict[str, Any]]:
    """Retrieve all defined skills."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                SELECT id, name, description, trigger, mode, ai_prompt, actions, notify, active, model
                FROM skills
                ORDER BY name ASC;
            """)
            return await cur.fetchall()


async def get_skill(skill_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve a single skill by ID."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                SELECT id, name, description, trigger, mode, ai_prompt, actions, notify, active, model
                FROM skills
                WHERE id = %s;
            """, (skill_id,))
            return await cur.fetchone()


async def upsert_skill(data: Dict[str, Any]) -> Dict[str, Any]:
    """Create or update a skill."""
    pool = await get_db_pool()
    skill_id = data["id"]
    name = data.get("name", skill_id)
    description = data.get("description", "")
    trigger = json.dumps(data.get("trigger", {"type": "manual"}))
    mode = data.get("mode", "static")
    ai_prompt = data.get("ai_prompt", "")
    actions = json.dumps(data.get("actions", []))
    notify = bool(data.get("notify", False))
    active = bool(data.get("active", True))
    model = data.get("model")

    query = """
        INSERT INTO skills (id, name, description, trigger, mode, ai_prompt, actions, notify, active, model, updated_at)
        VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s::jsonb, %s, %s, %s, NOW())
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            trigger = EXCLUDED.trigger,
            mode = EXCLUDED.mode,
            ai_prompt = EXCLUDED.ai_prompt,
            actions = EXCLUDED.actions,
            notify = EXCLUDED.notify,
            active = EXCLUDED.active,
            model = EXCLUDED.model,
            updated_at = NOW()
        RETURNING id, name, description, trigger, mode, ai_prompt, actions, notify, active, model;
    """
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(query, (skill_id, name, description, trigger, mode, ai_prompt, actions, notify, active, model))
            return await cur.fetchone()


async def delete_skill(skill_id: str) -> bool:
    """Delete a skill."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM skills WHERE id = %s;", (skill_id,))
            return cur.rowcount > 0


async def toggle_skill(skill_id: str, active: bool) -> Optional[Dict[str, Any]]:
    """Toggle a skill's active state."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                UPDATE skills
                SET active = %s, updated_at = NOW()
                WHERE id = %s
                RETURNING id, name, description, trigger, mode, ai_prompt, actions, notify, active, model;
            """, (active, skill_id))
            return await cur.fetchone()


# --- Scenes ---

async def get_all_scenes() -> List[Dict[str, Any]]:
    """Retrieve all saved scenes."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                SELECT id, name, icon, entities, TO_CHAR(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS ts
                FROM scenes
                ORDER BY name ASC;
            """)
            return await cur.fetchall()


async def get_scene(scene_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve a single scene by ID."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                SELECT id, name, icon, entities, TO_CHAR(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS ts
                FROM scenes
                WHERE id = %s;
            """, (scene_id,))
            return await cur.fetchone()


async def upsert_scene(scene_id: str, name: str, icon: str, entities: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Create or update a scene."""
    pool = await get_db_pool()
    entities_json = json.dumps(entities)
    query = """
        INSERT INTO scenes (id, name, icon, entities, updated_at)
        VALUES (%s, %s, %s, %s::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            icon = EXCLUDED.icon,
            entities = EXCLUDED.entities,
            updated_at = NOW()
        RETURNING id, name, icon, entities, TO_CHAR(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS ts;
    """
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(query, (scene_id, name, icon, entities_json))
            return await cur.fetchone()


async def delete_scene(scene_id: str) -> bool:
    """Delete a saved scene."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM scenes WHERE id = %s;", (scene_id,))
            return cur.rowcount > 0


# --- Semantic Memory & pgvector ---

async def get_all_memory_facts() -> List[Dict[str, Any]]:
    """Retrieve all stored user memory facts."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                SELECT key, value
                FROM semantic_memories
                WHERE key IS NOT NULL
                ORDER BY updated_at DESC;
            """)
            return await cur.fetchall()


async def get_memory_fact(key: str) -> Optional[Dict[str, Any]]:
    """Retrieve a specific memory fact by key."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("""
                SELECT id, key, value, fact, category, TO_CHAR(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS updated_at
                FROM semantic_memories
                WHERE key = %s;
            """, (key,))
            return await cur.fetchone()


async def upsert_memory_fact(
    key: str,
    value: str,
    category: str = "preference",
    embedding: Optional[List[float]] = None,
) -> Dict[str, Any]:
    """Create or update a semantic memory fact with optional pgvector embedding."""
    pool = await get_db_pool()
    fact_text = f"{key.replace('_', ' ').capitalize()}: {value}"
    vec_str = f"[{','.join(str(x) for x in embedding)}]" if embedding else None

    if vec_str:
        query = """
            INSERT INTO semantic_memories (key, value, fact, category, embedding, updated_at)
            VALUES (%s, %s, %s, %s, %s::vector, NOW())
            ON CONFLICT (key) DO UPDATE SET
                value = EXCLUDED.value,
                fact = EXCLUDED.fact,
                category = EXCLUDED.category,
                embedding = EXCLUDED.embedding,
                updated_at = NOW()
            RETURNING id, key, value, fact, category;
        """
        params = (key, value, fact_text, category, vec_str)
    else:
        query = """
            INSERT INTO semantic_memories (key, value, fact, category, updated_at)
            VALUES (%s, %s, %s, %s, NOW())
            ON CONFLICT (key) DO UPDATE SET
                value = EXCLUDED.value,
                fact = EXCLUDED.fact,
                category = EXCLUDED.category,
                updated_at = NOW()
            RETURNING id, key, value, fact, category;
        """
        params = (key, value, fact_text, category)

    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(query, params)
            return await cur.fetchone()


async def delete_memory_fact(key: str) -> bool:
    """Delete a memory fact by key."""
    pool = await get_db_pool()
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute("DELETE FROM semantic_memories WHERE key = %s;", (key,))
            return cur.rowcount > 0


async def search_memory_by_vector(
    embedding: List[float],
    limit: int = 5,
    min_similarity: float = 0.25,
) -> List[Dict[str, Any]]:
    """Retrieve top-K semantically relevant memory facts using pgvector cosine distance."""
    if not embedding or len(embedding) != 384:
        return []

    pool = await get_db_pool()
    vec_str = f"[{','.join(str(x) for x in embedding)}]"
    query = """
        SELECT key, value, fact, category, (1 - (embedding <=> %s::vector)) AS similarity
        FROM semantic_memories
        WHERE embedding IS NOT NULL
        ORDER BY embedding <=> %s::vector ASC
        LIMIT %s;
    """
    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(query, (vec_str, vec_str, limit))
            rows = await cur.fetchall()
            return [r for r in rows if r.get("similarity", 0) >= min_similarity]


