"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { getCosts, getHealth } from "@/lib/api";
import { useUiConfig } from "@/lib/hooks/useUiConfig";
import { costName } from "@/lib/costs";
import { money } from "@/lib/money";
import type { CostReport, HealthResponse } from "@/lib/types";
import { Card, CardTitle, Empty, Icon, PageHeader, Stat, type IconName } from "@/components/ui";
import { ThemeControl } from "@/components/ui/ThemeControl";
import { cn } from "@/lib/utils";

const PAGES: { href: string; name: string; says: string; icon: IconName }[] = [
  { href: "/skills", name: "Routines", says: "Timers, rules, scenes and skills", icon: "routine" },
  { href: "/memory", name: "Memory", says: "What HomeBot remembers about you", icon: "memory" },
  { href: "/tools", name: "Tools", says: "What HomeBot can do", icon: "target" },
  { href: "/activity", name: "Activity", says: "What changed at home, and when", icon: "today" },
  { href: "/reports", name: "Reports", says: "Power and network by day", icon: "chart" },
];

const ROW = "flex min-h-14 items-center gap-3 rounded-tile px-2 py-2 hover:bg-track";

function LinkRow({ name, says, icon, href, outside }: { name: string; says: string; icon: IconName; href: string; outside?: boolean }) {
  const inside = (
    <>
      <Icon name={icon} className="shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{name}</span>
        <span className="block text-[13px] text-ink-muted">{says}</span>
      </span>
      <Icon name={outside ? "external" : "chevron"} size={16} className="shrink-0 text-ink-muted" />
    </>
  );
  return outside ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={ROW}>
      {inside}
    </a>
  ) : (
    <Link href={href} className={ROW}>
      {inside}
    </Link>
  );
}

function StatusCard({ health, failed }: { health: HealthResponse | null; failed: boolean }) {
  const plugins = health?.plugins ?? [];
  return (
    <Card>
      <CardTitle right={health ? `${plugins.length} connected` : undefined}>HomeBot</CardTitle>
      {!health ? (
        <Empty message={failed ? "HomeBot did not answer." : "Asking HomeBot…"} />
      ) : (
        <>
          <dl className="tile space-y-2 text-[15px]">
            {[
              ["Model", health.model],
              ["Devices and sensors", health.entities_loaded],
              ["Tools", health.tools_registered],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="min-w-0 text-right font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <ul className="mt-2 divide-y divide-border">
            {plugins.map((p) => {
              const well = p.status === "healthy" || p.status === "ok";
              return (
                <li key={p.id} className="flex min-h-11 items-center gap-3 px-2 py-2 text-[15px]">
                  <span aria-hidden="true" className={cn("h-2.5 w-2.5 shrink-0 rounded-full", well ? "bg-ok" : "bg-warn")} />
                  <span className="min-w-0 flex-1">{p.name}</span>
                  <span className="shrink-0 text-[13px] text-ink-muted">
                    {well ? `${p.entity_count} ${p.entity_count === 1 ? "device" : "devices"}` : p.status}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

function CostCard({ costs }: { costs: CostReport }) {
  const most = Math.max(...costs.features.map((f) => f.usd), 0);
  return (
    <Card>
      <CardTitle right="last 30 days">AI cost</CardTitle>
      <div className="grid grid-cols-2 gap-4">
        <Stat label="Today" value={money(costs.today, costs.currency)} />
        <Stat label="30 days" value={money(costs.total, costs.currency)} />
      </div>
      {costs.features.length > 0 && (
        <ul className="mt-4 space-y-3">
          {costs.features.map((f) => (
            <li key={f.id}>
              <div className="flex justify-between gap-3 text-[15px]">
                <span className="min-w-0">{costName(f.id)}</span>
                <span className="shrink-0 font-semibold tabular-nums">{money(f.usd, costs.currency)}</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
                <div className="h-full rounded-full bg-grad-selection" style={{ width: `${most > 0 ? Math.max(2, (f.usd / most) * 100) : 0}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {costs.estimate && <p className="mt-4 text-[13px] text-ink-muted">Estimated from the published prices. The local model costs nothing.</p>}
    </Card>
  );
}

export default function SettingsPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [costs, setCosts] = useState<CostReport | null>(null);
  const { cinema_url, traces_url } = useUiConfig();

  const load = useCallback(() => {
    getHealth().then(
      (h) => {
        setHealth(h);
        setFailed(false);
      },
      () => setFailed(true),
    );
    getCosts().then(setCosts, () => undefined); // a home without AI costs simply has no card
  }, []);
  useEffect(load, [load]);

  return (
    <div>
      <PageHeader
        title="Settings"
        sub="Look, status and the other pages"
        right={
          <button type="button" onClick={load} className="btn">
            <Icon name="refresh" size={18} />
            Refresh
          </button>
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardTitle>Look</CardTitle>
            <ThemeControl />
            <p className="mt-3 text-[13px] text-ink-muted">Auto follows this device.</p>
          </Card>
          <Card>
            <CardTitle>More pages</CardTitle>
            <div className="divide-y divide-border">
              {PAGES.map((p) => (
                <LinkRow key={p.href} {...p} />
              ))}
              {cinema_url && <LinkRow name="Cinema" says="Films and shows" icon="film" href={cinema_url} outside />}
              {traces_url && <LinkRow name="Traces" says="How HomeBot reached its answers" icon="search" href={traces_url} outside />}
            </div>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <StatusCard health={health} failed={failed} />
          {costs && <CostCard costs={costs} />}
        </div>
      </div>
    </div>
  );
}
