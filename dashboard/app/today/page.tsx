"use client";

import { useEffect, useId, useState } from "react";
import { LineChart } from "@/components/Charts";
import { dustWord } from "@/components/HomeCards";
import { PageTitle, Quiet, RoundButton, useWide } from "@/components/kit";
import { Icon, type IconName } from "@/components/ui";
import { dayEvents, hasDay, hasTotals, spell, type DayReport } from "@/lib/history";
import { useAsk } from "@/lib/hooks/useAsk";
import { pollWhileShown } from "@/lib/poll";
import { store, useStore, type Need } from "@/lib/store";
import { cn } from "@/lib/utils";

const AMBER = "linear-gradient(90deg, #ffc46b, #ff8f4d)";
const VIOLET = "linear-gradient(90deg, #3f7bff, #7a5cff)";
const PINK = "linear-gradient(90deg, #e0428f, #7a5cff)";
const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export default function TodayPage() {
  const home = useStore();
  const wide = useWide();
  const [ago, setAgo] = useState(0);
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => {
    store.load();
    // The page turns over at midnight.
    return pollWhileShown(() => {
      const now = new Date().toDateString();
      setToday((old) => { if (old !== now) setAgo(0); return now; });
    }, 30_000);
  }, []);
  const day = new Date(today);
  day.setDate(day.getDate() - ago);
  const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  const { data: r, failed, reload } = useAsk<DayReport>(`/api/history/day${ago ? `?date=${iso}` : ""}`, 60);
  const has = home.known!;

  return (
    <div className="flex min-h-full flex-col gap-3.5">
      <PageTitle
        right={
          <div className="flex items-center rounded-full bg-grad-card shadow-soft">
            <RoundButton icon="back" label="Day before" size={46} disabled={ago >= 60} onClick={() => setAgo(ago + 1)} />
            <span className="whitespace-nowrap text-[16px] font-semibold">{day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long" })}</span>
            <RoundButton icon="chevron" label="Day after" size={46} disabled={ago === 0} onClick={() => setAgo(ago - 1)} />
          </div>
        }
      >
        {ago === 0 ? "Today" : ago === 1 ? "Yesterday" : day.toLocaleDateString(undefined, { weekday: "long" })}
      </PageTitle>
      {!r ? (
        <div className="flex-1">
          <Quiet failed={Boolean(failed)} retry={reload}>{failed ? "The history didn’t load." : undefined}</Quiet>
        </div>
      ) : (
        <>
          {hasDay(has) && <DayLanes day={r} tall={wide} />}
          <div className="grid shrink-0 gap-3.5 min-[700px]:grid-cols-2 min-[1100px]:auto-cols-fr min-[1100px]:grid-flow-col min-[1100px]:grid-cols-none [&>*]:min-h-[232px]">
            <NeedsCard />
            {hasTotals(has) && <UsualCard day={r} today={ago === 0} />}
            <LatestCard day={r} />
          </div>
        </>
      )}
    </div>
  );
}

function DayLanes({ day, tall }: { day: DayReport; tall: boolean }) {
  const { known } = useStore();
  const t = day.totals;
  const hours = (h: number | null, none: string) => (h === null ? null : h < 0.02 ? none : spell(h * 3600));
  const dust = t.dust === null ? null : `${dustWord(t.dust)[0][0].toUpperCase()}${dustWord(t.dust)[0].slice(1)}, ${Math.round(t.dust)}`;
  const top = Math.max(10, Math.max(0, ...day.dust.filter((v) => v !== null)) * 1.15);
  const share = (at: number) => ((at - day.start) / (day.end - day.start)) * 100;
  const id = useId();
  const lane = { tall, until: share(day.until), share };
  return (
    <section className="card flex flex-1 flex-col !p-[22px]">
      {known!.lamps.length > 0 && <Lane {...lane} name="Lamps" icon="light" value={hours(t.lamp_hours, "Off")} spans={day.lamps} fill={AMBER} />}
      {known!.sensors.door && <Lane {...lane} name="Door" icon="door" value={t.door === null ? null : t.door === 0 ? "Not opened" : t.door === 1 ? "Once" : `${t.door} times`} spans={day.door} fill={VIOLET} />}
      {known!.parts.includes("music") && <Lane {...lane} name="Music" icon="music" value={hours(t.music_hours, "None")} spans={day.music} fill={PINK} />}
      {known!.purifier && (
        <Row name="Fine dust" icon="air" value={dust} className={tall ? "max-h-[190px] min-h-[96px] flex-[2_1_0]" : "h-[100px]"}>
          <div className="absolute inset-y-2 left-0" style={{ width: `${lane.until}%` }}>
            <LineChart id={id} values={day.dust} low={0} high={top} colours={["#1f9e96", "#4fd6be"]} area="#2fb8a8" width={3} />
          </div>
        </Row>
      )}
      <div className="ml-[104px] mr-[92px] flex justify-between pt-2.5 text-[13px] text-ink-muted min-[700px]:ml-[132px] min-[700px]:mr-[108px]">
        {["12 am", "6 am", "Noon", "6 pm", "12 am"].map((h, i) => (
          <span key={i} className={cn(i % 2 === 1 && "max-[699px]:hidden")}>{h}</span>
        ))}
      </div>
    </section>
  );
}

function Row({ name, icon, value, className, children }: { name: string; icon: IconName; value: string | null; className: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex shrink-0 items-stretch", className)}>
      <div className="flex w-[104px] shrink-0 items-center gap-2.5 text-[16px] font-semibold min-[700px]:w-[132px]">
        <span className="flex w-6 justify-center text-ink-muted"><Icon name={icon} size={20} /></span>
        {name}
      </div>
      <div className="relative min-w-0 flex-1" aria-hidden="true">
        {[25, 50, 75].map((x) => <span key={x} className="absolute inset-y-0 w-px bg-ink-muted opacity-20" style={{ left: `${x}%`, background: "var(--hb-muted)" }} />)}
        {children}
      </div>
      <b className="flex w-[92px] shrink-0 items-center justify-end truncate whitespace-nowrap text-right text-[15px] tabular-nums min-[700px]:w-[108px] min-[700px]:text-[16px]">{value ?? "No reading"}</b>
    </div>
  );
}

function Lane({ name, icon, value, spans, fill, tall, until, share }: { name: string; icon: IconName; value: string | null; spans: [number, number][]; fill: string; tall: boolean; until: number; share: (at: number) => number }) {
  return (
    <Row name={name} icon={icon} value={value} className={tall ? "max-h-[90px] min-h-[48px] flex-1" : "h-[60px]"}>
      <div className="absolute inset-x-0 top-1/2 h-[30px] -translate-y-1/2 rounded-[9px] bg-track opacity-50" />
      {/* The part of the day that has happened; the rest is only hinted at. */}
      <div className="absolute left-0 top-1/2 h-[30px] -translate-y-1/2 rounded-[9px] bg-track" style={{ width: `${until}%` }} />
      {spans.map(([a, b]) => (
        <div key={a} title={`${clock(a)} to ${clock(b)}`} className="absolute top-1/2 h-[30px] min-w-[7px] -translate-y-1/2 rounded-[6px]" style={{ left: `min(${share(a)}%, calc(100% - 7px))`, width: `${share(b) - share(a)}%`, background: fill }} />
      ))}
    </Row>
  );
}

const SIGNS: Record<string, IconName> = { door: "door", printer: "printer", filter: "air", thermometer: "thermometer", backup: "server" };

function NeedsCard() {
  const { needs: n } = useStore();
  const few = n.length < 3;
  return (
    <section className="card flex flex-col gap-3" style={n.length ? { backgroundImage: "var(--hb-needs-card)" } : undefined}>
      <h2 className="card-title">{n.length ? "Needs you" : "Nothing needs you"}</h2>
      {n.length === 0 && <p className="text-[15px] text-ink-muted">Everything HomeBot watches is fine.</p>}
      {n.slice(0, n.length > 3 ? 2 : 3).map((i: Need) => (
        <div key={i.id} className="flex items-start gap-3" title={i.detail}>
          <span className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[13px] text-white" style={{ background: AMBER }}>
            <Icon name={SIGNS[i.id] ?? "warning"} size={21} />
          </span>
          <div className={cn("min-w-0", !few && "flex min-h-[42px] items-center")}>
            <p className="text-[16px] font-semibold leading-snug">{i.title}</p>
            {few && <p className="text-[14px] leading-snug text-ink-muted">{i.detail}</p>}
          </div>
        </div>
      ))}
      {n.length > 3 && <p className="line-clamp-3 text-[14px] text-ink-muted">and {n.length - 2} more: {n.slice(2).map((i) => i.title).join(", ")}</p>}
    </section>
  );
}

function UsualCard({ day, today }: { day: DayReport; today: boolean }) {
  const { known } = useStore();
  const { totals: t, usual: u } = day;
  const f = (v: number | null, digits: number) => (v === null ? null : v.toFixed(digits));
  const rows: [string, string | null, string | null][] = [
    ...(known!.plugs.length ? [["Electricity", t.units === null ? null : `${f(t.units, 1)} units`, f(u.units, 1)] as [string, string | null, string | null]] : []),
    ...(known!.purifier ? [["Fine dust", f(t.dust, 0), f(u.dust, 0)] as [string, string | null, string | null]] : []),
    ...(known!.sensors.door ? [["Door opened", f(t.door, 0), f(u.door, 0)] as [string, string | null, string | null]] : []),
    ...(known!.lamps.length ? [["Lamps on", t.lamp_hours === null ? null : `${f(t.lamp_hours, 1)} h`, f(u.lamp_hours, 1)] as [string, string | null, string | null]] : []),
  ];
  return (
    <section className="card flex flex-col">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h2 className="card-title">{today ? "So far today" : "Against a usual day"}</h2>
        <span className="text-[14px] text-ink-muted">{today ? "Usual by now" : "Usual"}</span>
      </div>
      <dl className="flex flex-1 flex-col">
        {rows.map(([name, value, usual]) => (
          <div key={name} className="flex min-h-9 flex-1 items-center gap-2 text-[16px] tabular-nums">
            <dt className="mr-auto truncate text-ink-muted">{name}</dt>
            <dd className="font-bold">{value ?? "–"}</dd>
            <dd className="w-[46px] text-right text-ink-muted">{usual ?? "–"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function LatestCard({ day }: { day: DayReport }) {
  const events = dayEvents(day).slice(0, 4);
  return (
    <section className="card">
      <h2 className="card-title mb-1.5">Latest</h2>
      {events.length === 0 && <p className="text-[15px] text-ink-muted">Nothing yet.</p>}
      {events.map((e) => (
        <p key={e.at + e.text} className="flex h-10 items-center gap-2.5 whitespace-nowrap text-[15px] tabular-nums">
          <span className="w-[76px] shrink-0 text-ink-muted">{clock(e.at)}</span>
          <span className="truncate font-semibold">{e.text}</span>
        </p>
      ))}
    </section>
  );
}
