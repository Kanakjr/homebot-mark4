"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ChartHead, Meter, useScrub } from "@/components/Charts";
import { Quiet } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { COST_KINDS, COST_PARTS, costColour, costName, dollars, type CostsReport } from "@/lib/costs";
import { useAsk } from "@/lib/hooks/useAsk";
import { dayOf } from "@/lib/system";
import { cn } from "@/lib/utils";

type Time = "week" | "month";

export function CostsTab() {
  const [range, setRange] = useState<Time>("month");
  const { data: r, failed, reload } = useAsk<CostsReport>(`/api/costs?range=${range}`, 300);
  const all = Math.max(0.0001, Object.values(r?.kinds ?? {}).reduce((a, b) => a + b, 0));
  const most = Math.max(1, ...(r?.local ?? []).map((m) => m.tokens));
  return (
    <>
      <h2 className="flex items-center gap-1 text-[22px] font-bold"><Link href="/system/insights" aria-label="Back to Insights" className="press -ml-2 flex h-11 w-11 items-center justify-center"><Icon name="back" size={21} /></Link>AI costs</h2>
      <section className="card flex min-h-[340px] shrink-0 flex-col gap-3.5 !p-[22px]">{r ? <CostChart r={r} range={range} onRange={setRange} /> : <Quiet failed={Boolean(failed)} retry={reload} />}</section>
      {r && (
        <>
          <div className="grid gap-3.5 min-[1000px]:grid-cols-3">
            <Card title="What it was for">
              {r.features.slice(0, 4).map((f) => (
                <Row key={f.id} name={costName(f.id)} value={dollars(f.usd)} share={f.usd / Math.max(r.total, 0.0001)} colour={costColour(f.id)} detail={f.id.endsWith("_talk") && f.seconds >= 60 ? `${f.calls} talks, ${dollars((f.usd / f.seconds) * 60)} a minute` : f.calls === 1 ? "1 time" : `${f.calls} times`} />
              ))}
              {!r.features.length && <p className="text-ink-muted">Nothing yet.</p>}
            </Card>
            <Card title="What you pay for">
              {[...COST_KINDS].sort((a, b) => (r.kinds[b.id] ?? 0) - (r.kinds[a.id] ?? 0)).map((k) => <Row key={k.id} name={k.name} value={`${Math.round(((r.kinds[k.id] ?? 0) / all) * 100)}%`} detail={k.detail} share={(r.kinds[k.id] ?? 0) / all} colour="#5b6cf0" />)}
            </Card>
            <Card title="Free, on your own computer">
              {r.local.slice(0, 4).map((m) => <Row key={m.id} name={m.id.split("/").pop()!} value="$0" detail={`${m.calls} answers, ${new Intl.NumberFormat(undefined, { notation: "compact" }).format(m.tokens)} tokens`} share={m.tokens / most} colour="#1fa672" />)}
              {!r.local.length && <p className="text-ink-muted">No local answers in this time.</p>}
            </Card>
          </div>
          <p className="px-1.5 text-[14px] text-ink-muted">
            Estimates from Google’s list prices, before any free allowance.{r.since ? ` Counting since ${new Date(r.since * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.` : ""}{r.unpriced > 0 ? ` ${r.unpriced} calls have no known price and are left out.` : ""}
          </p>
        </>
      )}
    </>
  );
}
const Card = ({ title, children }: { title: string; children: ReactNode }) => <section className="card flex min-h-[268px] flex-col gap-4 !p-[22px]"><h3 className="text-[19px] font-bold">{title}</h3>{children}</section>;
const Row = ({ name, value, detail, share, colour }: { name: string; value: string; detail: string; share: number; colour: string }) => (
  <div>
    <p className="mb-1.5 flex justify-between gap-2 text-[16px]"><span className="truncate font-semibold">{name}</span><b className="tabular-nums">{value}</b></p>
    <Meter share={share} fill={colour} />
    <p className="mt-1.5 truncate text-[14px] text-ink-muted">{detail}</p>
  </div>
);

function CostChart({ r, range, onRange }: { r: CostsReport; range: Time; onRange: (t: Time) => void }) {
  const { share, on, clear } = useScrub();
  const n = r.days.length;
  const few = n <= 7;
  const i = share === null || !n ? null : Math.floor(share * n);
  const top = Math.max(0.01, ...r.days.map((d) => d.usd));
  const text = (day: string, o: Intl.DateTimeFormatOptions) => dayOf(day).toLocaleDateString(undefined, o);
  const before = r.previous ?? 0;
  const change = before > 0.01 ? Math.round(((r.total - before) / before) * 100) : null;
  const below = i !== null
    ? COST_PARTS.filter((id) => (r.days[i].features[id] ?? 0) > 0).slice(0, 2).map((id) => `${costName(id)} ${dollars(r.days[i].features[id])}`).join(", ") || "Nothing that day"
    : `${dollars(r.today)} today${change === null ? "" : Math.abs(change) < 3 ? ", about the same as before" : `, ${Math.abs(change)}% ${change < 0 ? "less" : "more"} than before`}`;
  return (
    <>
      <ChartHead value={dollars(i === null ? r.total : r.days[i].usd)} unit={i === null ? (range === "week" ? "in the last 7 days" : "in the last 30 days") : text(r.days[i].day, { weekday: "long", day: "numeric", month: "long" })} below={below} right={<Segmented className="w-full min-[700px]:w-[170px]" label="Time" value={range} onChange={(v) => { clear(); onRange(v); }} options={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }]} />} />
      <div role="img" aria-label={`AI costs by day, ${dollars(r.total)} in all`} className="flex min-h-[170px] flex-1 touch-pan-y items-stretch pt-6" {...on}>
        {r.days.map((d, k) => (
          <div key={d.day} className={cn("flex min-w-0 flex-1 items-end justify-center", few ? "px-[1%]" : "px-[.4%]", i !== null && i !== k && "opacity-40")}>
            {d.usd > 0 && (
              <div className="relative w-full max-w-[64px]" style={{ height: `${(d.usd / top) * 100}%` }}>
                {few && <b className="absolute inset-x-0 -top-6 text-center text-[14px] tabular-nums">{dollars(d.usd)}</b>}
                <div className={cn("flex h-full flex-col-reverse gap-0.5 overflow-hidden", few ? "rounded-[10px]" : "rounded-[5px]")}>
                  {COST_PARTS.filter((id) => (d.features[id] ?? 0) > 0).map((id) => <span key={id} className="min-h-[1.5px]" style={{ flexGrow: d.features[id], flexBasis: 0, background: costColour(id) }} />)}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[14px] text-ink-muted">{few ? r.days.map((d) => <span key={d.day} className="flex-1 text-center">{text(d.day, { weekday: "short" })}</span>) : <><span>{n > 0 && text(r.days[0].day, { day: "numeric", month: "long" })}</span><span>Today</span></>}</div>
    </>
  );
}
