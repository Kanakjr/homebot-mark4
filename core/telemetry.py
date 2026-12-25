"""
HomeBot Observability & Telemetry Engine.
Integrates OpenTelemetry + Arize Phoenix for:
end-to-end tracing of LLM reasoning, context retrieval and tool calls.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional

from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider, ReadableSpan, SpanProcessor
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SimpleSpanProcessor
from opentelemetry.trace import StatusCode, Span

logger = logging.getLogger("homebot.telemetry")

PHOENIX_COLLECTOR_URL = os.getenv("PHOENIX_COLLECTOR_URL", "http://127.0.0.1:6006/v1/traces")
PHOENIX_DB_PATH = Path(os.getenv("PHOENIX_DB_PATH", os.path.expanduser("~/.phoenix/phoenix.db")))

_IS_INITIALIZED = False
_TRACER: Optional[trace.Tracer] = None


class BotOnlySpanProcessor(SpanProcessor):
    """
    Dedicated filter processor that drops all web framework & REST API polling spans
    (FastAPI endpoints, route serialization, dependencies, HTTP requests),
    forwarding ONLY bot-related reasoning, context retrieval and tool executions.
    """
    def __init__(self, delegate: SpanProcessor):
        self.delegate = delegate

    def on_start(self, span, parent_context=None):
        self.delegate.on_start(span, parent_context)

    def on_end(self, span: ReadableSpan):
        name = getattr(span, "name", "")
        # Drop all API endpoints, HTTP routes, and FastAPI internal spans
        if (
            name.startswith(("GET ", "POST ", "PUT ", "DELETE ", "OPTIONS ", "HEAD ", "fastapi.", "http.", "asgi."))
            or "/api/" in name
            or "fastapi" in name
        ):
            return

        # Explicitly allow bot-related spans
        attrs = getattr(span, "attributes", {}) or {}
        is_bot = (
            name.startswith("homebot.")
            or name in ("ChatCompletion", "agent.run")
            or "openinference.span.kind" in attrs
            or "llm.model_name" in attrs
            or "user.prompt" in attrs
        )
        if not is_bot:
            return

        self.delegate.on_end(span)

    def shutdown(self):
        self.delegate.shutdown()

    def force_flush(self, timeout_millis: int = 30000) -> bool:
        return self.delegate.force_flush(timeout_millis)


def clean_api_traces() -> int:
    """Purge all non-bot API endpoint, route, and framework traces from Phoenix SQLite database."""
    if not PHOENIX_DB_PATH.is_file():
        return 0

    try:
        conn = sqlite3.connect(str(PHOENIX_DB_PATH))
        cursor = conn.cursor()
        cursor.execute(
            """
            DELETE FROM spans 
            WHERE (
                name LIKE 'GET %' 
                OR name LIKE 'POST %' 
                OR name LIKE 'OPTIONS%' 
                OR name LIKE 'fastapi.%' 
                OR name LIKE '%/api/%'
            )
            AND id NOT IN (SELECT span_rowid FROM span_annotations WHERE span_rowid IS NOT NULL);
            """
        )
        deleted_count = cursor.rowcount
        cursor.execute("DELETE FROM traces WHERE id NOT IN (SELECT DISTINCT trace_rowid FROM spans);")
        conn.commit()
        cursor.execute("VACUUM;")
        conn.close()
        if deleted_count > 0:
            logger.info("Purged %d background API traces from Phoenix DB.", deleted_count)
        return deleted_count
    except Exception as e:
        logger.warning("Failed to clean API traces from Phoenix DB: %s", e)
        return 0


def init_telemetry(service_name: str = "homebot", project_name: str = "homebot") -> trace.Tracer:
    """Initialize OpenTelemetry tracer provider, OpenInference processors, and OTLP exporter to Phoenix."""
    global _IS_INITIALIZED, _TRACER
    if _IS_INITIALIZED and _TRACER is not None:
        return _TRACER

    try:
        # Purge legacy API traces on initialization
        clean_api_traces()

        resource = Resource.create({
            "service.name": service_name,
            "project.name": project_name,
            "environment": "production",
            "host.platform": "apple-silicon-m4",
        })

        provider = TracerProvider(resource=resource)

        # Hook OpenInference PydanticAI span processor
        try:
            from openinference.instrumentation.pydantic_ai import OpenInferenceSpanProcessor
            provider.add_span_processor(OpenInferenceSpanProcessor())
        except Exception as e:
            logger.debug("OpenInferenceSpanProcessor setup notice: %s", e)

        # Exporter to Phoenix OTLP HTTP receiver wrapped in BotOnlySpanProcessor
        try:
            exporter = OTLPSpanExporter(endpoint=PHOENIX_COLLECTOR_URL, timeout=5)
            batch_processor = BatchSpanProcessor(exporter, max_queue_size=512, schedule_delay_millis=500)
            # Filter strictly: forward only bot & LLM spans, drop web framework polling
            provider.add_span_processor(BotOnlySpanProcessor(batch_processor))
        except Exception as e:
            logger.warning("Failed to initialize OTLPSpanExporter to Phoenix: %s", e)

        trace.set_tracer_provider(provider)

        # Instrument OpenAI / Rapid-MLX client
        try:
            from openinference.instrumentation.openai import OpenAIInstrumentor
            OpenAIInstrumentor().instrument(tracer_provider=provider)
            logger.info("OpenAI client instrumented with OpenInference.")
        except Exception as e:
            logger.debug("OpenAIInstrumentor notice: %s", e)

        _TRACER = trace.get_tracer("homebot.core")
        _IS_INITIALIZED = True
        logger.info("✅ HomeBot Telemetry & Phoenix bot-only tracing initialized (Collector: %s)", PHOENIX_COLLECTOR_URL)
        return _TRACER
    except Exception as exc:
        logger.exception("Failed to initialize OpenTelemetry tracer provider: %s", exc)
        _TRACER = trace.get_tracer("homebot.noop")
        return _TRACER


def get_tracer() -> trace.Tracer:
    """Get the active HomeBot tracer, initializing if necessary."""
    global _TRACER
    if _TRACER is None:
        _TRACER = init_telemetry()
    return _TRACER


@contextmanager
def trace_span(
    name: str,
    attributes: Optional[Dict[str, Any]] = None,
    kind: trace.SpanKind = trace.SpanKind.INTERNAL,
) -> Generator[Span, None, None]:
    """Context manager for tracing arbitrary function blocks with metadata."""
    tracer = get_tracer()
    with tracer.start_as_current_span(name, kind=kind) as span:
        if attributes:
            for k, v in attributes.items():
                if v is not None:
                    # OTEL attributes must be primitives or lists of primitives
                    if isinstance(v, (str, int, float, bool)):
                        span.set_attribute(k, v)
                    else:
                        span.set_attribute(k, json.dumps(v))
        try:
            yield span
            span.set_status(StatusCode.OK)
        except Exception as exc:
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, str(exc))
            raise
