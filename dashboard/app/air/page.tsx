"use client";

import { useId, useState } from "react";
import { LineChart, useScrub } from "@/components/Charts";
import { AirDial, AirFact, AirModes, dustWord } from "@/components/HomeCards";
import { BigSwitch, PageTitle, Quiet } from "@/components/kit";
import { Segmented } from "@/components/ui";
import { hourText } from "@/lib/clock";
import { peakText, RANGES, type AirMetric, type AirReport, type Range } from "@/lib/history";
import { useAsk } from "@/lib/hooks/useAsk";
import { isAvailable } from "@/lib/lamps";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const date = (at: number, o: Intl.DateTimeFormatOptions) => new Date(at * 1000).toLocaleString(undefined, o);

export default function AirPage() {
  return (
    <div className="flex min-h-full flex-col gap-3.5">
      <PageTitle>Air</PageTitle>
      <PurifierCard />
      <AirHistory />
    </div>
  );
}

/** A band across the page: the reading, what it means, and the controls, side by side. */
function PurifierCard() {
  const home = useStore();
  const dust = home.air("pm25");
  const there = isAvailable(home.purifier);
  return (
    <section className="card-air flex shrink-0 flex-wrap items-center justify-around gap-x-6 gap-y-4 !p-5 min-[1000px]:justify-between">
      <AirDial size={136} />
      <AirFact name="Fine dust" value={dust === null ? "No reading" : `${Math.round(dust)}, ${dustWord(dust)[0]}`} size={26} />
      <AirFact name="Filter" value={home.filterText} warn={home.filterSpent} size={26} />
      <div className="flex w-full flex-col gap-5 min-[700px]:w-[320px]">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="card-title">Air purifier</h2>
            <p className="text-[15px] text-ink-muted">{!there ? "No answer" : home.airOn ? "On" : "Off"}</p>
          </div>
          <BigSwitch on={home.airOn} onChange={() => home.switchAir(!home.airOn)} label="Air purifier" disabled={!there} tint="var(--hb-air-on)" off="rgba(255,255,255,.25)" />
        </div>
        <AirModes />
      </div>
    </section>
  );
}

function AirHistory() {
  const [metric, setMetric] = useState<AirMetric>("dust");
  const [range, setRange] = useState<Range>("week");
  const { data, failed, reload } = useAsk<AirReport>(`/api/history/air?metric=${metric}&range=${range}`, 60);
  return (
    <section className="card flex min-h-[420px] flex-1 flex-col gap-3.5 !p-[22px]">
      <div className="flex flex-wrap gap-3.5">
        <Segmented className="min-w-0 flex-[1_1_300px]" label="What to show" value={metric} onChange={setMetric} options={[{ value: "dust", label: "Fine dust" }, { value: "temperature", label: "Temperature" }, { value: "humidity", label: "Humidity" }]} />
        <Segmented className="w-full min-[700px]:w-[214px]" label="Time" value={range} onChange={setRange} options={RANGES} />
      </div>
      {data ? <AirChart key={metric + range} r={data} /> : <div className="flex-1"><Quiet failed={Boolean(failed)} retry={reload} /></div>}
    </section>
  );
}

function AirChart({ r }: { r: AirReport }) {
  const id = useId();
  const { share, on } = useScrub();
  const unit = { dust: "", temperature: "°", humidity: "%" }[r.metric];
  const show = (v: number) => v.toFixed(r.metric === "temperature" ? 1 : 0) + unit;
  const start = r.points[0]?.at ?? 0;
  const length = Math.max(1, r.end - start);
  const x = (at: number) => ((at - start) / length) * 100;
  const top = r.highest?.value ?? 1;
  const least = r.lowest?.value ?? 0;
  const room = Math.max(r.metric === "temperature" ? 0.6 : 4, (top - least) * 0.15);
  const [low, high] = r.metric === "dust" ? [0, Math.max(36, top * 1.15)] : [least - room, top + room];
  const y = (v: number) => 100 * (1 - (v - low) / (high - low));
  const last = r.points[r.points.length - 1]?.at ?? start;

  const at = share === null ? null : start + share * length;
  const near = at === null ? null : r.points.findLast((p) => p.at <= at);
  const picked = near && at! - near.at < 6 * 3600 + 1 && at! < Date.now() / 1000 + 60 ? near : null;

  const step = { day: 4 * 3600, week: 86400, month: 5 * 86400 }[r.range];
  const end = r.end - { day: 3600, week: 0, month: 2 * 86400 }[r.range];
  const ticks: [number, string][] = [];
  for (let t = start; start && t < end; t += step)
    ticks.push([t, r.range === "day" ? hourText(new Date(t * 1000)) : date(t, r.range === "week" ? { weekday: "short" } : { day: "numeric", month: "short" })]);

  const high1 = r.highest && date(r.highest.at, r.range === "day" ? { hour: "numeric" } : r.range === "week" ? { weekday: "long" } : { day: "numeric", month: "short" });
  const side = !r.highest || !r.lowest ? null : r.metric === "dust" ? `Highest ${show(r.highest.value)}, ${r.range === "day" ? "at" : "on"} ${high1}` : `${show(r.lowest.value)} to ${show(r.highest.value)}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 min-[1000px]:flex-row">
      <div className="flex min-h-[260px] min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-2.5 tabular-nums">
          <span className="text-[40px] font-bold leading-[46px] tracking-[-1px]">{picked ? (picked.value === null ? "–" : show(picked.value)) : r.average === null ? "–" : show(r.average)}</span>
          <span className="text-[16px] text-ink-muted">
            {picked
              ? date(picked.at, r.range === "day" ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", day: "numeric", month: "short", hour: "numeric" })
              : r.metric === "dust" ? `average, ${r.average === null ? "no readings" : dustWord(r.average)[0]}` : "average"}
          </span>
          {side && <span className="ml-auto text-[15px] text-ink-muted">{side}</span>}
        </div>
        <div role="img" aria-label={`Average ${r.average === null ? "unknown" : show(r.average)}. ${side ?? ""}`} className="relative min-h-[180px] flex-1 touch-pan-y" {...on}>
          {ticks.slice(1).map(([t]) => <span key={t} className="absolute inset-y-0 w-px opacity-[.16]" style={{ left: `${x(t)}%`, background: "var(--hb-muted)" }} />)}
          {r.metric === "dust" && ([[30, "Fair above 30"], [60, "High above 60"]] as const).filter(([v]) => v < high).map(([v, name]) => (
            <span key={v} className="absolute inset-x-0 h-[1.5px] bg-warn/50" style={{ top: `${y(v)}%` }}>
              <span className="absolute -top-5 right-0 text-[13px] font-semibold text-warn">{name}</span>
            </span>
          ))}
          <div className="absolute inset-y-0 left-0" style={{ width: `${x(last)}%` }}>
            <LineChart id={id} values={r.points.map((p) => p.value)} low={low} high={high} colours={["#3f8cff", "#22b8b0"]} area={r.metric === "dust" ? "#2c9be0" : undefined} />
          </div>
          {picked?.value != null && <span className="absolute h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-tint shadow" style={{ left: `${x(picked.at)}%`, top: `${y(picked.value)}%` }} />}
        </div>
        <div className="relative h-[18px] text-[14px] text-ink-muted">
          {ticks.map(([t, name], i) => (
            <span key={t} className={cn("absolute whitespace-nowrap", r.range === "week" && "text-center", r.range !== "week" && i % 2 === 1 && "max-[699px]:hidden")} style={{ left: `${x(t)}%`, width: r.range === "week" ? `${100 / ticks.length}%` : undefined }}>
              {name}
            </span>
          ))}
        </div>
      </div>
      {r.typical.length > 0 && r.typical.every((v) => v !== null) && <UsualDay r={r} show={show} />}
    </div>
  );
}

function UsualDay({ r, show }: { r: AirReport; show: (v: number) => string }) {
  const v = r.typical as number[];
  const top = Math.max(...v);
  const least = Math.min(...v);
  const base = r.metric === "dust" ? 0 : least - (top - least) * 0.4 - 0.01;
  const peak = peakText(r);
  return (
    <div className="flex shrink-0 flex-col gap-4 border-border max-[999px]:border-t max-[999px]:pt-4 min-[1000px]:w-[256px] min-[1000px]:border-l min-[1000px]:pl-6">
      <div>
        <h3 className="card-title">{peak ?? "A usual day"}</h3>
        <p className="mt-1 text-[14px] text-ink-muted">{peak ? "A usual day, from the last two weeks" : `${show(least)} to ${show(top)}, from the last two weeks`}</p>
      </div>
      <div aria-hidden="true" className="flex min-h-[82px] flex-1 flex-col gap-1.5">
        <div className="flex flex-1 items-end gap-[3px] max-[999px]:h-[110px] max-[999px]:flex-none">
          {v.map((n, i) => (
            <div key={i} className={cn("min-h-[3px] flex-1 rounded-[3px]", r.peak_hour !== null && Math.abs(r.peak_hour - i) <= 1 ? "bg-grad-now" : "bg-grad-bars")} style={{ height: `${((n - base) / Math.max(top - base, 0.001)) * 100}%` }} />
          ))}
        </div>
        <div className="flex justify-between text-[13px] text-ink-muted"><span>12 am</span><span>Noon</span><span>11 pm</span></div>
      </div>
    </div>
  );
}
