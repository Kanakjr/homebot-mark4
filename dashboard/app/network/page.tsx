"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import { getNetwork, setDeviceAlias } from "@/lib/api";
import { cn } from "@/lib/utils";
import type {
  NetworkResponse,
  MeshNode,
  NetworkClient,
  BandwidthSensor,
} from "@/lib/types";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

const TIME_RANGES = [
  { label: "6h", hours: 6 },
  { label: "12h", hours: 12 },
  { label: "24h", hours: 24 },
  { label: "48h", hours: 48 },
  { label: "7d", hours: 168 },
  { label: "30d", hours: 720 },
  { label: "90d", hours: 2160 },
  { label: "1y", hours: 8760 },
];

const BAND_LABELS: Record<string, string> = {
  band5: "5 GHz",
  band2_4: "2.4 GHz",
  wired: "Ethernet",
  UNKNOWN: "Unknown",
};

function formatTime(ts: string): string {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateTime(ts: string): string {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(ts: string): string {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function formatBandwidth(kbps: number): string {
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`;
  return `${kbps.toFixed(0)} kB/s`;
}

function getDeviceCategoryIcon(client: NetworkClient): string {
  const name = (client.friendly_name || "").toLowerCase();
  const type = (client.connection_type || "").toLowerCase();

  if (
    name.includes("mac") ||
    name.includes("mini") ||
    name.includes("server") ||
    name.includes("host") ||
    name.includes("pc") ||
    name.includes("laptop")
  ) {
    return "🖥️";
  }
  if (
    name.includes("phone") ||
    name.includes("pixel") ||
    name.includes("iphone") ||
    name.includes("mobile") ||
    name.includes("galaxy") ||
    name.includes("oneplus")
  ) {
    return "📱";
  }
  if (
    name.includes("wiz") ||
    name.includes("bulb") ||
    name.includes("light") ||
    name.includes("lamp")
  ) {
    return "💡";
  }
  if (
    name.includes("camera") ||
    name.includes("c220") ||
    name.includes("cam") ||
    name.includes("tapo_c")
  ) {
    return "📹";
  }
  if (name.includes("printer") || name.includes("bambu") || name.includes("3d")) {
    return "🖨️";
  }
  if (
    name.includes("plug") ||
    name.includes("p110") ||
    name.includes("workstation") ||
    name.includes("desk")
  ) {
    return "🔌";
  }
  if (name.includes("purifier") || name.includes("air") || name.includes("xiaomi")) {
    return "🌀";
  }
  if (
    name.includes("echo") ||
    name.includes("alexa") ||
    name.includes("speaker") ||
    name.includes("spotify")
  ) {
    return "🔊";
  }
  if (type === "wired") {
    return "🖧";
  }
  return "🌐";
}

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-2xl border border-border bg-card/95 px-4 py-3 text-xs shadow-2xl backdrop-blur-xl">
      <p className="mb-2 text-subtle-taupe font-medium border-b border-border/50 pb-1">{label}</p>
      <div className="space-y-1.5">
        {payload.map((p: any) => (
          <div key={p.dataKey} className="flex items-center justify-between gap-4 font-mono">
            <span className="flex items-center gap-1.5" style={{ color: p.color }}>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
              <span className="capitalize">{p.name}</span>:
            </span>
            <span className="font-semibold text-foreground">
              {formatBandwidth(p.value || 0)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function MeshNodeCard({ node }: { node: MeshNode }) {
  const online = node.internet_online;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <div
            className={cn(
              "h-2.5 w-2.5 rounded-full",
              online ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" : "bg-red-500"
            )}
          />
          <span className="text-sm font-semibold text-foreground">{node.friendly_name}</span>
        </div>
        {node.master && (
          <span className="rounded-full bg-[#F27A24]/10 border border-[#F27A24]/20 px-2.5 py-0.5 text-[10px] font-mono font-bold text-[#F27A24]">
            MASTER
          </span>
        )}
      </div>
      <div className="space-y-1.5 text-xs">
        <div className="flex justify-between text-subtle-taupe">
          <span>IP</span>
          <span className="font-mono text-foreground">{node.ip}</span>
        </div>
        <div className="flex justify-between text-subtle-taupe">
          <span>Model</span>
          <span className="font-mono text-foreground">
            {node.model} v{node.hw_version}
          </span>
        </div>
        <div className="flex justify-between text-subtle-taupe">
          <span>Firmware</span>
          <span className="font-mono text-foreground truncate ml-4">
            {node.sw_version.split(" Build")[0]}
          </span>
        </div>
        <div className="flex justify-between text-subtle-taupe">
          <span>Status</span>
          <span className={cn("font-mono font-medium", online ? "text-emerald-500" : "text-red-500")}>
            {online ? "Online" : "Offline"}
          </span>
        </div>
      </div>
    </div>
  );
}

function ClientRow({
  client,
  onSelectAlias,
}: {
  client: NetworkClient;
  onSelectAlias: (client: NetworkClient) => void;
}) {
  const isOnline = client.state === "home" || client.down_kbps > 0 || client.up_kbps > 0;
  const band = BAND_LABELS[client.connection_type] || client.connection_type;
  const hasTraffic = client.down_kbps > 0 || client.up_kbps > 0;
  const icon = getDeviceCategoryIcon(client);

  return (
    <div
      onClick={() => onSelectAlias(client)}
      className="group flex items-center gap-3 rounded-2xl border border-border bg-card/70 hover:bg-card px-4 py-3 hover:border-border/90 transition-all shadow-xs cursor-pointer"
      title="Click to rename or set alias"
    >
      <div className="w-9 h-9 rounded-full bg-elevated border border-border/60 flex items-center justify-center text-base shrink-0 group-hover:scale-105 transition-transform shadow-xs">
        {icon}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <div
            className={cn(
              "h-2 w-2 rounded-full shrink-0",
              isOnline ? "bg-emerald-500" : "bg-neutral-500"
            )}
          />
          <p className="text-sm font-semibold text-foreground truncate group-hover:text-[#F27A24] transition-colors">
            {client.friendly_name}
          </p>
          {hasTraffic && (
            <span className="shrink-0 rounded-full bg-[#F27A24]/10 border border-[#F27A24]/20 px-1.5 py-0.2 text-[9px] font-mono font-bold text-[#F27A24]">
              ACTIVE
            </span>
          )}
        </div>
        <div className="flex gap-2.5 mt-0.5 text-[11px] text-muted-taupe font-mono truncate">
          <span>{client.ip}</span>
          <span>•</span>
          <span>{band}</span>
          {client.deco_device && (
            <>
              <span>•</span>
              <span className="truncate">via {client.deco_device}</span>
            </>
          )}
        </div>
      </div>

      <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
        {hasTraffic ? (
          <>
            <p className="text-[11px] font-mono font-semibold text-emerald-500">
              ↓ {formatBandwidth(client.down_kbps)}
            </p>
            <p className="text-[10px] font-mono font-medium text-sky-500">
              ↑ {formatBandwidth(client.up_kbps)}
            </p>
          </>
        ) : (
          <span className="text-[11px] font-mono text-muted-taupe">Idle</span>
        )}
      </div>
    </div>
  );
}

function BandwidthGauge({ sensor }: { sensor: BandwidthSensor }) {
  const maxKbps = 10000;
  const pct = Math.min((sensor.state / maxKbps) * 100, 100);
  const isDown = sensor.entity_id.includes("down");

  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
      <div className="flex items-center justify-between">
        <p className="text-xs text-subtle-taupe font-medium truncate">{sensor.friendly_name}</p>
        <span
          className={cn(
            "text-[10px] font-mono px-2 py-0.5 rounded-full font-semibold",
            isDown
              ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
              : "bg-sky-500/10 text-sky-500 border border-sky-500/20"
          )}
        >
          {isDown ? "INCOMING" : "OUTGOING"}
        </span>
      </div>
      <div className="mt-2 flex items-end gap-2">
        <span
          className={cn(
            "text-2xl font-bold font-mono tracking-tight",
            isDown ? "text-emerald-500" : "text-sky-500"
          )}
        >
          {formatBandwidth(sensor.state)}
        </span>
      </div>
      <div className="mt-3 h-1.5 w-full rounded-full bg-elevated border border-border/40 overflow-hidden">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-500",
            isDown ? "bg-emerald-500" : "bg-sky-500"
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function NetworkPage() {
  const [data, setData] = useState<NetworkResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hours, setHours] = useState(24);
  const [filter, setFilter] = useState<"all" | "active" | "offline">("all");
  const [sortBy, setSortBy] = useState<"bandwidth" | "name" | "ip">("bandwidth");

  // Quick Alias Modal state
  const [aliasModalClient, setAliasModalClient] = useState<NetworkClient | null>(null);
  const [aliasInput, setAliasInput] = useState("");
  const [aliasTypeInput, setAliasTypeInput] = useState("");
  const [savingAlias, setSavingAlias] = useState(false);

  const fetchData = useCallback(async (h: number) => {
    setLoading(true);
    try {
      const result = await getNetwork(h);
      setData(result);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(hours);
    const interval = setInterval(() => fetchData(hours), 15_000);
    return () => clearInterval(interval);
  }, [hours, fetchData]);

  // Breakdown counts for KPI card (fixing the 16 / 15 glitch)
  const { wifiCount, wiredCount, onlineCount, totalCount } = useMemo(() => {
    if (!data?.clients) {
      return { wifiCount: 0, wiredCount: 0, onlineCount: 0, totalCount: 0 };
    }
    let wifi = 0;
    let wired = 0;
    let online = 0;
    for (const c of data.clients) {
      const isOnline = c.state === "home" || c.down_kbps > 0 || c.up_kbps > 0;
      if (isOnline) {
        online++;
        if (c.connection_type === "wired") wired++;
        else wifi++;
      }
    }
    return {
      wifiCount: wifi,
      wiredCount: wired,
      onlineCount: online,
      totalCount: data.clients.length,
    };
  }, [data?.clients]);

  // Filter & Sort clients
  const sortedAndFilteredClients = useMemo(() => {
    if (!data) return [];
    let list = data.clients;

    // Filter
    if (filter === "active") {
      list = list.filter((c) => c.down_kbps > 0 || c.up_kbps > 0);
    } else if (filter === "offline") {
      list = list.filter((c) => c.state !== "home" && c.down_kbps === 0 && c.up_kbps === 0);
    }

    // Sort
    return [...list].sort((a, b) => {
      if (sortBy === "bandwidth") {
        const totalA = a.down_kbps + a.up_kbps;
        const totalB = b.down_kbps + b.up_kbps;
        return totalB - totalA;
      }
      if (sortBy === "name") {
        return (a.friendly_name || "").localeCompare(b.friendly_name || "");
      }
      if (sortBy === "ip") {
        return (a.ip || "").localeCompare(b.ip || "");
      }
      return 0;
    });
  }, [data, filter, sortBy]);

  const clientsByNode = useMemo(() => {
    const groups: Record<string, NetworkClient[]> = {};
    for (const c of sortedAndFilteredClients) {
      const node = c.deco_device || "Direct Gateway";
      if (!groups[node]) groups[node] = [];
      groups[node].push(c);
    }
    return groups;
  }, [sortedAndFilteredClients]);

  const chartData = useMemo(() => {
    if (!data?.bandwidth_history.length) return [];

    const buckets = new Map<string, Record<string, number>>();
    const entityNames = new Map<string, string>();

    for (const sensor of data.bandwidth_sensors) {
      entityNames.set(sensor.entity_id, sensor.friendly_name);
    }

    for (const point of data.bandwidth_history) {
      const key =
        hours <= 24
          ? formatTime(point.ts)
          : hours <= 168
          ? formatDateTime(point.ts)
          : formatDate(point.ts);
      if (!buckets.has(key)) buckets.set(key, {});
      const name =
        entityNames.get(point.entity_id) || point.entity_id.split(".").pop() || point.entity_id;
      buckets.get(key)![name] = point.value;
    }

    return Array.from(buckets.entries()).map(([time, values]) => ({
      time,
      ...values,
    }));
  }, [data, hours]);

  const chartSeries = useMemo(() => {
    if (!chartData.length) return [];
    const keys = new Set<string>();
    for (const row of chartData) {
      for (const k of Object.keys(row)) {
        if (k !== "time") keys.add(k);
      }
    }
    return Array.from(keys);
  }, [chartData]);

  const getSeriesColor = (name: string) => {
    const lower = name.toLowerCase();
    if (lower.includes("down")) return "#10B981"; // Emerald Green for Download
    if (lower.includes("up")) return "#0EA5E9"; // Sky Blue for Upload
    return "#F27A24";
  };

  const handleOpenAliasModal = (client: NetworkClient) => {
    setAliasModalClient(client);
    setAliasInput(client.friendly_name || "");
    setAliasTypeInput("");
  };

  const handleSaveAlias = async () => {
    if (!aliasModalClient) return;
    setSavingAlias(true);
    try {
      await setDeviceAlias(
        aliasModalClient.mac,
        aliasInput.trim(),
        aliasTypeInput.trim(),
        "",
        false
      );
      setAliasModalClient(null);
      setTimeout(() => fetchData(hours), 500);
    } catch (err) {
      console.error("Failed to save alias:", err);
    } finally {
      setSavingAlias(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto pb-28">
      {/* 1. Header & Time Ranges */}
      <BlurFade delay={0}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-3 border-b border-border">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight">Network</h1>
            <p className="text-sm text-subtle-taupe mt-1">
              TP-Link Deco mesh topology, active client bandwidth, and routing
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 bg-card p-1 rounded-full border border-border shadow-xs">
            {TIME_RANGES.map((r) => (
              <button
                key={r.hours}
                onClick={() => setHours(r.hours)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-all cursor-pointer",
                  hours === r.hours
                    ? "bg-[#F27A24] text-white shadow-xs font-semibold"
                    : "text-subtle-taupe hover:text-foreground hover:bg-hover"
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </BlurFade>

      {error && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 text-sm font-medium">
          Error loading network data: {error}
        </div>
      )}

      {data?.stale && !error && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-sm font-medium">
          Router data unavailable: the Deco mesh has not been reached yet, so no nodes or clients are shown.
        </div>
      )}

      {/* 2. Summary KPI Cards (Glitch Free Breakdown) */}
      <BlurFade delay={0.05}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Mesh Nodes</p>
            <p className="mt-1 text-2xl font-bold font-mono text-[#F27A24] tracking-tight">
              {data?.mesh_nodes.length ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">Mesh nodes</p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Connected Devices</p>
            <p className="mt-1 text-2xl font-bold font-mono text-emerald-500 tracking-tight">
              {onlineCount}
              <span className="ml-1 text-xs text-muted-taupe font-sans font-medium">Active</span>
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">
              {wifiCount} Wi-Fi • {wiredCount} Wired
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Total Download</p>
            <p className="mt-1 text-2xl font-bold font-mono text-emerald-500 tracking-tight">
              {data ? formatBandwidth(data.total_down_kbps) : "0 kB/s"}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">Live throughput</p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Total Upload</p>
            <p className="mt-1 text-2xl font-bold font-mono text-sky-500 tracking-tight">
              {data ? formatBandwidth(data.total_up_kbps) : "0 kB/s"}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">Live upstream</p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Internet Gateway</p>
            <p
              className={cn(
                "mt-1 text-2xl font-bold font-mono tracking-tight",
                data?.mesh_nodes.some((n) => n.internet_online) ? "text-emerald-500" : "text-red-500"
              )}
            >
              {data?.mesh_nodes.some((n) => n.internet_online) ? "Online" : "Offline"}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">Primary WAN</p>
          </div>
        </div>
      </BlurFade>

      {/* 3. Mesh Nodes */}
      {data && data.mesh_nodes.length > 0 && (
        <BlurFade delay={0.1}>
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground tracking-tight">Mesh Nodes</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.mesh_nodes.map((node) => (
                <MeshNodeCard key={node.entity_id} node={node} />
              ))}
            </div>
          </div>
        </BlurFade>
      )}

      {/* 4. Bandwidth Gauges */}
      {data && data.bandwidth_sensors.length > 0 && (
        <BlurFade delay={0.15}>
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground tracking-tight">Live Bandwidth</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.bandwidth_sensors.map((s) => (
                <BandwidthGauge key={s.entity_id} sensor={s} />
              ))}
            </div>
          </div>
        </BlurFade>
      )}

      {/* 5. Bandwidth Over Time Chart (With Legend & Unit Formatted Y-Axis) */}
      {chartData.length > 0 && (
        <BlurFade delay={0.2}>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground tracking-tight">
                  Bandwidth Over Time
                </h2>
                <p className="text-xs text-muted-taupe mt-0.5">Aggregated download and upload speeds</p>
              </div>

              {/* Chart Legend */}
              <div className="flex items-center gap-3">
                {chartSeries.map((name) => {
                  const color = getSeriesColor(name);
                  return (
                    <div key={name} className="flex items-center gap-1.5 text-xs font-mono">
                      <span
                        className="w-2.5 h-2.5 rounded-full shadow-xs"
                        style={{ backgroundColor: color }}
                      />
                      <span className="text-muted-taupe hover:text-foreground transition-colors capitalize">
                        {name}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="h-64 sm:h-80">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    {chartSeries.map((name, i) => {
                      const color = getSeriesColor(name);
                      return (
                        <linearGradient key={name} id={`netBwGrad-${i}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={color} stopOpacity={0.35} />
                          <stop offset="100%" stopColor={color} stopOpacity={0} />
                        </linearGradient>
                      );
                    })}
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border/40" />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 11, fill: "currentColor" }}
                    className="text-muted-taupe font-mono"
                    axisLine={{ stroke: "currentColor", className: "text-border" }}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "currentColor" }}
                    className="text-muted-taupe font-mono"
                    axisLine={{ stroke: "currentColor", className: "text-border" }}
                    tickLine={false}
                    tickFormatter={(v) => formatBandwidth(v)}
                    width={65}
                  />
                  <Tooltip content={<CustomTooltip />} />
                  {chartSeries.map((name, i) => (
                    <Area
                      key={name}
                      type="monotone"
                      dataKey={name}
                      name={name}
                      stroke={getSeriesColor(name)}
                      fill={`url(#netBwGrad-${i})`}
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </BlurFade>
      )}

      {/* 6. Connected Devices (Category Icons + Sorting + Quick-Alias) */}
      {data && data.clients.length > 0 && (
        <BlurFade delay={0.25}>
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground tracking-tight">Connected Devices</h2>
                <p className="text-xs text-muted-taupe mt-0.5">
                  Click any device card to assign a friendly name or presence alias
                </p>
              </div>

              <div className="flex items-center gap-2">
                {/* Sort selector */}
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="rounded-full bg-card border border-border px-3 py-1 text-xs text-foreground font-medium outline-none focus:border-[#F27A24] cursor-pointer"
                >
                  <option value="bandwidth">Sort: Bandwidth</option>
                  <option value="name">Sort: Name</option>
                  <option value="ip">Sort: IP Address</option>
                </select>

                {/* Filter pills */}
                <div className="flex gap-1 bg-card p-1 rounded-full border border-border shadow-xs">
                  {(["all", "active", "offline"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setFilter(f)}
                      className={cn(
                        "rounded-full px-3 py-0.5 text-xs font-medium transition-all capitalize cursor-pointer",
                        filter === f
                          ? "bg-[#F27A24] text-white shadow-xs font-semibold"
                          : "text-subtle-taupe hover:text-foreground hover:bg-hover"
                      )}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {Object.entries(clientsByNode).map(([node, nodeClients]) => (
              <div key={node} className="space-y-2">
                <p className="text-xs font-semibold text-subtle-taupe uppercase tracking-wider px-1">
                  {node} ({nodeClients.length})
                </p>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {nodeClients.map((c) => (
                    <ClientRow
                      key={c.entity_id}
                      client={c}
                      onSelectAlias={handleOpenAliasModal}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </BlurFade>
      )}

      {/* Quick Alias Modal */}
      {aliasModalClient && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setAliasModalClient(null)}
        >
          <div
            className="w-full max-w-md rounded-[28px] border border-border bg-card p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-border/50">
              <div className="flex items-center gap-2">
                <span className="text-xl">{getDeviceCategoryIcon(aliasModalClient)}</span>
                <div>
                  <h3 className="text-base font-semibold text-foreground">Edit Device Alias</h3>
                  <p className="text-xs text-muted-taupe font-mono">{aliasModalClient.mac}</p>
                </div>
              </div>
              <button
                onClick={() => setAliasModalClient(null)}
                className="w-8 h-8 rounded-full bg-elevated text-muted-taupe hover:text-foreground flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Friendly Name</label>
                <input
                  type="text"
                  value={aliasInput}
                  onChange={(e) => setAliasInput(e.target.value)}
                  placeholder="e.g. Living room tablet"
                  className="w-full rounded-xl border border-border bg-elevated px-3.5 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Device Type (optional)</label>
                <input
                  type="text"
                  value={aliasTypeInput}
                  onChange={(e) => setAliasTypeInput(e.target.value)}
                  placeholder="e.g. phone, laptop, smart_bulb"
                  className="w-full rounded-xl border border-border bg-elevated px-3.5 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all"
                />
              </div>

              <div className="text-xs text-muted-taupe font-mono bg-elevated/50 p-2.5 rounded-xl border border-border/50">
                IP: {aliasModalClient.ip} • Interface: {BAND_LABELS[aliasModalClient.connection_type] || aliasModalClient.connection_type}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setAliasModalClient(null)}
                className="rounded-full px-4 py-2 text-xs font-medium text-muted-taupe hover:text-foreground border border-border bg-elevated cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveAlias}
                disabled={savingAlias || !aliasInput.trim()}
                className="rounded-full bg-[#F27A24] px-5 py-2 text-xs font-semibold text-white hover:brightness-110 shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                {savingAlias ? "Saving..." : "Save Alias"}
              </button>
            </div>
          </div>
        </div>
      )}

      {!loading && data && data.mesh_nodes.length === 0 && data.clients.length === 0 && (
        <div className="flex items-center justify-center py-20 text-muted-taupe text-sm">
          No network devices found.
        </div>
      )}

      {loading && !data && (
        <div className="flex items-center justify-center py-20 text-muted-taupe text-sm animate-pulse">
          Loading network data...
        </div>
      )}
    </div>
  );
}
