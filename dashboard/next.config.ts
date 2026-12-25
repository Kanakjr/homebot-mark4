import type { NextConfig } from "next";

// NOTE: Next.js evaluates `rewrites()` at BUILD time, so this URL is baked into the
// image/build (unlike the /api route handlers, which read INTERNAL_BACKEND_URL at
// runtime). If the backend address ever changes, rebuild with the new value
// (Docker: --build-arg INTERNAL_BACKEND_URL=...) or WebSockets will keep using the old one.
const backendUrl = process.env.INTERNAL_BACKEND_URL || "http://host.docker.internal:8321";

const nextConfig: NextConfig = {
  output: "standalone",
  // Addresses from before the pages followed the app.
  async redirects() {
    const moved: Record<string, string> = {
      "/energy": "/power", "/cameras": "/camera", "/server": "/system/server", "/network": "/system/network",
      "/analytics": "/system/insights", "/reports": "/system/insights", "/activity": "/today",
      "/devices": "/system", "/settings": "/system", "/tools": "/system", "/home-map": "/", "/transcoder": "/system",
    };
    return Object.entries(moved).map(([source, destination]) => ({ source, destination, permanent: false }));
  },
  async rewrites() {
    // HTTP `/api/*` is handled by route handlers (app/api/**) that add the API
    // key server-side. Only the WebSocket needs a raw rewrite, because route
    // handlers cannot proxy upgrades. It carries a signed ticket, never the key.
    return [
      {
        source: "/api/ws/:path*",
        destination: `${backendUrl}/api/ws/:path*`,
      },
    ];
  },
};

export default nextConfig;
