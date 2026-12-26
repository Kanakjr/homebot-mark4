"""
HomeBot Unified StateBus & Event Engine
Provides in-memory state caching, async pub/sub for SSE real-time streaming,
and batched persistence into TimescaleDB metrics hypertable.
"""

import asyncio
import logging
import collections
from datetime import datetime, timezone, timedelta
from typing import Any, AsyncGenerator, Dict, List, Optional, Set
from core import roles
from core.db import log_metrics_batch, upsert_device

logger = logging.getLogger("homebot.statebus")

# A metric is written when its value changes, and at least this often while it does not.
METRIC_HEARTBEAT_SECONDS = 300
# The energy and bandwidth charts AVG() the raw rows of these entities, so they need
# every poll: with only changes and heartbeats, busy minutes would outweigh quiet ones.
NETWORK_SPEED = frozenset({"sensor.deco_download_speed", "sensor.deco_upload_speed"})


def every_sample(entity_id: str) -> bool:
    return entity_id in NETWORK_SPEED or entity_id in roles.energy_plugs()


class Listener(asyncio.Queue):
    """One live connection's events. overflowed is set once it has missed one: what it shows is then wrong for
    good, so its connection must be ended; the client connects again and gets a full snapshot."""

    def __init__(self, maxsize: int):
        super().__init__(maxsize)
        self.overflowed = asyncio.Event()


class StateBus:
    """Central state registry, SSE pub/sub dispatcher, and metrics aggregator."""

    def __init__(self):
        self._states: Dict[str, Dict[str, Any]] = {}
        self.aliases: Dict[str, List[str]] = {}     # source entity -> names that mirror it
        self._subscribers: Set[Listener] = set()
        self.acted: Dict[str, str] = {}             # entity -> when something was last done to it
        self._metric_queue: asyncio.Queue[Dict[str, Any]] = asyncio.Queue()
        # (entity, metric) -> (value, when) of the last row written
        self._last_written: Dict[tuple, tuple] = {}
        self._pruned_at: Optional[datetime] = None
        self._event_history: collections.deque = collections.deque(maxlen=1000)
        self._flush_task: Optional[asyncio.Task] = None
        self._running = False

    async def start(self) -> None:
        """Start background persistence worker."""
        if not self._running:
            self._running = True
            self._flush_task = asyncio.create_task(self._metrics_flush_loop())
            logger.info("StateBus started with background TimescaleDB metrics flusher")

    async def stop(self) -> None:
        """Stop background worker and flush remaining metrics."""
        self._running = False
        if self._flush_task:
            self._flush_task.cancel()
            try:
                await self._flush_task
            except asyncio.CancelledError:
                pass
            self._flush_task = None
        await self._flush_metrics_batch()
        logger.info("StateBus stopped")

    def get_state(self, entity_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve the current state of an entity."""
        return self._states.get(entity_id)

    def get_all_states(self) -> Dict[str, Dict[str, Any]]:
        """Retrieve a copy of all current entity states."""
        return dict(self._states)

    def get_entities_by_domain(self, domain: str) -> List[Dict[str, Any]]:
        """Retrieve all entities belonging to a specific domain (e.g. light, switch, sensor)."""
        return [
            state for eid, state in self._states.items()
            if eid.startswith(f"{domain}.") or state.get("domain") == domain
        ]

    async def set_state(
        self,
        entity_id: str,
        state: str,
        attributes: Optional[Dict[str, Any]] = None,
        name: Optional[str] = None,
        plugin: Optional[str] = None,
        persist_metrics: bool = True,
    ) -> Dict[str, Any]:
        """
        Update entity state in memory, dispatch to all SSE listeners,
        and queue numerical attributes for TimescaleDB storage.
        """
        for alias in self.aliases.get(entity_id, ()):
            await self.set_state(alias, state, attributes, name=name, plugin="alias", persist_metrics=False)
        now = datetime.now(timezone.utc)
        current = self._states.get(entity_id, {})
        new_attrs = {**(current.get("attributes") or {}), **(attributes or {})}
        entity_domain = entity_id.split(".")[0] if "." in entity_id else "sensor"

        entity_data = {
            "entity_id": entity_id,
            "state": state,
            "domain": entity_domain,
            "name": name or current.get("name") or entity_id,
            "plugin": plugin or current.get("plugin") or "core",
            "attributes": new_attrs,
            "last_updated": now.isoformat(),
        }
        self._states[entity_id] = entity_data

        # Broadcast state change to SSE subscribers
        event = {
            "event_type": "state_changed",
            "entity_id": entity_id,
            "new_state": entity_data,
            "old_state": current,
            "timestamp": now.isoformat(),
        }
        self._broadcast_event(event)

        # Record state transition into historical ring buffer
        old_state_str = current.get("state")
        if old_state_str != state:
            self._event_history.appendleft({
                "entity_id": entity_id,
                "old_state": str(old_state_str) if old_state_str is not None else "unknown",
                "new_state": str(state),
                "event_type": "state_change",
                "details": f"{entity_data['name']} turned {state}" if state in ("on", "off") else f"{entity_data['name']} set to {state}",
                "ts": now.strftime("%Y-%m-%dT%H:%M:%S"),
            })

        # Queue telemetry metrics into TimescaleDB
        if persist_metrics:
            # 0. Offline and back again. Forgetting what was written means the first
            # reading after an outage is stored even if it equals the one before it.
            was_offline = current.get("state") == "unavailable"
            if (state == "unavailable") != was_offline:
                for key in [k for k in self._last_written if k[0] == entity_id]:
                    del self._last_written[key]
                if not every_sample(entity_id):
                    await self._queue_metric({
                        "time": now,
                        "entity_id": entity_id,
                        "metric_name": "available",
                        "value": 0.0 if state == "unavailable" else 1.0,
                        "unit": None,
                        "attributes": None,
                    })

            # 1. State value if numerical (e.g. sensor numbers) or binary (1.0/0.0)
            metric_val = None
            if state.lower() in ("on", "open", "true", "active", "playing", "printing"):
                metric_val = 1.0
            elif state.lower() in ("off", "closed", "false", "idle", "paused", "standby"):
                metric_val = 0.0
            else:
                try:
                    metric_val = float(state)
                except (ValueError, TypeError):
                    metric_val = None

            if metric_val is not None:
                await self._queue_metric({
                    "time": now,
                    "entity_id": entity_id,
                    "metric_name": "state",
                    "value": metric_val,
                    "unit": new_attrs.get("unit_of_measurement"),
                    "attributes": new_attrs,
                })

            # 2. Extract numerical attributes (e.g. current_consumption, power, temperature, humidity, pm25)
            for attr_k, attr_v in new_attrs.items():
                if isinstance(attr_v, (int, float)) and not isinstance(attr_v, bool):
                    await self._queue_metric({
                        "time": now,
                        "entity_id": entity_id,
                        "metric_name": attr_k,
                        "value": float(attr_v),
                        "unit": self._infer_unit(attr_k, new_attrs),
                        "attributes": None,
                    })

        return entity_data

    async def _queue_metric(self, row: Dict[str, Any]) -> None:
        """Queue a row if its value changed or its heartbeat is due."""
        entity_id, now = row["entity_id"], row["time"]
        if not every_sample(entity_id):
            key = (entity_id, row["metric_name"])
            last = self._last_written.get(key)
            if last and last[0] == row["value"] and (now - last[1]).total_seconds() < METRIC_HEARTBEAT_SECONDS:
                return
            self._last_written[key] = (row["value"], now)
            self._prune_last_written(now)
        await self._metric_queue.put(row)

    def _prune_last_written(self, now: datetime) -> None:
        """Drop entries past their heartbeat (they no longer suppress anything)."""
        if self._pruned_at and (now - self._pruned_at).total_seconds() < METRIC_HEARTBEAT_SECONDS:
            return
        self._pruned_at = now
        cutoff = now - timedelta(seconds=METRIC_HEARTBEAT_SECONDS)
        self._last_written = {k: v for k, v in self._last_written.items() if v[1] > cutoff}

    def get_recent_events(self, hours: int = 24, limit: int = 200) -> List[Dict[str, Any]]:
        """Return historical events from memory ring buffer with fallback to current states."""
        cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
        cutoff_str = cutoff.strftime("%Y-%m-%dT%H:%M:%S")

        events = [
            e for e in self._event_history
            if e["ts"] >= cutoff_str
        ]

        if len(events) < 5:
            now_str = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
            for eid, s in self._states.items():
                domain = s.get("domain", eid.split(".")[0])
                if domain in ("light", "switch", "fan", "binary_sensor", "sensor", "device_tracker"):
                    events.append({
                        "entity_id": eid,
                        "old_state": "unavailable",
                        "new_state": str(s.get("state", "unknown")),
                        "event_type": "state_change",
                        "details": f"{s.get('name') or eid} initialized to {s.get('state', 'unknown')}",
                        "ts": now_str,
                    })
                    if len(events) >= limit:
                        break

        return events[:limit]

    def _infer_unit(self, attr_name: str, attrs: Dict[str, Any]) -> Optional[str]:
        """Infer measurement unit based on attribute name."""
        k = attr_name.lower()
        if "temp" in k:
            return "°C"
        elif "hum" in k:
            return "%"
        elif "power" in k or "watt" in k or "consumption" in k:
            return "W"
        elif "kwh" in k or "energy" in k:
            return "kWh"
        elif "volt" in k:
            return "V"
        elif "amp" in k:
            return "A"
        elif "pm2" in k or "aqi" in k:
            return "µg/m³"
        elif "speed" in k or "rate" in k:
            return "KB/s"
        return attrs.get(f"{attr_name}_unit") or attrs.get("unit_of_measurement")

    def mark_action(self, entity_id: str) -> None:
        """Note that something was done to it, so live connections pass on its next update (core/repeats.py)."""
        self.acted[entity_id] = datetime.now(timezone.utc).isoformat()
        for alias in self.aliases.get(entity_id, ()):
            self.mark_action(alias)

    def listen(self, maxsize: int) -> Listener:
        q = Listener(maxsize)
        self._subscribers.add(q)
        return q

    def drop(self, q: Listener) -> None:
        self._subscribers.discard(q)

    def _broadcast_event(self, event: Dict[str, Any]) -> None:
        """Push event to all active SSE listener queues."""
        stale = set()
        for q in self._subscribers:
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                stale.add(q)
        for q in stale:
            logger.warning("a live connection fell behind and will be ended")
            self.drop(q)
            q.overflowed.set()

    async def subscribe(self) -> AsyncGenerator[Dict[str, Any], None]:
        """Subscribe to live state events (generator for FastAPI SSE StreamingResponse)."""
        q = self.listen(100)
        try:
            while self._running:
                event = await q.get()
                if q.overflowed.is_set():       # the queue is full here, so this is reached at once
                    return
                yield event
        finally:
            self.drop(q)

    async def _metrics_flush_loop(self) -> None:
        """Continuously batches queued telemetry metrics and flushes to TimescaleDB."""
        while self._running:
            try:
                await asyncio.sleep(2.0)
                await self._flush_metrics_batch()
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Error in StateBus metrics flush loop: %s", e)

    async def _flush_metrics_batch(self) -> None:
        """Drain queue and execute batch insert into TimescaleDB."""
        batch: List[Dict[str, Any]] = []
        while not self._metric_queue.empty() and len(batch) < 500:
            try:
                batch.append(self._metric_queue.get_nowait())
            except asyncio.QueueEmpty:
                break

        if batch:
            try:
                await log_metrics_batch(batch)
            except Exception as e:
                logger.error("Failed to flush batch of %d metrics to TimescaleDB: %s", len(batch), e)


# Global singleton instance
state_bus = StateBus()
