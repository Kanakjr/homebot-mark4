"""Transmission's download speed and active torrents, as sensors."""

import logging
from typing import Any, Callable, Dict, List, Optional

from core.plugin_base import BasePlugin
from core.transmission import rpc

logger = logging.getLogger("homebot.plugin.transmission")


class TransmissionPlugin(BasePlugin):
    id = "media_transmission"
    name = "Transmission"
    description = "Torrent download speed and activity"
    version = "2.1.0"
    icon = "download"
    poll_interval = 30

    async def setup(self) -> bool:
        self.register_entity(entity_id="sensor.transmission_download_speed", name="Torrent Download Speed",
                             domain="sensor", state="0", attributes={"unit_of_measurement": "KB/s"})
        self.register_entity(entity_id="sensor.transmission_active_torrents", name="Active Torrents",
                             domain="sensor", state="0", attributes={"unit_of_measurement": "torrents"})
        return True

    async def poll(self) -> List[Dict[str, Any]]:
        stats = (await rpc("session-stats")).get("arguments")
        if stats is None:
            return []
        speed = round(stats.get("downloadSpeed", 0) / 1024.0, 2)
        active = stats.get("activeTorrentCount", 0)
        return [
            {"entity_id": "sensor.transmission_download_speed", "metric_name": "download_speed",
             "value": float(speed), "unit": "KB/s", "attributes": {"speed_kbps": speed}},
            {"entity_id": "sensor.transmission_active_torrents", "metric_name": "active_torrents",
             "value": float(active), "unit": "torrents", "attributes": {"count": active}},
        ]

    def get_tools(self) -> List[Callable]:
        return []     # downloads are asked about through the cinema tools
