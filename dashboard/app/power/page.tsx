"use client";

import { useState } from "react";
import { ChartHead, Meter, useScrub } from "@/components/Charts";
import { PageTitle, Quiet } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { hourText } from "@/lib/clock";
import { compareEnergy, periodWords, RANGES, type EnergyReport, type Range } from "@/lib/history";
import { listed } from "@/lib/home";
import { useAsk } from "@/lib/hooks/useAsk";
import { money } from "@/lib/money";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export default function PowerPage() {
  const home = useStore();
  const [range, setRange] = useState<Range>("week");
  const { data: r, failed, reload } = useAsk<EnergyReport>(`/api/history/energy?range=${range}`, 60);
  const plugs = home.known!.plugs;
  const cost = r && money(r.cost, r.currency, 0);
  return (
    <div className="flex min-h-full flex-col gap-3.5">
      <PageTitle>Power</PageTitle>
      <div className="grid shrink-0 grid-cols-2 gap-3.5 min-[1000px]:auto-cols-fr min-[1000px]:grid-flow-col min-[1000px]:grid-cols-none">
        <PowerTile name="Right now" value={home.totalWatts === null ? "–" : String(Math.round(home.totalWatts))} unit="W" note={listed(plugs.map((p) => p.name))} />
        {cost && <PowerTile name="Cost" value={cost} unit="" note={`at ${money(r.rate, r.currency)} a unit`} />}
        {plugs.map((p) => {
          const used = r?.plugs[p.entity_id] ?? 0;
          const watts = home.watts(p.entity_id);
          return <PowerTile key={p.entity_id} name={p.name} value={r ? used.toFixed(1) : "–"} unit="units" note={watts === null ? "No answer now" : `${Math.round(watts)} W now`} share={used / Math.max(r?.units ?? 0, 0.001)} locked={p.protected} />;
        })}
      </div>
      <section className="card flex min-h-[400px] flex-1 flex-col gap-3.5 !p-[22px]">
        {r ? <EnergyChart r={r} onRange={setRange} /> : <Quiet failed={Boolean(failed)} retry={reload} />}
      </section>
    </div>
  );
}

function PowerTile({ name, value, unit, note, share, locked }: { name: string; value: string; unit: string; note: string; share?: number; locked?: boolean }) {
  return (
    <section className="card min-w-0">
      <h2 className="flex items-center justify-between text-[16px] font-semibold">
        <span className="truncate">{name}</span>
        {locked && <span title="Locked on" className="text-ink-muted"><Icon name="lock" size={15} /></span>}
      </h2>
      <p className="mt-1.5 truncate text-[34px] font-bold leading-[40px] tracking-[-0.8px] tabular-nums">
        {value} <span className="text-[15px] font-normal tracking-normal text-ink-muted">{unit}</span>
      </p>
      <p className="mt-1.5 flex h-[18px] items-center gap-2.5 text-[14px] text-ink-muted">
        <span className="truncate">{note}</span>
        {share !== undefined && <Meter share={share} className="min-w-6 flex-1" />}
      </p>
    </section>
  );
}

function EnergyChart({ r, onRange }: { r: EnergyReport; onRange: (r: Range) => void }) {
  const { share, on, clear } = useScrub();
  const n = r.buckets.length;
  const day = r.range === "day";
  const few = n <= 7;
  const i = share === null || n === 0 ? null : Math.min(n - 1, Math.floor(share * n));
  const b = i === null ? null : r.buckets[i];
  const top = Math.max(0.001, ...r.buckets.flatMap((x) => [x.units ?? 0, x.previous ?? 0]));
  const c = compareEnergy(r);
  const text = (at: number, o: Intl.DateTimeFormatOptions) => new Date(at * 1000).toLocaleDateString(undefined, o);
  const reading = b && (day ? b.watts : b.units);
  return (
    <>
      <ChartHead
        value={b ? (reading == null ? "–" : reading.toFixed(day ? 0 : 2)) : r.units.toFixed(1)}
        unit={b ? (day ? "watts" : "units") : `units ${periodWords(r.range)}`}
        below={b ? (day ? hourText(new Date(b.start * 1000)) : text(b.start, { weekday: "long", day: "numeric", month: "long" })) : (c?.text ?? "Not enough history to compare yet")}
        tone={b || !c ? undefined : c.less ? "text-ok" : "text-warn"}
        right={<Segmented className="w-full min-[700px]:w-[220px]" label="Time" value={r.range} onChange={(v) => { clear(); onRange(v); }} options={RANGES} />}
      />
      <div role="img" aria-label={`Electricity ${periodWords(r.range)}: ${r.units.toFixed(1)} units`} className="flex min-h-[200px] flex-1 touch-pan-y items-stretch pt-6" {...on}>
        {r.buckets.map((x, k) => (
          <div key={x.start} className={cn("flex min-w-0 flex-1 items-end justify-center gap-[5px]", few ? "px-[1%]" : "px-[.4%]", i !== null && i !== k && "opacity-40")}>
            {few && <div className="w-4 rounded-[7px] opacity-20 max-[699px]:w-2" style={{ height: `${((x.previous ?? 0) / top) * 100}%`, background: "var(--hb-muted)" }} />}
            {x.units !== null && (
              <div className={cn("relative min-h-[3px] w-full max-w-[64px]", few ? "rounded-[10px]" : "rounded", k === n - 1 ? "bg-grad-now" : "bg-grad-bars")} style={{ height: `${(x.units / top) * 100}%` }}>
                {few && <b className="absolute inset-x-0 -top-6 text-center text-[14px] tabular-nums">{x.units.toFixed(1)}</b>}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[14px] text-ink-muted">
        {r.range === "week" ? (
          r.buckets.map((x) => <span key={x.start} className="flex-1 text-center">{text(x.start, { weekday: "short" })}</span>)
        ) : (
          <><span>{day ? "24 hours ago" : text(r.buckets[0]?.start ?? 0, { day: "numeric", month: "long" })}</span><span>{day ? "Now" : "Today"}</span></>
        )}
      </div>
      {r.range === "week" && r.buckets.some((x) => x.previous !== null) && (
        <p className="flex items-center gap-2 text-[14px] text-ink-muted"><span className="h-2 w-4 rounded-full opacity-35" style={{ background: "var(--hb-muted)" }} />Same day, week before</p>
      )}
    </>
  );
}
