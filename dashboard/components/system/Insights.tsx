"use client";

import Link from "next/link";
import { useState } from "react";
import { useScrub } from "@/components/Charts";
import { Quiet } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { dollars, type CostsReport } from "@/lib/costs";
import { useAsk } from "@/lib/hooks/useAsk";
import { useStore } from "@/lib/store";
import { dayOf, perDay, speedText } from "@/lib/system";
import { cn } from "@/lib/utils";

type Time = "week" | "month";
interface Row { day: string; [k: string]: unknown }
const TIMES = [{ value: "week", label: "Week" }, { value: "month", label: "Month" }] as const;
const KINDS: Record<string, string> = { light: "Lamps", media_player: "Music", fan: "Air purifier", switch: "Plugs", binary_sensor: "Door and motion", climate: "Heating" };

export function InsightsTab() {
  const home = useStore();
  const [time, setTime] = useState<Time>("week");
  const days = time === "week" ? 7 : 30;
  const ask = (m: string) => `/api/analytics?metric=${m}&hours=${days * 24}`;
  const activity = useAsk<{ data: Row[] }>(ask("activity"), 300);
  const presence = useAsk<{ data: Row[] }>(ask("presence"), 300);
  const network = useAsk<{ data: Row[] }>(home.has("wifi") ? ask("network") : null, 300);
  const costs = useAsk<CostsReport>("/api/costs?range=month", 600);
  const door = home.known!.sensors.door;
  const motion = home.known!.sensors.motion;
  // What people did, not what sensors and cameras measured.
  const done = (activity.data?.data ?? []).filter((r) => KINDS[r.domain as string]);
  const byKind = Object.entries(done.reduce<Record<string, number>>((all, r) => ({ ...all, [r.domain as string]: (all[r.domain as string] ?? 0) + Number(r.events) }), {})).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const most = byKind[0]?.[1] ?? 1;
  const turns = (id: string | undefined) => (presence.data?.data ?? []).filter((r) => r.entity_id === id);
  const count = (n: number) => n.toLocaleString();
  const daily = (n: number) => `${n < 10 ? Number(n.toFixed(1)) : Math.round(n)}`;
  return (
    <>
      <div className="flex items-center justify-between gap-3"><h2 className="text-[20px] font-bold">{time === "week" ? "The last 7 days" : "The last 30 days"}</h2><Segmented className="w-[170px]" label="Time" value={time} onChange={setTime} options={TIMES} /></div>
      <div className="grid gap-3.5 min-[1000px]:grid-cols-2">
        <DayCard title="Things that happened" ask={activity} days={perDay(done, days, (r) => Number(r.events))} words={(n) => `${count(n)} changes`} sum={(all) => `${daily(all.total / all.known)} changes a day`} colours="linear-gradient(#7a5cff, #2c8cf0)" />
        <section className="card flex min-h-[260px] flex-col">
          <h2 className="card-title">What changed most</h2>
          {activity.data ? (
            <ul className="mt-3 flex flex-1 flex-col justify-around gap-2">
              {byKind.slice(0, 5).map(([k, n]) => (
                <li key={k}><p className="mb-1.5 flex justify-between text-[15px] font-semibold"><span>{KINDS[k]}</span><span className="tabular-nums">{count(n)}</span></p><span aria-hidden="true" className="block h-2 rounded-full bg-track"><span className="block h-full min-w-2 rounded-full bg-grad-selection" style={{ width: `${(n / most) * 100}%` }} /></span></li>
              ))}
              {!byKind.length && <Quiet>Nothing changed in this time.</Quiet>}
            </ul>
          ) : <Quiet failed={Boolean(activity.failed)} retry={activity.reload} />}
        </section>
        {/* A door that opens and closes changes twice. */}
        {door && <DayCard title="Door" ask={presence} days={perDay(turns(door), days, (r) => Number(r.transitions) / 2)} words={(n) => `Opened ${count(Math.ceil(n))} times`} sum={(all) => `Opened ${daily(all.total / all.known)} times a day`} colours="linear-gradient(#ffb04a, #e2553f)" />}
        {motion && turns(motion).some((r) => Number(r.transitions) > 0) && <DayCard title="Motion" ask={presence} days={perDay(turns(motion), days, (r) => Number(r.transitions) / 2)} words={(n) => `Seen ${count(Math.ceil(n))} times`} sum={(all) => `Seen ${daily(all.total / all.known)} times a day`} colours="linear-gradient(#4fd6be, #1f9e96)" />}
        {home.has("wifi") && <DayCard title="Downloads, average speed" ask={network} days={perDay((network.data?.data ?? []).filter((r) => String(r.entity_id).includes("download")), days, (r) => Number(r.avg))} words={speedText} sum={(all) => `${speedText(all.total / all.known)} on average`} colours="linear-gradient(#5bb4ff, #2b66d0)" />}
        <Link href="/system/costs" className="card press flex min-h-[120px] flex-col">
          <span className="card-title flex items-center gap-[7px]">AI costs<Icon name="chevron" size={15} className="opacity-70" /></span>
          <span className="mt-3 text-[34px] font-bold tabular-nums tracking-[-0.8px]">{costs.data ? dollars(costs.data.total) : "–"}</span>
          <span className="text-[14px] text-ink-muted">{costs.data ? `in 30 days, ${dollars(costs.data.today)} today` : costs.failed ? "No answer" : "Adding it up"}</span>
        </Link>
      </div>
    </>
  );
}

/** One column a day. Today's is brighter, and still growing. */
function DayCard({ title, ask, days, words, sum, colours }: { title: string; ask: { data: unknown; failed: unknown; reload: () => void }; days: { day: string; value: number | null }[]; words: (n: number) => string; sum: (all: { total: number; known: number }) => string; colours: string }) {
  const { share, on } = useScrub();
  const known = days.filter((d) => d.value !== null);
  const top = Math.max(0.001, ...known.map((d) => d.value!));
  const i = share === null ? null : Math.floor(share * days.length);
  const d = i === null ? null : days[i];
  const few = days.length <= 7;
  const text = (iso: string, o: Intl.DateTimeFormatOptions) => dayOf(iso).toLocaleDateString(undefined, o);
  const total = known.reduce((s, x) => s + x.value!, 0);
  return (
    <section className="card flex min-h-[260px] min-w-0 flex-col">
      <h2 className="card-title">{title}</h2>
      {!ask.data ? <Quiet failed={Boolean(ask.failed)} retry={ask.reload} /> : !known.length ? <Quiet>Nothing was recorded in this time.</Quiet> : (
        <>
          <p className="truncate text-[15px] text-ink-muted">{d ? `${text(d.day, { weekday: "long", day: "numeric", month: "long" })}: ${d.value === null ? "not recorded" : words(d.value)}` : sum({ total, known: known.length })}</p>
          <div role="img" aria-label={`${title}: ${sum({ total, known: known.length })}`} className="mt-3 flex min-h-[130px] flex-1 touch-pan-y items-stretch" {...on}>
            {days.map((x, k) => (
              <div key={x.day} className={cn("flex min-w-0 flex-1 items-end justify-center", few ? "px-[1.4%]" : "px-[.5%]", i !== null && i !== k && "opacity-40")}>
                {x.value !== null && <div className={cn("min-h-[3px] w-full max-w-[56px]", few ? "rounded-[10px]" : "rounded", k < days.length - 1 && "opacity-80")} style={{ height: `${(x.value / top) * 100}%`, background: colours }} />}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[13px] text-ink-muted">{few ? days.map((x) => <span key={x.day} className="flex-1 text-center">{text(x.day, { weekday: "short" })}</span>) : <><span>{text(days[0].day, { day: "numeric", month: "long" })}</span><span>Today</span></>}</div>
        </>
      )}
    </section>
  );
}
