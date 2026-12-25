"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { Card, Empty, Icon, PageHeader, Segmented, Stat, Switch, type IconName } from "@/components/ui";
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
  { label: "6h", hours: 6, words: "6 hours" },
  { label: "12h", hours: 12, words: "12 hours" },
  { label: "24h", hours: 24, words: "24 hours" },
  { label: "48h", hours: 48, words: "48 hours" },
  { label: "7d", hours: 168, words: "7 days" },
  { label: "30d", hours: 720, words: "30 days" },
  { label: "90d", hours: 2160, words: "90 days" },
  { label: "1y", hours: 8760, words: "year" },
];

// One colour per plug, in the order the home lists them.
const PLUG_COLORS = ["var(--hb-accent)", "var(--hb-ok)", "rgb(var(--hb-violet-rgb))", "var(--hb-warn)", "var(--hb-muted)"];

function plugIcon(name: string): IconName {
  if (/workstation|computer|server/i.test(name)) return "server";
  return /desk/i.test(name) ? "devices" : "power";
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
    <div className="card !rounded-tile !p-3 text-[13px] shadow-pop">
      <p className="mb-1 text-ink-muted">{label}</p>
      {payload.map((p: any) => (
        <p key={p.graphicalItemId ?? p.name} className="flex items-center justify-between gap-4 tabular-nums">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
            {p.name}
          </span>
          <span className="font-semibold">{p.value?.toFixed(1)} W</span>
        </p>
      ))}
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
  icon: IconName;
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
  const cost = device.cost !== undefined && device.cost > 0 ? money(device.cost, currency) : null;
  return (
    <Card>
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 className="card-title flex min-w-0 items-center gap-2">
          <Icon name={device.icon} className="text-ink-muted" />
          <span className="truncate">{device.name}</span>
        </h2>
        {device.protected ? (
          <span className="flex h-11 w-11 shrink-0 items-center justify-center text-ink-muted" role="img" aria-label="Protected plug: it always stays on" title="Protected plug: it always stays on">
            <Icon name="lock" size={18} />
          </span>
        ) : (
          <Switch checked={device.isOn} onChange={() => onToggle(device.id)} label={device.name} />
        )}
      </div>

      <p className="big-number mt-1">
        {device.energyKwh !== undefined ? device.energyKwh.toFixed(2) : "—"}
        <span className="ml-1 text-base font-medium text-ink-muted">kWh today</span>
      </p>
      <div className="mt-1 flex items-center gap-3 text-sm text-ink-muted">
        <span className="shrink-0 tabular-nums">{device.powerW.toFixed(0)} W now</span>
        <span className="h-2 flex-1 overflow-hidden rounded-full bg-track" aria-hidden="true">
          <span className={cn("block h-full rounded-full", isHigh ? "bg-grad-now" : "bg-grad-selection")} style={{ width: `${device.isOn ? loadPct : 0}%` }} />
        </span>
      </div>
      <p className="mt-1 text-[13px] text-ink-muted">
        {!device.isOn ? "Off" : isHigh ? "Using a lot" : isStandby ? "Standby" : "On"}
        {device.protected && ", always on"}
        {cost && `, ${cost} today`}
      </p>
    </Card>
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

  // The big number: what all plugs drew together, averaged over the readings in the range.
  const averageW = chartData.length
    ? chartData.reduce((sum, row) => sum + chartSeries.reduce((t, { id }) => t + (Number((row as Record<string, unknown>)[id]) || 0), 0), 0) / chartData.length
    : null;
  const rangeText = TIME_RANGES.find((r) => r.hours === hours)?.words;
  const price = data?.cost?.rate ? money(data.cost.rate, data.cost.currency) : null;
  const monthly = data?.cost?.rate ? money(projectedMonthlyBill, data.cost.currency, 0) : null;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader title="Energy" />

      {error && (
        <p role="alert" className="rounded-tile bg-danger/10 p-4 text-[15px] text-danger">
          Could not load energy data: {error}
        </p>
      )}

      {data && (
        <div className={cn("grid gap-4", price ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          <Card>
            <Stat label="Right now" value={totalPower.toFixed(0)} unit="W" />
            <p className="mt-1 text-[13px] text-ink-muted">
              {powerSensors.length} {powerSensors.length === 1 ? "plug" : "plugs"}
            </p>
          </Card>
          <Card>
            <Stat label="Used today" value={totalEnergy.toFixed(2)} unit="kWh" />
          </Card>
          {price && (
            <Card>
              <Stat label="Cost today" value={money(data.cost.total, data.cost.currency)} />
              <p className="mt-1 text-[13px] text-ink-muted">
                at {price} a kWh{monthly && `, about ${monthly} a month`}
              </p>
            </Card>
          )}
        </div>
      )}

      {data && (
        <Card>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h2 className="card-title">Power over time</h2>
              {averageW !== null && (
                <p className="big-number">
                  {averageW.toFixed(0)}
                  <span className="ml-2 text-base font-medium text-ink-muted">W on average, last {rangeText}</span>
                </p>
              )}
            </div>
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
                  <AreaChart data={chartData} margin={{ left: 0, right: 8, top: 8 }}>
                    <defs>
                      {chartSeries.map(({ id, color }, i) => (
                        <linearGradient key={id} id={`energyGrad-${i}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={color} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={color} stopOpacity={0.02} />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--hb-line)" />
                    <XAxis dataKey="time" tick={{ fontSize: 13, fill: "var(--hb-muted)" }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
                    <YAxis tick={{ fontSize: 13, fill: "var(--hb-muted)" }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v} W`} width={56} />
                    <Tooltip content={<CustomTooltip />} cursor={{ stroke: "var(--hb-muted)" }} />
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
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {chartSeries.map(({ id, name, color }) => (
                  <li key={id} className="flex items-center gap-1.5 text-[13px] text-ink-muted">
                    <span className="h-2 w-4 rounded-full" style={{ backgroundColor: color }} />
                    {name}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Empty message="No readings in this range." />
          )}
        </Card>
      )}

      {monitoredDevices.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {monitoredDevices.map((dev) => (
            <MonitoredDeviceCard key={dev.id} device={dev} currency={data?.cost?.currency} onToggle={handleTogglePlug} />
          ))}
        </div>
      )}

      {!loading && data && monitoredDevices.length === 0 && <Empty message="No plugs that report power were found." />}

      {loading && !data && <Empty message="Loading energy data..." />}
    </div>
  );
}
