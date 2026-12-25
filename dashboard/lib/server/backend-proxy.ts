import { NextRequest } from "next/server";

/**
 * Server-side proxy helpers. The browser never holds the backend API key: it
 * calls same-origin `/api/*` routes and this code adds `X-API-Key` before
 * forwarding to the HomeBot core service.
 */

// Request headers that must not be forwarded upstream.
const STRIP_REQUEST_HEADERS = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te",
  "trailer", "transfer-encoding", "upgrade", "host", "content-length",
  // Never leak the visitor's cookies (e.g. Cloudflare Access) or any
  // client-supplied credentials to the backend.
  "cookie", "authorization", "x-api-key",
  // Let fetch negotiate encoding so we never relay a mismatched body.
  "accept-encoding",
]);

// Response headers that must not be relayed back (fetch already decoded the body).
const STRIP_RESPONSE_HEADERS = new Set([
  "connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length",
]);

export function backendUrl(): string {
  return (process.env.INTERNAL_BACKEND_URL || "http://host.docker.internal:8321").replace(/\/$/, "");
}

export function backendApiKey(): string {
  return process.env.HOMEBOT_API_KEY || "";
}

function json(status: number, detail: string): Response {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard. The browser no longer needs a secret header to call us, so a
 * hostile site could otherwise make a signed-in visitor's browser fire state
 * changing requests. Reject unsafe methods that browsers mark as coming from
 * another site. Non-browser callers (no Origin / Sec-Fetch-Site) are allowed.
 */
export function crossSiteViolation(req: NextRequest): boolean {
  if (SAFE_METHODS.has(req.method)) return false;

  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite !== "same-origin" && fetchSite !== "none";

  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export async function proxyRequest(
  req: NextRequest,
  base: string,
  apiKey: string,
  segments: string[],
  envHint: string,
): Promise<Response> {
  if (!apiKey) return json(500, `${envHint} is not configured on the dashboard server`);
  if (crossSiteViolation(req)) return json(403, "Cross-site request blocked");
  // Refuse path traversal out of /api on the upstream service.
  if (segments.some((s) => s === "." || s === ".." || s === "")) return json(400, "Invalid path");

  const search = new URL(req.url).search;
  const target = `${base}/api/${segments.map(encodeURIComponent).join("/")}${search}`;

  const headers = new Headers();
  req.headers.forEach((value, name) => {
    if (!STRIP_REQUEST_HEADERS.has(name.toLowerCase())) headers.set(name, value);
  });
  headers.set("x-api-key", apiKey);

  const hasBody = !SAFE_METHODS.has(req.method);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      // Required by undici when streaming a request body.
      ...(hasBody ? { duplex: "half" } : {}),
      redirect: "manual",
      // Aborts the upstream call (e.g. a streaming chat) when the browser disconnects.
      signal: req.signal,
      cache: "no-store",
    } as RequestInit);
  } catch (err) {
    if ((err as Error).name === "AbortError") return new Response(null, { status: 499 });
    return json(502, "Upstream service unreachable");
  }

  const out = new Headers();
  upstream.headers.forEach((value, name) => {
    if (!STRIP_RESPONSE_HEADERS.has(name.toLowerCase())) out.set(name, value);
  });
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}
