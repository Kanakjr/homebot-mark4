"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { Card, CardTitle, Empty, PageHeader, Segmented, Stat } from "@/components/ui";
import { getReportsSummary } from "@/lib/api";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";
import { dayLabeler, readableName, shortNumber } from "@/lib/display";
import type { ReportSummary, ReportDailyPoint, ReportEntitySummary } from "@/lib/types";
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
  { label: "30d", hours: 720 },
  { label: "90d", hours: 2160 },
  { label: "1y", hours: 8760 },
];

const CHART_COLORS = [
  "var(--hb-accent)", "var(--hb-ok)", "rgb(var(--hb-violet-rgb))", "var(--hb-now-bottom)",
  "var(--hb-muted)", "var(--hb-bars-top)", "var(--hb-now-top)", "var(--hb-compare)",
];

const AXIS = { tick: { fontSize: 13, fill: "var(--hb-muted)" }, axisLine: false, tickLine: false } as const;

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

function TrendBadge({ pct }: { pct: number }) {
  const up = pct > 0;
  const flat = Math.abs(pct) < 1;
  return (
    <span className={cn("big-number", !flat && (up ? "text-warn" : "text-ok"))}>
      {flat ? "~" : up ? "+" : ""}
      {pct.toFixed(1)}%
    </span>
  );
}

function DailyChart({
  daily,
  id,
}: {
  daily: ReportDailyPoint[];
  id: string;
}) {
  const { chartData, series } = useMemo(() => {
    const byDay = new Map<string, Record<string, number>>();
    for (const d of daily) {
      if (!byDay.has(d.day)) byDay.set(d.day, {});
      const name = d.entity_id.split(".").pop() || d.entity_id;
      byDay.get(d.day)![name] = d.avg;
    }
    const chartData = Array.from(byDay.entries())
      .map(([day, values]) => ({ day, ...values }))
      .sort((a, b) => a.day.localeCompare(b.day));

    const keys = new Set<string>();
    for (const row of chartData) {
      for (const k of Object.keys(row)) if (k !== "day") keys.add(k);
    }
    return { chartData, series: Array.from(keys).slice(0, 8) };
  }, [daily]);

  if (!chartData.length) return <Empty message="Nothing recorded in this period." className="h-full" />;

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <AreaPlot data={chartData} series={series} id={id} width={48} />
      </div>
      <Legend series={series} />
    </div>
  );
}

function TopConsumersPanel({ title, items, unit }: { title: string; items: ReportEntitySummary[]; unit: string }) {
  const max = items[0]?.avg || 1;
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      {items.length === 0 ? (
        <p className="text-[15px] text-ink-muted">Nothing recorded.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => {
            const name = item.entity_id.split(".").pop() || item.entity_id;
            return (
              <li key={item.entity_id}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 truncate text-[15px]">{readableName(name)}</span>
                  <span className="text-[13px] tabular-nums text-ink-muted">
                    average {item.avg.toLocaleString(undefined, { maximumFractionDigits: 1 })} {unit}, peak{" "}
                    {item.peak.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
                  <div className="h-full rounded-full bg-grad-bars" style={{ width: `${Math.max((item.avg / max) * 100, 2)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function ActivitySummary({ data }: { data: any[] }) {
  const chartData = useMemo(() => {
    const byDay = new Map<string, Record<string, number>>();
    for (const d of data) {
      if (!d.day || !d.domain) continue;
      if (!byDay.has(d.day)) byDay.set(d.day, {});
      byDay.get(d.day)![d.domain] = (byDay.get(d.day)![d.domain] || 0) + (d.events || 0);
    }
    return Array.from(byDay.entries())
      .map(([day, values]) => ({ day, ...values }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }, [data]);

  const series = useMemo(() => {
    const keys = new Set<string>();
    for (const row of chartData) {
      for (const k of Object.keys(row)) if (k !== "day") keys.add(k);
    }
    return Array.from(keys)
      .sort((a, b) => {
        const tA = chartData.reduce((s, r) => s + ((r as any)[a] || 0), 0);
        const tB = chartData.reduce((s, r) => s + ((r as any)[b] || 0), 0);
        return tB - tA;
      })
      .slice(0, 8);
  }, [chartData]);

  if (!chartData.length) return <Empty message="Activity is kept for 30 days." className="h-full" />;

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <BarPlot data={chartData} series={series} stacked />
      </div>
      <Legend series={series} />
    </div>
  );
}

export default function ReportsPage() {
  const [hours, setHours] = useState(720);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getReportsSummary(hours);
      setReport(data);
    } catch {
      /* silently fail */
    } finally {
      setLoading(false);
    }
  }, [hours]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const rangeLabel = TIME_RANGES.find((r) => r.hours === hours)?.label ?? `${hours}h`;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader
        title="Reports"
        right={
          <Segmented
            label="Time range"
            options={TIME_RANGES.map((r) => ({ value: String(r.hours), label: r.label }))}
            value={String(hours)}
            onChange={(v) => setHours(Number(v))}
            className="w-56"
          />
        }
      />

      {loading && !report ? (
        <Empty message="Loading the report..." />
      ) : !report ? (
        <Empty message="No report yet. Readings are collected while HomeBot runs." />
      ) : (
        <>
          <div className={cn("grid grid-cols-2 gap-4", report.energy.rate ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
            <Card>
              <Stat label="Energy used" value={report.energy.total_kwh.toFixed(1)} unit="kWh" />
            </Card>
            {report.energy.rate ? (
              <Card>
                <Stat label="Estimated cost" value={money(report.energy.estimated_cost, report.energy.currency) ?? ""} className="[&_.big-number]:text-[28px] sm:[&_.big-number]:text-4xl" />
                <p className="mt-1 text-[13px] text-ink-muted">at {money(report.energy.rate, report.energy.currency) ?? report.energy.rate} a kWh</p>
              </Card>
            ) : null}
            <Card>
              <Stat label="Peak power" value={report.energy.peak_power_w.toFixed(0)} unit="W" />
            </Card>
            <Card>
              <Stat label={`Average power, ${rangeLabel}`} value={report.trend.recent_avg_w.toFixed(1)} unit="W" />
            </Card>
            <Card>
              <p className="text-[13px] text-ink-muted">Trend</p>
              <p>
                <TrendBadge pct={report.trend.change_pct} />
              </p>
              <p className="mt-1 text-[13px] text-ink-muted">later half against earlier half</p>
            </Card>
          </div>

          <Card>
            <CardTitle right={rangeLabel}>Power, daily average</CardTitle>
            <div className="h-72">
              <DailyChart daily={report.energy.daily} id="rpt-energy" />
            </div>
          </Card>

          {report.network.daily.length > 0 && (
            <Card>
              <CardTitle right={rangeLabel}>Network speed, daily average</CardTitle>
              <div className="h-72">
                <DailyChart daily={report.network.daily} id="rpt-net" />
              </div>
            </Card>
          )}

          {report.activity.data.length > 0 && (
            <Card>
              <CardTitle right="up to 30d">Activity</CardTitle>
              <div className="h-64">
                <ActivitySummary data={report.activity.data} />
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TopConsumersPanel title="Top energy users" items={report.energy.top_consumers} unit="W" />
            <TopConsumersPanel title="Top network users" items={report.network.top_entities} unit="kB/s" />
          </div>
        </>
      )}
    </div>
  );
}
