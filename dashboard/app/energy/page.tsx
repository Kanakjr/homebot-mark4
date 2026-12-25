"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import { getEnergy, toggleEntity } from "@/lib/api";
import { energyId } from "@/lib/home";
import { useEntities } from "@/lib/hooks/useEntities";
import { useHome } from "@/lib/hooks/useHome";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { EnergyResponse, EnergySensor, EnergyHistoryPoint } from "@/lib/types";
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

// One colour per plug, in the order the home lists them.
const PLUG_COLORS = ["#F27A24", "#0EA5E9", "#10B981", "#A855F7", "#EC4899"];

function plugIcon(name: string): string {
  if (/workstation|computer|server/i.test(name)) return "💻";
  return /desk/i.test(name) ? "🖥️" : "🔌";
}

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

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-2xl border border-border bg-card/95 px-4 py-3 text-xs shadow-2xl backdrop-blur-xl">
      <p className="mb-2 text-subtle-taupe font-medium border-b border-border/50 pb-1">{label}</p>
      <div className="space-y-1.5">
        {payload.map((p: any) => (
          <div key={p.graphicalItemId ?? p.name} className="flex items-center justify-between gap-4 font-mono">
            <span className="flex items-center gap-1.5" style={{ color: p.color }}>
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
              <span className="capitalize">{p.name}</span>:
            </span>
            <span className="font-semibold text-foreground">{p.value?.toFixed(1)} W</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface UnifiedDevice {
  id: string;
  name: string;
  protected: boolean;
  powerW: number;
  energyKwh?: number;
  cost?: number;
  isOn: boolean;
  icon: string;
}

function MonitoredDeviceCard({
  device,
  currency,
  onToggle,
}: {
  device: UnifiedDevice;
  currency: string | null | undefined;
  onToggle: (id: string) => void;
}) {
  const maxScale = 300; // max expected watts for gauge visualization
  const loadPct = Math.min(100, Math.max(0, (device.powerW / maxScale) * 100));
  const isHigh = device.powerW > 150;
  const isStandby = device.powerW < 15 && device.isOn;
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm hover:border-border/80 transition-all flex flex-col justify-between">
      {/* Header: Device Name, Icon, Power Switch */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-elevated flex items-center justify-center text-lg shadow-xs">
            {device.icon}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground capitalize tracking-tight leading-tight">
              {device.name}
            </h3>
            <span
              className={cn(
                "text-[10px] font-mono px-2 py-0.5 rounded-full font-medium inline-block mt-0.5",
                !device.isOn
                  ? "bg-elevated text-muted-taupe border border-border"
                  : isHigh
                  ? "bg-[#F27A24]/15 text-[#F27A24] border border-[#F27A24]/30"
                  : isStandby
                  ? "bg-neutral-500/10 text-muted-taupe border border-border"
                  : "bg-emerald-500/15 text-emerald-500 border border-emerald-500/30"
              )}
            >
              {!device.isOn ? "Powered Off" : isHigh ? "High Load" : isStandby ? "Standby" : "Active"}
            </span>
          </div>
        </div>

        {/* Protected Infrastructure Badge or Toggle Switch */}
        {device.protected ? (
          <div
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-elevated border border-border text-[10px] font-mono text-emerald-500 font-semibold"
            title="Protected plug: it always stays on"
          >
            <span>🔒</span>
            <span>ALWAYS ON</span>
          </div>
        ) : (
          <button
            onClick={() => onToggle(device.id)}
            className={cn(
              "w-11 h-6 rounded-full p-0.5 flex items-center transition-all cursor-pointer shadow-inner",
              device.isOn ? "bg-[#F27A24] justify-end" : "bg-elevated justify-start border border-border"
            )}
            title={device.isOn ? "Turn Off Device" : "Turn On Device"}
          >
            <div className="w-5 h-5 rounded-full bg-white shadow-md transition-transform" />
          </button>
        )}
      </div>

      {/* Main Metric Split: Live Load + Energy / Cost */}
      <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-border/50">
        {/* Left: Live Power Load */}
        <div>
          <span className="text-[11px] text-muted-taupe font-medium block">Live Load</span>
          <div className="flex items-baseline gap-1 mt-0.5">
            <span className="text-2xl font-bold font-mono tracking-tight text-foreground">
              {device.powerW.toFixed(0)}
            </span>
            <span className="text-xs text-muted-taupe font-mono">W</span>
          </div>
          {/* Progress load bar */}
          <div className="mt-2 h-1.5 w-full rounded-full bg-elevated border border-border/40 overflow-hidden">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                !device.isOn ? "w-0" : isHigh ? "bg-[#F27A24]" : "bg-emerald-500"
              )}
              style={{ width: `${device.isOn ? loadPct : 0}%` }}
            />
          </div>
        </div>

        {/* Right: Cumulative Energy & Cost */}
        <div className="border-l border-border/50 pl-3">
          <span className="text-[11px] text-muted-taupe font-medium block">Energy Today</span>
          <div className="flex items-baseline gap-1 mt-0.5">
            <span className="text-2xl font-bold font-mono tracking-tight text-blue-500 dark:text-blue-400">
              {device.energyKwh !== undefined ? device.energyKwh.toFixed(2) : "—"}
            </span>
            <span className="text-xs text-muted-taupe font-mono">kWh</span>
          </div>
          {device.cost !== undefined && device.cost > 0 && currency && (
            <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 font-medium block mt-1">
              {money(device.cost, currency)} today
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export default function EnergyPage() {
  const { home } = useHome();
  const { data: live } = useEntities();
  const [data, setData] = useState<EnergyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hours, setHours] = useState(24);

  const fetchData = useCallback(async (h: number) => {
    setLoading(true);
    try {
      const energyResult = await getEnergy(h);
      setData(energyResult);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(hours);
    const interval = setInterval(() => fetchData(hours), 30_000);
    return () => clearInterval(interval);
  }, [hours, fetchData]);

  const { powerSensors, energySensors, batteries } = useMemo(() => {
    if (!data) return { powerSensors: [], energySensors: [], batteries: [] };
    return {
      powerSensors: data.current.filter((s) => s.device_class === "power"),
      energySensors: data.current.filter((s) => s.device_class === "energy"),
      batteries: data.current.filter((s) => s.device_class === "battery").sort((a, b) => a.state - b.state),
    };
  }, [data]);

  const totalPower = useMemo(
    () => powerSensors.reduce((sum, s) => sum + s.state, 0),
    [powerSensors]
  );

  const totalEnergy = useMemo(
    () => energySensors.reduce((sum, s) => sum + s.state, 0),
    [energySensors]
  );

  // Projected monthly cost calculation based on 24h consumption
  const projectedMonthlyBill = useMemo(() => {
    if (!data?.cost?.rate) return null;
    const dailyKwh = totalEnergy > 0 ? totalEnergy : (totalPower * 24) / 1000;
    const monthlyKwh = dailyKwh * 30;
    return monthlyKwh * data.cost.rate;
  }, [totalEnergy, totalPower, data?.cost]);

  // Merge power + energy into unified monitored devices. A plug the home did not describe stays locked.
  const plugOf = useCallback((id: string) => home?.plugs.find((p) => p.entity_id === id), [home]);

  const monitoredDevices = useMemo<UnifiedDevice[]>(() => {
    if (!data) return [];
    const rate = data.cost?.rate;
    const states = Object.values(live?.domains ?? {}).flatMap((d) => d?.entities ?? []);
    return powerSensors.map((p) => {
      const plug = plugOf(p.entity_id);
      const name = plug?.name ?? (p.friendly_name || p.entity_id);
      const locked = plug?.protected ?? true;
      const kwh = energySensors.find((e) => e.entity_id === energyId(p.entity_id))?.state;
      const state = states.find((e) => e.entity_id === p.entity_id)?.state;
      return {
        id: p.entity_id,
        name,
        protected: locked,
        powerW: p.state,
        energyKwh: kwh,
        cost: kwh === undefined || !rate ? undefined : kwh * rate,
        isOn: locked || state === "on" || (state !== "off" && p.state > 0.5),
        icon: plugIcon(name),
      };
    });
  }, [data, live, plugOf, powerSensors, energySensors]);

  const handleTogglePlug = async (entityId: string) => {
    if (plugOf(entityId)?.protected !== false) return;
    try {
      await toggleEntity(entityId);
      setTimeout(() => fetchData(hours), 600);
    } catch (err) {
      console.error("Failed to toggle plug:", err);
    }
  };

  const chartData = useMemo(() => {
    if (!data?.history.length) return [];

    const buckets = new Map<string, Record<string, number>>();
    for (const point of data.history) {
      const key =
        hours <= 24
          ? formatTime(point.ts)
          : hours <= 168
          ? formatDateTime(point.ts)
          : formatDate(point.ts);
      if (!buckets.has(key)) buckets.set(key, {});
      buckets.get(key)![point.entity_id] = point.value;
    }

    return Array.from(buckets.entries()).map(([time, values]) => ({
      time,
      ...values,
    }));
  }, [data, hours]);

  // Two plugs may share a name, so the series are told apart by id.
  const chartSeries = powerSensors
    .map((p, i) => ({ id: p.entity_id, name: plugOf(p.entity_id)?.name ?? p.friendly_name, color: PLUG_COLORS[i % PLUG_COLORS.length] }))
    .filter(({ id }) => data?.history.some((point) => point.entity_id === id));

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto pb-28">
      {/* 1. Header & Time Range Selector */}
      <BlurFade delay={0}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between pb-3 border-b border-border">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight">Energy</h1>
            <p className="text-sm text-subtle-taupe mt-1">
              Power consumption, real-time load telemetry, and utility costs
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
          Error loading energy data: {error}
        </div>
      )}

      {/* 2. Top Summary KPI Cards (With Projected Monthly Bill) */}
      <BlurFade delay={0.05}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Total Live Power</p>
            <p className="mt-1 text-2xl font-bold font-mono text-[#F27A24] tracking-tight">
              {totalPower.toFixed(0)}
              <span className="ml-1 text-xs text-muted-taupe font-sans font-medium">W</span>
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">
              {powerSensors.length} monitored plugs
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
            <p className="text-xs text-subtle-taupe font-medium">Total Energy Today</p>
            <p className="mt-1 text-2xl font-bold font-mono text-blue-500 dark:text-blue-400 tracking-tight">
              {totalEnergy.toFixed(2)}
              <span className="ml-1 text-xs text-muted-taupe font-sans font-medium">kWh</span>
            </p>
            <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">Rolling 24-hour cycle</p>
          </div>

          {data?.cost?.rate ? (
            <>
              <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
                <p className="text-xs text-subtle-taupe font-medium">Cost Today</p>
                <p className="mt-1 text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tracking-tight">
                  {money(data.cost.total, data.cost.currency)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">
                  @{data.cost.rate}/kWh tariff
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all">
                <p className="text-xs text-subtle-taupe font-medium">Projected Monthly Bill</p>
                <p className="mt-1 text-2xl font-bold font-mono text-foreground tracking-tight">
                  {money(projectedMonthlyBill, data.cost.currency, 0)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-taupe font-mono">
                  Based on rolling load avg
                </p>
              </div>
            </>
          ) : null}
        </div>
      </BlurFade>

      {/* 3. Power Consumption Over Time Chart (With Legend & Y-axis 'W' units) */}
      {chartData.length > 0 && (
        <BlurFade delay={0.1}>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-semibold text-foreground tracking-tight">
                  Power Over Time
                </h2>
                <p className="text-xs text-muted-taupe mt-0.5">Continuous wattage draw per monitored circuit</p>
              </div>

              {/* Chart Legend */}
              <div className="flex items-center gap-3">
                {chartSeries.map(({ id, name, color }) => (
                  <div key={id} className="flex items-center gap-1.5 text-xs font-mono">
                    <span
                      className="w-2.5 h-2.5 rounded-full shadow-xs"
                      style={{ backgroundColor: color }}
                    />
                    <span className="text-muted-taupe hover:text-foreground transition-colors capitalize">
                      {name}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="h-64 sm:h-80">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    {chartSeries.map(({ id, color }, i) => {
                      return (
                        <linearGradient key={id} id={`energyGrad-${i}`} x1="0" y1="0" x2="0" y2="1">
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
                    tickFormatter={(v) => `${v}W`}
                    width={55}
                  />
                  <Tooltip content={<CustomTooltip />} />
                  {chartSeries.map(({ id, name, color }, i) => (
                    <Area
                      key={id}
                      type="monotone"
                      dataKey={(row: Record<string, number>) => row[id]}
                      name={name}
                      stroke={color}
                      fill={`url(#energyGrad-${i})`}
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

      {/* 4. Unified Monitored Devices (Merged Live Power + Energy kWh + Cost + Toggle) */}
      {monitoredDevices.length > 0 && (
        <BlurFade delay={0.15}>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-foreground tracking-tight">
                  Monitored Devices
                </h2>
                <p className="text-xs text-muted-taupe mt-0.5">
                  Direct hardware telemetry and power control for smart outlets
                </p>
              </div>
              <span className="text-xs font-mono text-muted-taupe">
                {monitoredDevices.length} Connected Plugs
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {monitoredDevices.map((dev) => (
                <MonitoredDeviceCard
                  key={dev.id}
                  device={dev}
                  currency={data?.cost?.currency}
                  onToggle={handleTogglePlug}
                />
              ))}
            </div>
          </div>
        </BlurFade>
      )}

      {/* Empty State */}
      {!loading && data && monitoredDevices.length === 0 && (
        <div className="flex items-center justify-center py-20 text-muted-taupe text-sm">
          No energy sensors found. Connect Tapo P110 smart plugs to monitor live power and costs.
        </div>
      )}

      {loading && !data && (
        <div className="flex items-center justify-center py-20 text-muted-taupe text-sm animate-pulse">
          Loading energy data...
        </div>
      )}
    </div>
  );
}
