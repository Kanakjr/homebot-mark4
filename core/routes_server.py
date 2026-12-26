"""
HomeBot Server Management Routes
Provides container health/status, Cloudflare Tunnel configuration, and backup status.
"""

import os
import json
import logging
from datetime import datetime, timezone as tz
from pathlib import Path
from typing import Dict, Optional
import httpx
from pydantic import BaseModel, Field
from fastapi import APIRouter, HTTPException

logger = logging.getLogger("homebot.routes.server")
router = APIRouter(prefix="/api/server", tags=["server"])

# Config
CF_API_BASE = "https://api.cloudflare.com/client/v4"
CF_ACCOUNT_ID = os.getenv("CF_ACCOUNT_ID", "")
CF_API_TOKEN = os.getenv("CF_API_TOKEN", "")
TUNNEL_ID = os.getenv("TUNNEL_ID", "")
TUNNEL_DOMAIN = os.getenv("TUNNEL_DOMAIN", "")

ROOT = Path(__file__).resolve().parent.parent
# Written by your own backup job. While there is no such file, the backups card says so.
BACKUP_STATUS = Path(os.getenv("BACKUP_STATUS_FILE") or Path(os.getenv("DATA_DIR") or ROOT / "data") / "backup-status.json").expanduser()


def _cf_headers() -> Dict[str, str]:
    return {
        "Authorization": f"Bearer {CF_API_TOKEN}",
        "Content-Type": "application/json",
    }


def _cf_tunnel_url(path: str = "") -> str:
    return f"{CF_API_BASE}/accounts/{CF_ACCOUNT_ID}/cfd_tunnel/{TUNNEL_ID}/{path}"


class TunnelRouteRequest(BaseModel):
    subdomain: str = Field(..., description="Subdomain to add (e.g. 'uptime')")
    service: str = Field(..., description="Service URL (e.g. 'http://uptime-kuma:3001')")


@router.get("/containers")
def server_containers():          # not async: the Docker SDK blocks, so this runs in a worker thread
    """List Docker containers with status, health, image, ports, and uptime."""
    import docker as docker_sdk

    try:
        client = docker_sdk.from_env()
        containers = client.containers.list(all=True)
    except Exception as e:
        logger.error("Docker SDK error: %s", e)
        raise HTTPException(status_code=503, detail=f"Docker unavailable: {e}")

    now = datetime.now(tz.utc)
    result = []
    for c in containers:
        attrs = c.attrs or {}
        state = attrs.get("State", {})
        health_obj = state.get("Health")
        health = health_obj.get("Status") if health_obj else None

        port_map: Dict[str, Optional[int]] = {}
        net_settings = attrs.get("NetworkSettings", {})
        for container_port, bindings in (net_settings.get("Ports") or {}).items():
            port_num = container_port.split("/")[0]
            host_port = None
            if bindings:
                for b in bindings:
                    hp = b.get("HostPort")
                    if hp:
                        host_port = int(hp)
                        break
            if host_port:
                port_map[port_num] = host_port

        started = state.get("StartedAt", "")
        uptime = ""
        if started and state.get("Running"):
            try:
                st = datetime.fromisoformat(started.replace("Z", "+00:00"))
                delta = now - st
                hours, rem = divmod(int(delta.total_seconds()), 3600)
                minutes = rem // 60
                if hours >= 24:
                    uptime = f"{hours // 24}d {hours % 24}h"
                elif hours > 0:
                    uptime = f"{hours}h {minutes}m"
                else:
                    uptime = f"{minutes}m"
            except Exception:
                pass

        img_tags = (c.image.tags or []) if c.image else []
        result.append({
            "name": c.name,
            "image": img_tags[0] if img_tags else (attrs.get("Config", {}).get("Image", "")),
            "status": state.get("Status", c.status),
            "health": health,
            "ports": port_map,
            "started_at": started,
            "uptime": uptime,
        })

    result.sort(key=lambda x: x["name"])
    return {"containers": result}


@router.get("/tunnel")
async def server_tunnel_list():
    """List Cloudflare Tunnel published application routes."""
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(_cf_tunnel_url("configurations"), headers=_cf_headers())
        data = resp.json()
        if not data.get("success"):
            errors = data.get("errors", [])
            detail = errors[0].get("message") if errors else "Unknown error"
            raise HTTPException(status_code=502, detail=f"Cloudflare API: {detail}")

        routes = []
        for rule in data["result"]["config"]["ingress"]:
            hostname = rule.get("hostname")
            if hostname:
                routes.append({"hostname": hostname, "service": rule["service"]})

        return {"routes": routes, "domain": TUNNEL_DOMAIN}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Cloudflare tunnel error: %s", e)
        raise HTTPException(status_code=502, detail=f"Tunnel query failed: {e}")


@router.post("/tunnel")
async def server_tunnel_add(req: TunnelRouteRequest):
    """Add a published application route to the Cloudflare Tunnel."""
    hostname = f"{req.subdomain}.{TUNNEL_DOMAIN}"

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(_cf_tunnel_url("configurations"), headers=_cf_headers())
            data = resp.json()
            if not data.get("success"):
                raise HTTPException(status_code=502, detail="Failed to read tunnel config")

            ingress = data["result"]["config"]["ingress"]
            for rule in ingress:
                if rule.get("hostname") == hostname:
                    raise HTTPException(status_code=409, detail=f"{hostname} already exists")

            ingress.insert(-1, {"service": req.service, "hostname": hostname, "originRequest": {}})

            put_resp = await client.put(
                _cf_tunnel_url("configurations"),
                headers=_cf_headers(),
                json={"config": data["result"]["config"]},
            )
            result = put_resp.json()
            if not result.get("success"):
                errors = result.get("errors", [])
                detail = errors[0].get("message") if errors else "Unknown error"
                raise HTTPException(status_code=502, detail=f"Cloudflare API: {detail}")

        return {"status": "ok", "hostname": hostname, "service": req.service}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Cloudflare tunnel add error: %s", e)
        raise HTTPException(status_code=502, detail=str(e))


@router.delete("/tunnel/{subdomain}")
async def server_tunnel_remove(subdomain: str):
    """Remove a published application route from the Cloudflare Tunnel."""
    hostname = f"{subdomain}.{TUNNEL_DOMAIN}"

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(_cf_tunnel_url("configurations"), headers=_cf_headers())
            data = resp.json()
            if not data.get("success"):
                raise HTTPException(status_code=502, detail="Failed to read tunnel config")

            ingress = data["result"]["config"]["ingress"]
            original_len = len(ingress)
            ingress = [r for r in ingress if r.get("hostname") != hostname]

            if len(ingress) == original_len:
                raise HTTPException(status_code=404, detail=f"{hostname} not found")

            data["result"]["config"]["ingress"] = ingress

            put_resp = await client.put(
                _cf_tunnel_url("configurations"),
                headers=_cf_headers(),
                json={"config": data["result"]["config"]},
            )
            result = put_resp.json()
            if not result.get("success"):
                errors = result.get("errors", [])
                detail = errors[0].get("message") if errors else "Unknown error"
                raise HTTPException(status_code=502, detail=f"Cloudflare API: {detail}")

        return {"status": "ok", "hostname": hostname}
    except HTTPException:
        raise
    except Exception as e:
        logger.error("Cloudflare tunnel remove error: %s", e)
        raise HTTPException(status_code=502, detail=str(e))


@router.get("/backups")
async def server_backups():
    """Return backup status from backup-status.json."""
    if BACKUP_STATUS.exists():
        try:
            return json.loads(BACKUP_STATUS.read_text())
        except Exception as e:
            logger.warning("Failed to parse %s: %s", BACKUP_STATUS, e)
    return {"status": "no_data"}
