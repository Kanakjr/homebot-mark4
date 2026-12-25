"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { Card, CardTitle, Empty, PageHeader, Segmented, Stat } from "@/components/ui";
import { getAnalytics } from "@/lib/api";
import { dayLabeler, readableName, shortNumber } from "@/lib/display";
import type { AnalyticsDataPoint } from "@/lib/types";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

const TIME_RANGES = [
  { label: "7d", hours: 168 },
  { label: "14d", hours: 336 },
  { label: "30d", hours: 720 },
  { label: "90d", hours: 2160 },
  { label: "1y", hours: 8760 },
];

const CHART_COLORS = [
  "var(--hb-accent)", "var(--hb-ok)", "rgb(var(--hb-violet-rgb))", "var(--hb-now-bottom)",
  "var(--hb-muted)", "var(--hb-bars-top)", "var(--hb-now-top)", "var(--hb-compare)",
];

const AXIS = { tick: { fontSize: 13, fill: "var(--hb-muted)" }, axisLine: false, tickLine: false } as const;

interface AllMetrics {
  activity: AnalyticsDataPoint[];
  energy: AnalyticsDataPoint[];
  presence: AnalyticsDataPoint[];
  network: AnalyticsDataPoint[];
}

function CustomTooltip({ active, payload, label, dayLabel }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="card !rounded-tile !p-3 text-[13px] shadow-pop">
      <p className="mb-1 text-ink-muted">{dayLabel ? dayLabel(label) : label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center justify-between gap-4 tabular-nums">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
            {p.name}
          </span>
          <span className="font-semibold">
            {typeof p.value === "number" ? p.value.toLocaleString(undefined, { maximumFractionDigits: 1 }) : p.value}
          </span>
        </p>
      ))}
    </div>
  );
}

function Legend({ series }: { series: string[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
      {series.map((name, i) => (
        <li key={name} className="flex items-center gap-1.5 text-[13px] text-ink-muted">
          <span className="h-2 w-4 rounded-full" style={{ backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }} />
          {readableName(name)}
        </li>
      ))}
    </ul>
  );
}

function AreaPlot({ data, series, id, width }: { data: any[]; series: string[]; id: string; width: number }) {
  const dayLabel = dayLabeler(data.map((d) => d.day));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
        <defs>
          {series.map((name, i) => (
            <linearGradient key={name} id={`${id}-grad-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART_COLORS[i % CHART_COLORS.length]} stopOpacity={0.25} />
              <stop offset="100%" stopColor={CHART_COLORS[i % CHART_COLORS.length]} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} stroke="var(--hb-line)" />
        <XAxis dataKey="day" tickFormatter={dayLabel} {...AXIS} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...AXIS} width={width} tickFormatter={shortNumber} />
        <Tooltip content={<CustomTooltip dayLabel={dayLabel} />} cursor={{ stroke: "var(--hb-muted)" }} />
        {series.map((s, i) => (
          <Area key={s} type="monotone" dataKey={s} name={readableName(s)} stroke={CHART_COLORS[i % CHART_COLORS.length]} fill={`url(#${id}-grad-${i})`} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

function BarPlot({ data, series, stacked }: { data: any[]; series: string[]; stacked?: boolean }) {
  const dayLabel = dayLabeler(data.map((d) => d.day));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--hb-line)" />
        <XAxis dataKey="day" tickFormatter={dayLabel} {...AXIS} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...AXIS} width={40} tickFormatter={shortNumber} />
        <Tooltip content={<CustomTooltip dayLabel={dayLabel} />} cursor={{ fill: "var(--hb-track)" }} />
        {series.map((s, i) => (
          <Bar
            key={s}
            dataKey={s}
            name={readableName(s)}
            stackId={stacked ? "a" : undefined}
            fill={CHART_COLORS[i % CHART_COLORS.length]}
            radius={!stacked || i === series.length - 1 ? [6, 6, 0, 0] : undefined}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

function useActivityChart(data: AnalyticsDataPoint[]) {
  return useMemo(() => {
    const byDay = new Map<string, Record<string, number>>();
    for (const d of data) {
      if (!d.day || !d.domain) continue;
      if (!byDay.has(d.day)) byDay.set(d.day, {});
      byDay.get(d.day)![d.domain] = (byDay.get(d.day)![d.domain] || 0) + (d.events || 0);
    }
    const chartData = Array.from(byDay.entries())
      .map(([day, domains]) => ({ day, ...domains }))
      .sort((a, b) => a.day.localeCompare(b.day));

    const keys = new Set<string>();
    for (const row of chartData) {
      for (const k of Object.keys(row)) if (k !== "day") keys.add(k);
    }
    const series = Array.from(keys)
      .sort((a, b) => {
        const tA = chartData.reduce((s, r) => s + ((r as any)[a] || 0), 0);
        const tB = chartData.reduce((s, r) => s + ((r as any)[b] || 0), 0);
        return tB - tA;
      })
      .slice(0, 8);

    return { chartData, series };
  }, [data]);
}

function useEntityChart(data: AnalyticsDataPoint[], valueKey: "avg" | "transitions" = "avg") {
  return useMemo(() => {
    const byDay = new Map<string, Record<string, number>>();
    for (const d of data) {
      if (!d.day || !d.entity_id) continue;
      const name = d.entity_id.split(".").pop() || d.entity_id;
      const key = valueKey === "transitions" && d.state ? `${name}_${d.state}` : name;
      if (!byDay.has(d.day)) byDay.set(d.day, {});
      byDay.get(d.day)![key] = (byDay.get(d.day)![key] || 0) + ((d as any)[valueKey] || 0);
    }
    const chartData = Array.from(byDay.entries())
      .map(([day, values]) => ({ day, ...values }))
      .sort((a, b) => a.day.localeCompare(b.day));

    const keys = new Set<string>();
    for (const row of chartData) {
      for (const k of Object.keys(row)) if (k !== "day") keys.add(k);
    }
    const series = Array.from(keys).slice(0, 8);
    return { chartData, series };
  }, [data, valueKey]);
}

function EmptyChart() {
  return <Empty message="Nothing recorded." className="h-full" />;
}

function ChartCard({ title, count, series, children }: { title: string; count: number; series: string[]; children: React.ReactNode }) {
  return (
    <Card>
      <CardTitle right={`${count.toLocaleString()} readings`}>{title}</CardTitle>
      <div className="h-56">{series.length ? children : <EmptyChart />}</div>
      <Legend series={series} />
    </Card>
  );
}

interface RankedItem {
  label: string;
  value: number;
}

function TopEntitiesPanel({ title, items, unit }: { title: string; items: RankedItem[]; unit?: string }) {
  const max = items[0]?.value || 1;
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      {items.length === 0 ? (
        <p className="text-[15px] text-ink-muted">Nothing recorded.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.label}>
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <span className="truncate text-[15px]">{readableName(item.label)}</span>
                <span className="shrink-0 text-[13px] tabular-nums text-ink-muted">
                  {item.value.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                  {unit ? ` ${unit}` : ""}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
                <div className="h-full rounded-full bg-grad-bars" style={{ width: `${Math.max((item.value / max) * 100, 2)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function useTopEntities(data: AllMetrics) {
  return useMemo(() => {
    const topActivity: RankedItem[] = [];
    const domainTotals = new Map<string, number>();
    for (const d of data.activity) {
      if (!d.domain) continue;
      domainTotals.set(d.domain, (domainTotals.get(d.domain) || 0) + (d.events || 0));
    }
    for (const [label, value] of Array.from(domainTotals.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      topActivity.push({ label, value });
    }

    const topEnergy: RankedItem[] = [];
    const energyTotals = new Map<string, { sum: number; count: number }>();
    for (const d of data.energy) {
      if (!d.entity_id) continue;
      const name = d.entity_id.split(".").pop() || d.entity_id;
      const prev = energyTotals.get(name) || { sum: 0, count: 0 };
      energyTotals.set(name, { sum: prev.sum + (d.avg || 0), count: prev.count + 1 });
    }
    for (const [label, { sum, count }] of Array.from(energyTotals.entries())
      .sort((a, b) => b[1].sum / b[1].count - a[1].sum / a[1].count)
      .slice(0, 5)) {
      topEnergy.push({ label, value: Math.round((sum / count) * 10) / 10 });
    }

    const topPresence: RankedItem[] = [];
    const presenceTotals = new Map<string, number>();
    for (const d of data.presence) {
      if (!d.entity_id) continue;
      const name = d.entity_id.split(".").pop() || d.entity_id;
      presenceTotals.set(name, (presenceTotals.get(name) || 0) + (d.transitions || 0));
    }
    for (const [label, value] of Array.from(presenceTotals.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      topPresence.push({ label, value });
    }

    const topNetwork: RankedItem[] = [];
    const netTotals = new Map<string, { sum: number; count: number }>();
    for (const d of data.network) {
      if (!d.entity_id) continue;
      const name = d.entity_id.split(".").pop() || d.entity_id;
      const prev = netTotals.get(name) || { sum: 0, count: 0 };
      netTotals.set(name, { sum: prev.sum + (d.avg || 0), count: prev.count + 1 });
    }
    for (const [label, { sum, count }] of Array.from(netTotals.entries())
      .sort((a, b) => b[1].sum / b[1].count - a[1].sum / a[1].count)
      .slice(0, 5)) {
      topNetwork.push({ label, value: Math.round((sum / count) * 10) / 10 });
    }

    return { topActivity, topEnergy, topPresence, topNetwork };
  }, [data]);
}

function useStats(data: AllMetrics) {
  return useMemo(() => {
    const totalEvents = data.activity.reduce((s, d) => s + (d.events || 0), 0);

    const entityIds = new Set<string>();
    for (const d of [...data.energy, ...data.presence, ...data.network]) {
      if (d.entity_id) entityIds.add(d.entity_id);
    }

    const dayEvents = new Map<string, number>();
    for (const d of data.activity) {
      if (!d.day) continue;
      dayEvents.set(d.day, (dayEvents.get(d.day) || 0) + (d.events || 0));
    }
    let busiestDay = "";
    let busiestCount = 0;
    for (const [day, count] of dayEvents) {
      if (count > busiestCount) {
        busiestDay = day;
        busiestCount = count;
      }
    }

    const allDays = new Set<string>();
    for (const list of [data.activity, data.energy, data.presence, data.network]) {
      for (const d of list) if (d.day) allDays.add(d.day);
    }
    const dayCount = allDays.size || 1;
    const avgDaily = Math.round(totalEvents / dayCount);

    return {
      totalEvents,
      uniqueEntities: entityIds.size,
      busiestDay: busiestDay ? dayLabeler([...allDays])(busiestDay) : "--",
      avgDaily,
    };
  }, [data]);
}

export default function AnalyticsPage() {
  const [hours, setHours] = useState(168);
  const [metrics, setMetrics] = useState<AllMetrics>({
    activity: [],
    energy: [],
    presence: [],
    network: [],
  });
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [activity, energy, presence, network] = await Promise.all([
        getAnalytics("activity", hours),
        getAnalytics("energy", hours),
        getAnalytics("presence", hours),
        getAnalytics("network", hours),
      ]);
      setMetrics({
        activity: activity.data,
        energy: energy.data,
        presence: presence.data,
        network: network.data,
      });
    } catch {
      /* silently fail */
    } finally {
      setLoading(false);
    }
  }, [hours]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const stats = useStats(metrics);
  const { topActivity, topEnergy, topPresence, topNetwork } = useTopEntities(metrics);

  const activityChart = useActivityChart(metrics.activity);
  const presenceChart = useEntityChart(metrics.presence, "transitions");
  const energyChart = useEntityChart(metrics.energy, "avg");
  const networkChart = useEntityChart(metrics.network, "avg");

  const hasAnyData =
    metrics.activity.length > 0 ||
    metrics.energy.length > 0 ||
    metrics.presence.length > 0 ||
    metrics.network.length > 0;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader
        title="Analytics"
        right={
          <Segmented
            label="Time range"
            options={TIME_RANGES.map((r) => ({ value: String(r.hours), label: r.label }))}
            value={String(hours)}
            onChange={(v) => setHours(Number(v))}
            className="w-full sm:w-80"
          />
        }
      />

      {loading && !hasAnyData ? (
        <Empty message="Loading analytics..." />
      ) : !hasAnyData ? (
        <Empty message="Nothing recorded in this range yet. It builds up while HomeBot runs." />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Card>
              <Stat label="Events" value={stats.totalEvents.toLocaleString()} />
            </Card>
            <Card>
              <Stat label="Things tracked" value={stats.uniqueEntities} />
            </Card>
            <Card>
              <Stat label="Busiest day" value={stats.busiestDay} />
            </Card>
            <Card>
              <Stat label="Events a day" value={stats.avgDaily.toLocaleString()} />
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ChartCard title="Activity" count={metrics.activity.length} series={activityChart.series}>
              <BarPlot data={activityChart.chartData} series={activityChart.series} stacked />
            </ChartCard>
            <ChartCard title="Energy" count={metrics.energy.length} series={energyChart.series}>
              <AreaPlot data={energyChart.chartData} series={energyChart.series} id="energy" width={40} />
            </ChartCard>
            <ChartCard title="Presence" count={metrics.presence.length} series={presenceChart.series}>
              <BarPlot data={presenceChart.chartData} series={presenceChart.series} />
            </ChartCard>
            <ChartCard title="Network" count={metrics.network.length} series={networkChart.series}>
              <AreaPlot data={networkChart.chartData} series={networkChart.series} id="network" width={48} />
            </ChartCard>
          </div>

          <h2 className="card-title pt-2">Top five</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <TopEntitiesPanel title="Activity" items={topActivity} unit="events" />
            <TopEntitiesPanel title="Energy" items={topEnergy} unit="average" />
            <TopEntitiesPanel title="Presence" items={topPresence} unit="changes" />
            <TopEntitiesPanel title="Network" items={topNetwork} unit="kB/s" />
          </div>
        </>
      )}
    </div>
  );
}
