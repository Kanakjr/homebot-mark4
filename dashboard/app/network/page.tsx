"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader, Segmented, Stat, type IconName } from "@/components/ui";
import { getNetwork } from "@/lib/api";
import { cn } from "@/lib/utils";
import { readableName } from "@/lib/display";
import type {
  NetworkResponse,
  MeshNode,
  NetworkClient,
  BandwidthSensor,
} from "@/lib/types";
import {
  ResponsiveContainer,
  LineChart,
  Line,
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

function getDeviceCategoryIcon(client: NetworkClient): IconName {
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
    return "devices";
  }
  if (
    name.includes("phone") ||
    name.includes("pixel") ||
    name.includes("iphone") ||
    name.includes("mobile") ||
    name.includes("galaxy") ||
    name.includes("oneplus")
  ) {
    return "phone";
  }
  if (
    name.includes("wiz") ||
    name.includes("bulb") ||
    name.includes("light") ||
    name.includes("lamp")
  ) {
    return "light";
  }
  if (
    name.includes("camera") ||
    name.includes("c220") ||
    name.includes("cam") ||
    name.includes("tapo_c")
  ) {
    return "camera";
  }
  if (name.includes("printer") || name.includes("bambu") || name.includes("3d")) {
    return "printer";
  }
  if (
    name.includes("plug") ||
    name.includes("p110") ||
    name.includes("workstation") ||
    name.includes("desk")
  ) {
    return "power";
  }
  if (name.includes("purifier") || name.includes("air") || name.includes("xiaomi")) {
    return "air";
  }
  if (
    name.includes("echo") ||
    name.includes("alexa") ||
    name.includes("speaker") ||
    name.includes("spotify")
  ) {
    return "speaker";
  }
  if (type === "wired") {
    return "server";
  }
  return "wifi";
}

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="card !rounded-tile !p-3 text-[13px] shadow-pop">
      <p className="mb-1 text-ink-muted">{label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center justify-between gap-4 tabular-nums">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
            {p.name}
          </span>
          <span className="font-semibold">{formatBandwidth(p.value || 0)}</span>
        </p>
      ))}
    </div>
  );
}

function Dot({ tone }: { tone: "ok" | "off" | "bad" }) {
  return <span aria-hidden="true" className={cn("h-2.5 w-2.5 shrink-0 rounded-full", tone === "ok" ? "bg-ok" : tone === "bad" ? "bg-danger" : "bg-ink-muted")} />;
}

function MeshNodeCard({ node }: { node: MeshNode }) {
  const online = node.internet_online;
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="card-title flex min-w-0 items-center gap-2">
          <Dot tone={online ? "ok" : "bad"} />
          <span className="truncate">{node.friendly_name}</span>
        </h3>
        {node.master && <span className="chip">Main</span>}
      </div>
      <dl className="space-y-1 text-sm">
        {[
          ["Status", online ? "Online" : "Offline"],
          ["Address", node.ip],
          ["Model", node.model && `${node.model} v${node.hw_version}`],
          ["Firmware", node.sw_version?.split(" Build")[0]],
        ]
          .filter(([, value]) => value)
          .map(([term, value]) => (
          <div key={term} className="flex justify-between gap-4">
            <dt className="text-ink-muted">{term}</dt>
            <dd className={cn("min-w-0 truncate", term === "Address" && "font-mono text-[13px]", term === "Status" && !online && "text-danger")}>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function ClientRow({ client }: { client: NetworkClient }) {
  const isOnline = client.state === "home" || client.down_kbps > 0 || client.up_kbps > 0;
  const band = BAND_LABELS[client.connection_type] || client.connection_type;
  const hasTraffic = client.down_kbps > 0 || client.up_kbps > 0;

  return (
    <div className="flex min-h-14 items-center gap-3 py-2">
      <Icon name={getDeviceCategoryIcon(client)} className="text-ink-muted" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <Dot tone={isOnline ? "ok" : "off"} />
          <span className="truncate text-[15px] font-semibold">{client.friendly_name}</span>
          <span className="sr-only">{isOnline ? "online" : "offline"}</span>
        </span>
        <span className="block truncate text-[13px] text-ink-muted">
          <span className="font-mono">{client.ip}</span> · {band}
          {client.deco_device && ` · via ${client.deco_device}`}
        </span>
      </span>
      <span className="shrink-0 text-right text-[13px] tabular-nums text-ink-muted">
        {hasTraffic ? (
          <>
            <span className="block text-ink">Down {formatBandwidth(client.down_kbps)}</span>
            <span className="block">Up {formatBandwidth(client.up_kbps)}</span>
          </>
        ) : (
          "Idle"
        )}
      </span>
    </div>
  );
}

function BandwidthRow({ sensor }: { sensor: BandwidthSensor }) {
  const maxKbps = 10000;
  const pct = Math.min((sensor.state / maxKbps) * 100, 100);
  const isDown = sensor.entity_id.includes("down");

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-[15px]">
        <p className="min-w-0 truncate">{sensor.friendly_name}</p>
        <p className="shrink-0 font-semibold tabular-nums">{formatBandwidth(sensor.state)}</p>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
        <div className={cn("h-full rounded-full", isDown ? "bg-ok" : "bg-grad-selection")} style={{ width: `${pct}%` }} />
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
    if (lower.includes("down")) return "var(--hb-ok)"; // download
    if (lower.includes("up")) return "var(--hb-accent)"; // upload
    return "rgb(var(--hb-violet-rgb))";
  };

  const oneNode = Object.keys(clientsByNode).length === 1; // then its list takes the whole width
  const gatewayOnline = data?.mesh_nodes.some((n) => n.internet_online);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader title="Network" />

      {error && (
        <p role="alert" className="rounded-tile bg-danger/10 p-4 text-[15px] text-danger">
          Could not load network data: {error}
        </p>
      )}

      {data?.stale && !error && (
        <p role="status" className="rounded-tile bg-warn/10 p-4 text-[15px] text-warn">
          The router has not answered yet, so no nodes or devices are shown.
        </p>
      )}

      {data && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Card>
            <Stat label="Internet" value={<span className={gatewayOnline ? "text-ok" : "text-danger"}>{gatewayOnline ? "Online" : "Offline"}</span>} />
          </Card>
          <Card>
            <Stat label="Devices online" value={onlineCount} />
            <p className="mt-1 text-[13px] text-ink-muted">
              {wifiCount} Wi-Fi, {wiredCount} wired
            </p>
          </Card>
          <Card>
            <Stat label="Download" value={formatBandwidth(data.total_down_kbps)} className="[&_.big-number]:text-2xl sm:[&_.big-number]:text-[30px]" />
          </Card>
          <Card>
            <Stat label="Upload" value={formatBandwidth(data.total_up_kbps)} className="[&_.big-number]:text-2xl sm:[&_.big-number]:text-[30px]" />
          </Card>
          <Card className="col-span-2 lg:col-span-1">
            <Stat label="Mesh nodes" value={data.mesh_nodes.length} />
          </Card>
        </div>
      )}

      {data && data.mesh_nodes.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.mesh_nodes.map((node) => (
            <MeshNodeCard key={node.entity_id} node={node} />
          ))}
        </div>
      )}

      {data && (chartData.length > 0 || data.bandwidth_sensors.length > 0) && (
        <Card>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="card-title">Speed over time</h2>
            <Segmented
              label="Time range"
              options={TIME_RANGES.map((r) => ({ value: String(r.hours), label: r.label }))}
              value={String(hours)}
              onChange={(v) => setHours(Number(v))}
              className="flex-wrap sm:flex-nowrap lg:w-[30rem] [&>*]:basis-1/5 sm:[&>*]:basis-0"
            />
          </div>

          {chartData.length > 0 ? (
            <>
              <div className="h-64 sm:h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ left: 0, right: 8, top: 8 }}>
                    <CartesianGrid vertical={false} stroke="var(--hb-line)" />
                    <XAxis dataKey="time" tick={{ fontSize: 13, fill: "var(--hb-muted)" }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                    <YAxis tick={{ fontSize: 13, fill: "var(--hb-muted)" }} axisLine={false} tickLine={false} tickFormatter={(v) => formatBandwidth(v)} width={72} />
                    <Tooltip content={<CustomTooltip />} cursor={{ stroke: "var(--hb-muted)" }} />
                    {chartSeries.map((name) => (
                      <Line key={name} type="monotone" dataKey={name} name={readableName(name)} stroke={getSeriesColor(name)} strokeWidth={1.8} dot={false} connectNulls isAnimationActive={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {chartSeries.map((name) => (
                  <li key={name} className="flex items-center gap-1.5 text-[13px] text-ink-muted">
                    <span className="h-2 w-4 rounded-full" style={{ backgroundColor: getSeriesColor(name) }} />
                    {readableName(name)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Empty message="No readings in this range." />
          )}

          {data.bandwidth_sensors.length > 0 && (
            <div className="tile mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.bandwidth_sensors.map((sensor) => (
                <BandwidthRow key={sensor.entity_id} sensor={sensor} />
              ))}
            </div>
          )}
        </Card>
      )}

      {data && data.clients.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="card-title">Connected devices</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Sort devices"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="h-12 cursor-pointer rounded-tile border border-border bg-card px-3 text-sm font-semibold text-ink"
              >
                <option value="bandwidth">Sort by speed</option>
                <option value="name">Sort by name</option>
                <option value="ip">Sort by address</option>
              </select>
              <Segmented
                label="Show devices"
                options={[
                  { value: "all", label: "All" },
                  { value: "active", label: "Active" },
                  { value: "offline", label: "Offline" },
                ]}
                value={filter}
                onChange={setFilter}
              />
            </div>
          </div>

          <div className={cn("grid items-start gap-4", !oneNode && "lg:grid-cols-2")}>
            {Object.entries(clientsByNode).map(([node, nodeClients]) => (
              <Card key={node}>
                <CardTitle right={nodeClients.length}>{node}</CardTitle>
                <ul className={oneNode ? "grid gap-x-8 lg:grid-cols-2" : undefined}>
                  {nodeClients.map((c) => (
                    <li key={c.entity_id} className="min-w-0 border-t border-border">
                      <ClientRow client={c} />
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
          {sortedAndFilteredClients.length === 0 && <Empty message="No devices match." />}
        </section>
      )}

      {!loading && data && data.mesh_nodes.length === 0 && data.clients.length === 0 && <Empty message="No network devices found." />}

      {loading && !data && <Empty message="Loading network data..." />}
    </div>
  );
}
