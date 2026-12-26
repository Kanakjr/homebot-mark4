"""
HomeBot Plugin Manager
Loads, manages, and polls all hardware and integration plugins.
"""

import asyncio
import logging
from typing import Any, Callable, Dict, List, Optional
from core import modes, protected
from core.plugin_base import BasePlugin
from core.state_bus import state_bus
from core.db import upsert_device

logger = logging.getLogger("homebot.plugin_manager")


class PluginManager:
    """Orchestrates plugin lifecycles, background polling loops, and tool aggregation."""

    def __init__(self):
        self._plugins: Dict[str, BasePlugin] = {}
        self._poll_tasks: Dict[str, asyncio.Task] = {}
        self._entity_plugin_map: Dict[str, str] = {}
        self._running = False

    def register(self, plugin: BasePlugin) -> None:
        """Register a plugin instance with the manager."""
        self._plugins[plugin.id] = plugin
        logger.info("Registered plugin: %s (%s)", plugin.name, plugin.id)

    def get_plugin(self, plugin_id: str) -> Optional[BasePlugin]:
        """Get a plugin instance by ID."""
        return self._plugins.get(plugin_id)

    def get_all_plugins(self) -> List[BasePlugin]:
        """Return all registered plugin instances."""
        return list(self._plugins.values())

    def camera(self, kind: str) -> Optional[BasePlugin]:
        """The plugin with the "room" or "printer" camera, if one is on."""
        return next((p for p in self._plugins.values() if p.camera == kind), None)

    async def start(self) -> None:
        """Initialize all registered plugins and start their polling loops."""
        self._running = True
        await state_bus.start()

        for pid, plugin in self._plugins.items():
            try:
                logger.info("Setting up plugin: %s", plugin.name)
                ok = await plugin.setup()
                if ok:
                    plugin.is_ready = True
                    for entity in plugin.get_entities():
                        eid = entity["entity_id"]
                        self._entity_plugin_map[eid] = pid
                        await state_bus.set_state(
                            entity_id=eid,
                            state=entity.get("state", "unknown"),
                            attributes=entity.get("attributes", {}),
                            name=entity.get("name"),
                            plugin=pid,
                        )
                else:
                    logger.warning("Plugin %s failed setup; will retry in background poll loop", plugin.id)
                # Always start poll task so transient hardware failures recover automatically
                task = asyncio.create_task(self._run_poll_loop(plugin))
                self._poll_tasks[pid] = task
            except Exception as e:
                logger.error("Exception during setup of plugin %s: %s", pid, e, exc_info=True)
                task = asyncio.create_task(self._run_poll_loop(plugin))
                self._poll_tasks[pid] = task

    async def stop(self) -> None:
        """Stop all polling tasks and teardown plugins."""
        self._running = False
        for pid, task in self._poll_tasks.items():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        self._poll_tasks.clear()

        for pid, plugin in self._plugins.items():
            try:
                await plugin.teardown()
            except Exception as e:
                logger.error("Error tearing down plugin %s: %s", pid, e)

        await state_bus.stop()
        logger.info("PluginManager stopped")

    async def _run_poll_loop(self, plugin: BasePlugin) -> None:
        """Background polling loop for an individual plugin."""
        while self._running:
            try:
                await asyncio.sleep(plugin.poll_interval)
                if not plugin.is_ready:
                    try:
                        ok = await plugin.setup()
                        if ok:
                            plugin.is_ready = True
                            logger.info("Plugin %s recovered and initialized successfully!", plugin.id)
                            for entity in plugin.get_entities():
                                eid = entity["entity_id"]
                                self._entity_plugin_map[eid] = plugin.id
                                await state_bus.set_state(
                                    entity_id=eid,
                                    state=entity.get("state", "unknown"),
                                    attributes=entity.get("attributes", {}),
                                    name=entity.get("name"),
                                    plugin=plugin.id,
                                )
                    except Exception as e:
                        logger.debug("Plugin %s retry setup failed: %s", plugin.id, e)
                    if not plugin.is_ready:
                        continue

                metrics = await plugin.poll()
                if metrics:
                    await self._publish_metrics(plugin, metrics)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("Error in polling loop for %s: %s", plugin.id, e)

    async def _publish_metrics(self, plugin: BasePlugin, metrics: List[Dict[str, Any]]) -> None:
        """Publish polled metrics to the unified StateBus with proper semantic typing."""
        if not metrics:
            return
        for m in metrics:
            eid = m.get("entity_id")
            if not eid:
                continue
            self._entity_plugin_map[eid] = plugin.id
            val = m.get("value")

            # Rich semantic state preservation (e.g. playing/paused/idle for media players, or explicit status)
            attr_state = m.get("state") or m.get("attributes", {}).get("state")
            if attr_state and (attr_state == "unavailable" or eid.startswith("media_player.") or str(attr_state).lower() in ("playing", "paused", "idle", "buffering", "standby")):
                state_str = str(attr_state).lower()
            elif isinstance(val, (int, float)):
                if val == 1.0 and "state" in m.get("metric_name", ""):
                    state_str = "on"
                elif val == 0.0 and "state" in m.get("metric_name", ""):
                    state_str = "off"
                else:
                    state_str = str(val)
            else:
                state_str = str(val) if val is not None else "unknown"

            entity_name = (
                m.get("attributes", {}).get("friendly_name")
                or m.get("name")
                or next((e.get("name") for e in plugin.get_entities() if e.get("entity_id") == eid), None)
            )
            await state_bus.set_state(
                entity_id=eid,
                state=state_str,
                attributes=m.get("attributes", {}),
                name=entity_name,
                plugin=plugin.id,
            )

    async def execute_action(
        self,
        entity_id: str,
        action: str,
        params: Optional[Dict[str, Any]] = None,
    ) -> Any:
        """Route an action to the plugin managing the entity."""
        protected.check(entity_id, action)

        pid = self._entity_plugin_map.get(entity_id)
        plugin = self._plugins.get(pid) if pid else None
        if not plugin:
            # Fallback scan across all plugins
            for p in self._plugins.values():
                if any(e["entity_id"] == entity_id for e in p.get_entities()):
                    plugin = p
                    self._entity_plugin_map[entity_id] = p.id
                    break

        if not plugin:
            raise ValueError(f"No active plugin found for entity: {entity_id}")

        from core import fades          # it needs this module itself
        await modes.before_action(entity_id)
        action, params = fades.switching_on(entity_id, action, params)
        # keep_corner is for the corner lamp rule in core/modes.py, not for the lamp
        state_bus.mark_action(entity_id)
        try:
            result = await plugin.handle_action(entity_id, action, {k: v for k, v in (params or {}).items() if k != "keep_corner"})
        finally:
            state_bus.mark_action(entity_id)    # the refresh below must reach the apps even if nothing changed
        if not (isinstance(result, dict) and result.get("success") is False):
            modes.after_action(entity_id, action, params)
            fades.changed(entity_id, params)

        # Immediate background refresh so state_bus gets updated without waiting for periodic poll
        async def _quick_refresh():
            await asyncio.sleep(0.3)
            try:
                refreshed = await plugin.poll()
                if refreshed:
                    await self._publish_metrics(plugin, refreshed)
            except Exception as ex:
                logger.debug("Post-action refresh for %s failed: %s", plugin.id, ex)

        asyncio.create_task(_quick_refresh())
        return result

    def get_all_tools(self) -> List[Callable]:
        """Aggregate all AI tools exposed across all registered plugins."""
        tools: List[Callable] = []
        for plugin in self._plugins.values():
            if plugin.is_ready:
                tools.extend(plugin.get_tools())
        return tools


# Global singleton instance
plugin_manager = PluginManager()
