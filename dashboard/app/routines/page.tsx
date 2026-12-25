"use client";

import { useEffect, useRef, useState } from "react";
import { BigSwitch, PageTitle, Quiet, RoundButton, Spinner } from "@/components/kit";
import { Icon, type IconName } from "@/components/ui";
import { addTimer, cancelTimer, pauseRoutines, sayTimer, switchRoutine } from "@/lib/api";
import { timerExamples } from "@/lib/history";
import { lastRun, refusal, type RoutinesPage as Routines } from "@/lib/routines";
import { store, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export default function RoutinesPage() {
  const home = useStore();
  useEffect(() => {
    void store.loadRoutines();
    const every = setInterval(() => document.visibilityState === "visible" && void store.loadRoutines(), 10_000);
    return () => clearInterval(every);
  }, []);
  const r = home.routines;
  return (
    <div className="flex flex-col gap-3.5">
      <PageTitle>Routines</PageTitle>
      {!r ? (
        <div className="card"><Quiet>{home.routinesMissing ? "HomeBot did not send its routines. Trying again shortly." : undefined}</Quiet></div>
      ) : (
        <div className="grid items-start gap-3.5 min-[1000px]:grid-cols-[330px_minmax(0,1fr)]">
          <TimersCard r={r} />
          <AutoCard r={r} />
        </div>
      )}
    </div>
  );
}

const SOFT = "bg-[var(--hb-solid)]";

/** What is set, a box for any timer in plain words, and three quick ways to add "lights off". */
function TimersCard({ r }: { r: Routines }) {
  const home = useStore();
  const [words, setWords] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const examples = timerExamples(home.known!);
  const set = async () => {
    if (!words.trim() || sending) return;
    setSending(true);
    const e = await home.changeRoutines("", (p) => p, () => sayTimer(words.trim()));
    setProblem(e ? (refusal(e) ?? "The timer was not set.") : null);
    if (!e) setWords("");
    setSending(false);
  };
  return (
    <section className="card-lights flex min-w-0 flex-col gap-2.5">
      <h2 className="card-title">Timers</h2>
      <form className={cn("flex h-[52px] items-center gap-2 rounded-full pl-4 pr-1", SOFT)} onSubmit={(e) => { e.preventDefault(); void set(); }}>
        <input ref={box} value={words} maxLength={100} onChange={(e) => setWords(e.target.value)} aria-label="Set a timer in words" placeholder="Remind me at 6 to call home" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-muted" />
        <button type="submit" aria-label="Set the timer" disabled={!words.trim() || sending} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-grad-selection text-white disabled:opacity-45">
          {sending ? <Spinner className="!h-5 !w-5" /> : <Icon name="plus" size={22} />}
        </button>
      </form>
      {problem && <p role="alert" className="text-[15px] font-medium">{problem}</p>}
      {r.timers.length === 0 && <p className="text-[16px] text-ink-muted">None set</p>}
      {r.timers.map((t) => (
        <div key={t.id} className="flex items-center gap-2.5 rounded-[16px] bg-track py-2 pl-3.5">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-4 text-[16px] font-semibold leading-snug">{t.name}</p>
            <p className="text-[15px] tabular-nums text-ink-muted">{t.time}</p>
          </div>
          <RoundButton icon="close" label={`Cancel ${t.name}`} onClick={() => void home.changeRoutines("The timer was not cancelled", (p) => ({ ...p, timers: p.timers.filter((x) => x.id !== t.id) }), () => cancelTimer(t.id))} />
        </div>
      ))}
      {home.lamps.length > 0 && (
        <>
          <p className="pt-1.5 text-[15px] text-ink-muted">Lights off in</p>
          <div className="flex gap-2">
            {([[15, "15 min"], [30, "30 min"], [60, "1 hour"]] as const).map(([m, name]) => (
              <button key={m} type="button" aria-label={`Lights off in ${name}`} onClick={() => void home.changeRoutines("The timer was not set", (p) => p, () => addTimer("lights off", m))} className={cn("press min-h-[46px] flex-1 rounded-[15px] text-[15px] font-semibold", SOFT)}>
                {name}
              </button>
            ))}
          </div>
        </>
      )}
      {examples.length > 0 && <p className="pt-1.5 text-[15px] text-ink-muted">You can also say</p>}
      <div className="flex flex-col">
        {examples.map((e) => (
          <button key={e} type="button" onClick={() => { setWords(e); setProblem(null); box.current?.focus(); }} className="press min-h-11 text-left text-[16px]">
            {e}
          </button>
        ))}
      </div>
    </section>
  );
}

const SIGNS: Record<string, IconName> = { forgotten_lamps: "light", clean_air: "air", purifier_reset: "refresh", morning_brief: "sun", wind_down: "moon" };

/** For Wind down, said to HomeBot in the words it also understands in chat. */
const TONIGHT = [["Skip tonight", "skip wind down tonight"], ["1 hour later", "snooze wind down for 1 hour"]];

function AutoCard({ r }: { r: Routines }) {
  const home = useStore();
  return (
    <section className="card min-w-0">
      <div className="flex items-center gap-3 pb-2">
        <div className="mr-auto min-w-0">
          <h2 className="card-title">Runs by itself</h2>
          <p className="text-[14px] text-ink-muted">{r.paused ? "Paused. Your timers still run." : "Leaves a device alone for 2 hours after you change it"}</p>
        </div>
        <button type="button" className="btn press shrink-0" onClick={() => void home.changeRoutines("Nothing was changed", (p) => ({ ...p, paused: !p.paused }), () => pauseRoutines(!r.paused))}>
          {r.paused ? "Resume" : "Pause all"}
        </button>
      </div>
      <ul className={cn(r.paused && "opacity-55")}>
        {r.routines.map((x) => (
          <li key={x.id} className="flex items-center gap-3.5 border-t border-track py-[13px]" style={{ borderColor: "var(--hb-track)" }}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-track text-tint"><Icon name={SIGNS[x.id] ?? "timer"} size={23} /></span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[17px] font-semibold leading-snug">{x.name}</h3>
              <p className="text-[15px]">{x.detail}</p>
              <p className="text-[14px] text-ink-muted">{x.when}</p>
              <p className="text-[14px] text-ink-muted">{lastRun(x)}</p>
              {x.id === "wind_down" && x.on && !r.paused && (
                <p className="mt-2 flex flex-wrap gap-2">
                  {TONIGHT.map(([label, words]) => <button key={label} type="button" className="btn press" onClick={() => void home.changeRoutines("Wind down was not changed", (p) => p, () => sayTimer(words))}>{label}</button>)}
                </p>
              )}
            </div>
            <BigSwitch on={x.on} label={x.name} onChange={() => void home.changeRoutines(`${x.name} was not changed`, (p) => ({ ...p, routines: p.routines.map((y) => (y.id === x.id ? { ...y, on: !x.on } : y)) }), () => switchRoutine(x.id, !x.on))} />
          </li>
        ))}
      </ul>
    </section>
  );
}
