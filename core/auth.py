"""API authentication helpers for the HomeBot core server.

The API key is a shared secret between trusted server-side callers (the
dashboard's Next.js server, the voice app, scripts). It must never be shipped
to a browser. Browsers that need a WebSocket get a short-lived signed *ticket*
minted by the dashboard server instead (browsers cannot set headers on a
WebSocket handshake).

Ticket format: ``<expiry_unix_seconds>.<hex hmac-sha256("ws:<expiry>", api_key)>``
"""

from __future__ import annotations

import hashlib
import hmac
import os
import time
from typing import Mapping, Optional

# A ticket may not be valid for longer than this, whatever its embedded expiry.
WS_TICKET_MAX_TTL_S = 300

_DEFAULT_CORS_ORIGINS = ("http://localhost:3000", "http://localhost:3001")


def api_key_matches(provided: Optional[str], expected: str) -> bool:
    """Constant-time API key comparison. An empty expected key never matches."""
    if not expected or not provided:
        return False
    return hmac.compare_digest(provided.encode(), expected.encode())


def extract_api_key(headers: Mapping[str, str]) -> Optional[str]:
    """Read the key from ``X-API-Key`` or ``Authorization: Bearer``.

    Query-string keys are intentionally NOT supported: they end up in access
    logs, browser history and Referer headers.
    """
    key = headers.get("x-api-key")
    if key:
        return key.strip()
    auth = headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


def _sign(expiry: int, api_key: str) -> str:
    return hmac.new(api_key.encode(), f"ws:{expiry}".encode(), hashlib.sha256).hexdigest()


def make_ws_ticket(api_key: str, ttl_s: int = 60, now: Optional[float] = None) -> str:
    """Mint a ticket (used by tests; the dashboard server mints its own)."""
    expiry = int((time.time() if now is None else now) + ttl_s)
    return f"{expiry}.{_sign(expiry, api_key)}"


def verify_ws_ticket(ticket: Optional[str], api_key: str, now: Optional[float] = None) -> bool:
    """True if ``ticket`` is correctly signed, unexpired and not over-long-lived."""
    if not ticket or not api_key or "." not in ticket:
        return False
    exp_s, _, sig = ticket.partition(".")
    try:
        expiry = int(exp_s)
    except ValueError:
        return False
    current = time.time() if now is None else now
    if expiry <= current or expiry - current > WS_TICKET_MAX_TTL_S:
        return False
    return hmac.compare_digest(sig.encode(), _sign(expiry, api_key).encode())


def cors_allowed_origins() -> list[str]:
    """Origins allowed to call the API cross-origin (``CORS_ALLOWED_ORIGINS``, comma separated).

    The dashboard proxies the API same-origin, so browsers normally make no
    cross-origin calls; the default only allows local dev servers. A wildcard
    is rejected because the API allows credentials.
    """
    raw = os.getenv("CORS_ALLOWED_ORIGINS", "")
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    origins = [o for o in origins if o != "*"]
    return origins or list(_DEFAULT_CORS_ORIGINS)


def auth_required_error(api_key: str) -> Optional[str]:
    """Return a startup error message if auth is misconfigured, else None."""
    if api_key:
        return None
    if os.getenv("HOMEBOT_ALLOW_NO_AUTH", "").strip().lower() in {"1", "true", "yes"}:
        return None
    return (
        "HOMEBOT_API_KEY is not set. The API controls lights, plugs, containers and "
        "the Cloudflare tunnel, so it refuses to start unauthenticated. Set "
        "HOMEBOT_API_KEY in .env (or set HOMEBOT_ALLOW_NO_AUTH=1 for local development only)."
    )
