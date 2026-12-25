"""The Wi-Fi mesh for the network page: routers, connected devices and speeds."""
import logging

from fastapi import APIRouter

from core.db import get_db_pool
from core.plugin_manager import plugin_manager

logger = logging.getLogger("homebot.deco.routes")
router = APIRouter()


@router.get("/api/network")
async def get_network(hours: int = 24):
    deco_plugin = plugin_manager.get_plugin("lan_deco")
    # Never fabricate network data: if the router hasn't been polled yet (or the
    # Deco plugin is disabled/unreachable) return empty lists flagged as stale.
    raw_nodes = list(deco_plugin.cached_nodes) if deco_plugin and deco_plugin.cached_nodes else []
    raw_clients = list(deco_plugin.cached_clients) if deco_plugin and deco_plugin.cached_clients else []
    stale = not raw_nodes and not raw_clients

    deco_lookup = {
        n.get("mac", ""): n.get("nickname") or n.get("custom_nickname") or n.get("device_model") or "Deco"
        for n in raw_nodes
    }

    nodes = [
        {
            "entity_id": f"device_tracker.deco_{n.get('mac', '').lower().replace('-', '_').replace(':', '_')}",
            "friendly_name": n.get("nickname") or n.get("custom_nickname") or n.get("device_model") or "Deco",
            "state": "home" if n.get("inet_status") == "online" else "not_home",
            "ip": n.get("device_ip", ""),
            "mac": n.get("mac", ""),
            "model": n.get("device_model", "M4R"),
            "hw_version": n.get("hardware_ver", "2.0"),
            "sw_version": n.get("software_ver", "1.8.2"),
            "master": n.get("role") == "master",
            "internet_online": n.get("inet_status") == "online",
        }
        for n in raw_nodes
    ]

    clients = [
        {
            "entity_id": f"device_tracker.client_{c.get('mac', '').lower().replace('-', '_').replace(':', '_')}",
            "friendly_name": c.get("name") or c.get("ip") or "Connected Device",
            "state": "home" if c.get("online", True) else "not_home",
            "ip": c.get("ip", ""),
            "mac": c.get("mac", ""),
            "connection_type": c.get("connection_type", "wireless"),
            "deco_device": deco_lookup.get(c.get("access_mac", ""), "Deco"),
            "deco_mac": c.get("access_mac", ""),
            "down_kbps": float(c.get("down_speed", c.get("down_rate", 0))),
            "up_kbps": float(c.get("up_speed", c.get("up_rate", 0))),
        }
        for c in raw_clients
    ]

    total_down = sum(c["down_kbps"] for c in clients)
    total_up = sum(c["up_kbps"] for c in clients)

    bandwidth_sensors = [
        {
            "entity_id": "sensor.deco_download_speed",
            "friendly_name": "Download Speed",
            "state": round(total_down, 1),
            "unit": "KB/s"
        },
        {
            "entity_id": "sensor.deco_upload_speed",
            "friendly_name": "Upload Speed",
            "state": round(total_up, 1),
            "unit": "KB/s"
        }
    ]

    bandwidth_history = []
    bucket_interval = "15 minutes" if hours <= 24 else ("1 hour" if hours <= 168 else "1 day")
    try:
        pool = await get_db_pool()
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(f"""
                    SELECT time_bucket('{bucket_interval}', time) AS bucket,
                           device_id AS entity_id,
                           AVG(value) AS avg_value
                    FROM metrics
                    WHERE device_id IN ('sensor.deco_download_speed', 'sensor.deco_upload_speed')
                      AND time >= NOW() - INTERVAL '{hours} hours'
                    GROUP BY bucket, device_id
                    ORDER BY bucket ASC;
                """)
                rows = await cur.fetchall()
                for r in rows:
                    bandwidth_history.append({
                        "entity_id": r["entity_id"],
                        "value": round(float(r["avg_value"]), 1),
                        "ts": r["bucket"].strftime("%Y-%m-%dT%H:%M:%S")
                    })
    except Exception as e:
        logger.error("Bandwidth history query error: %s", e)

    return {
        "mesh_nodes": nodes,
        "clients": clients,
        "bandwidth_sensors": bandwidth_sensors,
        "bandwidth_history": bandwidth_history,
        "total_clients": len(clients),
        "online_clients": len([c for c in clients if c["state"] == "home"]),
        "total_down_kbps": round(total_down, 1),
        "total_up_kbps": round(total_up, 1),
        "hours": hours,
        "stale": stale,
    }
