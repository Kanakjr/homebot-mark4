"""
HomeBot TP-Link Deco Local Plugin
Direct RSA-PKCS1v1.5 + AES-CBC RPC client for Deco Mesh router (set DECO_HOST or `host` in plugins.yaml).
Tracks client presence, bandwidth down/up rates, and mesh node health.
"""

import os
import logging
from typing import Any, Callable, Dict, List, Optional
from plugins.lan_deco.deco_client import DecoClient
from core.plugin_base import BasePlugin

logger = logging.getLogger("homebot.plugin.deco")


class DecoPlugin(BasePlugin):
    id = "lan_deco"
    name = "TP-Link Deco Mesh"
    description = "Direct local RPC for TP-Link Deco mesh router presence and network telemetry"
    version = "2.0.0"
    icon = "wifi"
    poll_interval = 20  # Poll every 20 seconds

    def __init__(self, config: Optional[Dict[str, Any]] = None):
        super().__init__(config)
        self.host = self.config.get("host") or os.getenv("DECO_HOST", "http://192.168.1.1")
        self.username = self.config.get("username") or os.getenv("DECO_USERNAME", "admin")
        self.password = self.config.get("password") or os.getenv("DECO_PASSWORD", "")
        self.client: Optional[DecoClient] = None
        self.cached_nodes: List[Dict[str, Any]] = []
        self.cached_clients: List[Dict[str, Any]] = []
        self._poll_count = 0

    async def setup(self) -> bool:
        if not self.password:
            logger.info("Deco password not configured; skipping Deco Mesh Plugin.")
            return False

        logger.info("Initializing Deco Mesh Plugin at %s...", self.host)
        try:
            self.client = DecoClient(self.host, self.username, self.password)
            nodes = await self.client.list_devices()
            clients = await self.client.list_clients()
            self.cached_nodes = nodes
            self.cached_clients = clients

            # Register mesh router summary entities
            self.register_entity(
                entity_id="sensor.deco_connected_clients",
                name="Deco Connected Clients",
                domain="sensor",
                state=str(len(clients)),
                attributes={"unit_of_measurement": "clients"}
            )
            self.register_entity(
                entity_id="sensor.deco_download_speed",
                name="Network Download Speed",
                domain="sensor",
                state="0",
                attributes={"unit_of_measurement": "KB/s"}
            )
            self.register_entity(
                entity_id="sensor.deco_upload_speed",
                name="Network Upload Speed",
                domain="sensor",
                state="0",
                attributes={"unit_of_measurement": "KB/s"}
            )

            # Register mesh nodes
            for node in nodes:
                mac_clean = node.get("mac", "").lower().replace("-", "_").replace(":", "_")
                name = node.get("nickname") or node.get("custom_nickname") or node.get("device_model") or "Deco Node"
                self.register_entity(
                    entity_id=f"device_tracker.deco_{mac_clean}",
                    name=f"Deco ({name})",
                    domain="device_tracker",
                    state="home" if node.get("inet_status") == "online" else "not_home",
                    attributes=node
                )
            return True
        except Exception as e:
            logger.warning("Deco plugin setup failed: %s", e)
            return False

    async def teardown(self) -> None:
        if self.client:
            await self.client.close()

    async def poll(self) -> List[Dict[str, Any]]:
        if not self.client:
            return []
        updates: List[Dict[str, Any]] = []
        try:
            self._poll_count += 1
            if self._poll_count % 6 == 0 or not self.cached_nodes:
                try:
                    self.cached_nodes = await self.client.list_devices()
                except Exception as e:
                    logger.debug("Deco node refresh error: %s", e)

            clients = await self.client.list_clients()
            self.cached_clients = clients
            total_down = sum(float(c.get("down_speed", c.get("down_rate", 0))) for c in clients)
            total_up = sum(float(c.get("up_speed", c.get("up_rate", 0))) for c in clients)

            updates.append({
                "entity_id": "sensor.deco_connected_clients",
                "metric_name": "connected_clients",
                "value": float(len(clients)),
                "unit": "clients",
                "attributes": {"client_count": len(clients)}
            })
            updates.append({
                "entity_id": "sensor.deco_download_speed",
                "metric_name": "download_speed",
                "value": total_down,
                "unit": "KB/s",
                "attributes": {"rate_kbps": total_down}
            })
            updates.append({
                "entity_id": "sensor.deco_upload_speed",
                "metric_name": "upload_speed",
                "value": total_up,
                "unit": "KB/s",
                "attributes": {"rate_kbps": total_up}
            })
        except Exception as e:
            logger.debug("Deco polling error: %s", e)
        return updates

    async def handle_action(self, entity_id: str, action: str, params: Optional[Dict[str, Any]] = None) -> Any:
        if not self.client:
            raise RuntimeError("Deco client not connected")
        if action == "reboot_node":
            mac = params.get("mac")
            if not mac:
                raise ValueError("mac parameter required to reboot deco node")
            return await self.client.reboot_decos([mac])
        raise ValueError(f"Action '{action}' not supported on {entity_id}")

    def get_tools(self) -> List[Callable]:
        plugin = self

        async def get_network_clients() -> List[Dict[str, Any]]:
            """List all active wireless and wired clients currently connected to Deco mesh Wi-Fi."""
            if not plugin.client:
                return []
            clients = await plugin.client.list_clients()
            return [
                {
                    "name": c.get("name"),
                    "ip": c.get("ip"),
                    "mac": c.get("mac"),
                    "down_rate_kbps": c.get("down_rate"),
                    "up_rate_kbps": c.get("up_rate"),
                    "online": c.get("online", True)
                }
                for c in clients
            ]

        return [get_network_clients]
