-- The tables HomeBot needs. docker-compose.yml runs this once, when the database is empty.
-- By hand: psql "$DATABASE_URL" -f db/schema.sql (safe to run again)

-- 0. Extensions (idempotent; the schema below needs both)
CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Devices & Plugins
CREATE TABLE IF NOT EXISTS devices (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    ip VARCHAR(45),
    mac VARCHAR(50),
    plugin_type VARCHAR(50) NOT NULL,  -- 'tapo', 'bambu', 'wiz', 'miio', 'deco', etc.
    model VARCHAR(100),
    room VARCHAR(100),
    capabilities JSONB DEFAULT '[]'::jsonb,
    config JSONB DEFAULT '{}'::jsonb,
    is_online BOOLEAN DEFAULT true,
    last_seen TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plugins (
    name VARCHAR(50) PRIMARY KEY,
    enabled BOOLEAN DEFAULT true,
    config JSONB DEFAULT '{}'::jsonb,
    status VARCHAR(50) DEFAULT 'idle',
    last_error TEXT,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Time-Series Telemetry (Hypertables)
CREATE TABLE IF NOT EXISTS metrics (
    time TIMESTAMPTZ NOT NULL,
    device_id VARCHAR(100) NOT NULL,
    metric_name VARCHAR(50) NOT NULL,
    value DOUBLE PRECISION NOT NULL,
    attributes JSONB
);

-- Turn metrics into hypertable (chunked weekly)
SELECT create_hypertable('metrics', 'time', if_not_exists => TRUE, chunk_time_interval => INTERVAL '7 days');

-- Create index on device_id and metric_name
CREATE INDEX IF NOT EXISTS idx_metrics_device_metric ON metrics (device_id, metric_name, time DESC);

-- Enable TimescaleDB Columnstore Compression (after 7 days)
ALTER TABLE metrics SET (timescaledb.compress, timescaledb.compress_segmentby = 'device_id,metric_name');
SELECT add_compression_policy('metrics', INTERVAL '7 days', if_not_exists => TRUE);

-- 3. Continuous Aggregates (Hourly rollups for charts)
CREATE MATERIALIZED VIEW IF NOT EXISTS metrics_hourly
WITH (timescaledb.continuous) AS
SELECT time_bucket('1 hour', time) AS bucket,
       device_id,
       metric_name,
       AVG(value) AS avg_value,
       MAX(value) AS max_value,
       MIN(value) AS min_value,
       COUNT(*) AS sample_count
FROM metrics
GROUP BY bucket, device_id, metric_name
WITH NO DATA;

SELECT add_continuous_aggregate_policy('metrics_hourly',
    start_offset => INTERVAL '1 month',
    end_offset => INTERVAL '1 hour',
    schedule_interval => INTERVAL '1 hour',
    if_not_exists => TRUE);

-- 4. Automations & Reactor Rules
CREATE TABLE IF NOT EXISTS automations (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    cron VARCHAR(50),
    trigger_type VARCHAR(50) NOT NULL, -- 'cron', 'state_change', 'event', 'threshold'
    trigger_condition JSONB DEFAULT '{}'::jsonb,
    action_type VARCHAR(50) NOT NULL,  -- 'plugin_call', 'notification', 'scene'
    action_payload JSONB DEFAULT '{}'::jsonb,
    enabled BOOLEAN DEFAULT true,
    last_triggered TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Chat Sessions & Messages
CREATE TABLE IF NOT EXISTS chat_sessions (
    id VARCHAR(100) PRIMARY KEY,
    user_id VARCHAR(100) DEFAULT 'default_user',
    title VARCHAR(200),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id BIGSERIAL PRIMARY KEY,
    session_id VARCHAR(100) REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL, -- 'user', 'assistant', 'system', 'tool'
    content TEXT NOT NULL,
    tool_calls JSONB,
    tool_call_id VARCHAR(100),
    name VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id, created_at);

-- 6. Semantic Memories (pgvector)
CREATE TABLE IF NOT EXISTS semantic_memories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category VARCHAR(50) DEFAULT 'preference',
    key TEXT UNIQUE,
    value TEXT,
    fact TEXT NOT NULL,
    embedding vector(384),
    last_accessed_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_memories_embedding ON semantic_memories USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- 7. Skills (saved routines) and Scenes (saved multi-entity states)
CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    trigger JSONB NOT NULL DEFAULT '{"type": "manual"}'::jsonb,
    mode TEXT NOT NULL DEFAULT 'static',   -- 'static' (action list) or 'ai' (prompt run through the agent)
    ai_prompt TEXT NOT NULL DEFAULT '',
    actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    notify BOOLEAN NOT NULL DEFAULT false,
    active BOOLEAN NOT NULL DEFAULT true,
    model TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scenes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT DEFAULT 'sparkles',
    entities JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
