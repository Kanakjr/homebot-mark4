import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { backendApiKey } from "@/lib/server/backend-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TTL_SECONDS = 60;

/**
 * Mints a short-lived WebSocket ticket for the browser. Browsers cannot set
 * headers on a WebSocket handshake, and the raw API key must never reach the
 * client, so the backend accepts `?ticket=<expiry>.<hmac>` instead.
 * Format must match core/auth.py: hex HMAC-SHA256 of `ws:<expiry>` keyed by the API key.
 */
export async function GET() {
  const key = backendApiKey();
  if (!key) {
    return NextResponse.json({ detail: "HOMEBOT_API_KEY is not configured on the dashboard server" }, { status: 500 });
  }
  const expiry = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const sig = createHmac("sha256", key).update(`ws:${expiry}`).digest("hex");
  return NextResponse.json(
    { ticket: `${expiry}.${sig}`, expires_in: TTL_SECONDS },
    { headers: { "cache-control": "no-store" } },
  );
}
