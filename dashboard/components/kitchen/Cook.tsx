"use client";

import { useEffect, useRef, useState } from "react";
import { Combi, Food, Pan, Plate } from "@/components/kitchen/Art";
import { AskByVoice, Btn } from "@/components/kitchen/Parts";
import { Modal } from "@/components/Popup";
import { clockText, useNow } from "@/lib/clock";
import { asks, bench, cookerPicture, cookMinutes, countdown, range, stepNow, type Cooking, type CookStep, type Recipe } from "@/lib/kitchen";
import { useKitchen, useSeconds } from "@/lib/kitchen-store";
import { cn } from "@/lib/utils";

/** Cooking along, on the whole screen, always dark. Read from across the kitchen, moved on with a wet knuckle or by voice. */
export function CookAlong() {
  const k = useKitchen(), c = k.state!.cook!, r = k.cooking, left = k.left(), now = useNow();
  const [stopping, setStopping] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useSeconds(left !== null);
  useScreenOn();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  if (!r) return null;
  const machine = !!r.cooker && !c.pan, s = stepNow(c), last = c.step === c.steps.length - 1, next = c.steps[c.step + 1];
  const own = r.cooker?.minutes == null ? null : cookMinutes(r, k.state!.mine)! + c.added;
  const says = asks(s, left);
  return (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Cooking ${r.title}`} className="dark appear fixed inset-0 z-[45] flex flex-col gap-3 overflow-hidden px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-[calc(14px+env(safe-area-inset-top))] text-ink outline-none min-[700px]:gap-[18px] min-[700px]:px-[34px] min-[700px]:pb-[26px] min-[700px]:pt-6" style={{ background: "var(--hb-backdrop)" }}>
      <header className="flex items-center gap-2.5">
        <Btn icon="close" look="quiet" onClick={() => setStopping(true)} className="max-[699px]:!px-4">Stop</Btn>
        <Btn icon="down" look="quiet" onClick={() => k.follow(false)} className="max-[699px]:!px-4">Hide</Btn>
        <div className="min-w-0 flex-1 pl-1.5 max-[699px]:hidden"><h1 className="truncate text-[18px] font-bold">{r.title}</h1><p className="text-[14px] text-ink-muted">{c.pan ? "Pan version" : r.serves === 1 ? "One plate" : `${r.serves} plates`}</p></div>
        <span className="ml-auto text-[26px] font-bold tabular-nums min-[700px]:text-[30px]">{now && clockText(now)}</span>
      </header>
      <ol className="flex gap-1.5 min-[700px]:gap-2.5" aria-label={`Step ${c.step + 1} of ${c.steps.length}`}>
        {c.steps.map((x, i) => (
          <li key={i} aria-current={i === c.step ? "step" : undefined} className="min-w-0 flex-1">
            <span className={cn("block h-[7px] rounded-full", i < c.step ? "bg-ok" : i === c.step ? "bg-[#FFC04D]" : "bg-[rgba(160,185,255,.2)]")} />
            <span className={cn("block truncate pt-2 text-[14px] font-semibold max-[999px]:sr-only", i !== c.step && "text-ink-muted")}>{x.title}</span>
          </li>
        ))}
      </ol>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        <div key={c.step} className="k-step my-auto py-2">{machine ? <WithCooker r={r} c={c} s={s} left={left} /> : <WithPan r={r} c={c} s={s} left={left} />}</div>
      </main>
      {!machine && next && <p className="flex items-baseline gap-3"><span className="text-[16px] font-semibold text-ink-muted">Next</span><span className="line-clamp-2 text-[16px] font-medium min-[700px]:text-[18px]">{next.text}</span></p>}
      {last && c.added > 0 && !c.pan && own !== null && !k.kept && <Btn icon="check" look="quiet" className="self-start !whitespace-normal" onClick={() => void k.keep(r, own, true)}>It needed {own} minutes: use that next time</Btn>}
      <footer className="flex flex-wrap items-center gap-3 min-[700px]:flex-nowrap min-[700px]:gap-3.5">
        <AskByVoice className="max-[699px]:[@media(max-height:720px)]:hidden min-[700px]:!w-auto min-[700px]:flex-1" says={`“${says[0]}”`} hint={`You can say: ${says.slice(1).join(", ")}`} />
        {c.step > 0 && <Btn tall icon="back" look="quiet" onClick={() => void k.cook("back")}>Back</Btn>}
        <Btn tall icon={last ? "check" : "chevron"} className="max-[699px]:flex-1" onClick={() => void k.cook(last ? "finish" : "next")}>{last ? "Done" : s.kind === "steam" ? "Counting now" : s.kind === "set" ? "Started" : "Next"}</Btn>
      </footer>
      {stopping && (
        <Modal label="Stop cooking along?" onClose={() => setStopping(false)} className="popover w-full max-w-[400px] p-6 text-center">
          <h2 className="text-[20px] font-bold">Stop cooking along?</h2>
          <p className="pb-5 pt-1 text-[15px] text-ink-muted">The cooker itself keeps running.</p>
          <div className="flex flex-col gap-2.5"><Btn icon="close" full onClick={() => { setStopping(false); void k.cook("stop"); }}>Stop and forget the timers</Btn><Btn icon="back" look="quiet" full onClick={() => setStopping(false)}>Keep cooking</Btn></div>
        </Modal>
      )}
    </div>
  );
}

type Now = { r: Recipe; c: Cooking; s: CookStep; left: number | null };
const TONE: Record<string, string> = { steam: "#9FDCFF", cook: "#FFB36B" };

function WithCooker({ r, c, s, left }: Now) {
  const tone = TONE[s.kind] ?? "var(--hb-accent)";
  const under = left !== null ? countdown(left)
    : s.kind === "steam" ? `The cooker decides, ${r.cooker!.steam ? range(r.cooker!.steam) : "a few"} min`
    : s.kind === "cook" ? "The cooker sets the time"
    : s.kind === "set" ? `${s.points.length} things` : null;
  return (
    <div className="flex flex-col items-center gap-5 min-[1000px]:flex-row-reverse min-[1000px]:gap-[34px]">
      <div className="flex w-full max-w-[min(520px,38dvh)] max-[699px]:[@media(max-height:720px)]:max-w-[32dvh] min-[700px]:max-w-[min(520px,52dvh)] shrink-0 justify-center min-[1000px]:w-[44%] min-[1000px]:max-w-[520px]"><Picture r={r} c={c} s={s} left={left} /></div>
      <div className="w-full min-w-0 flex-1">
        <p className="text-[16px] font-semibold text-ink-muted">Step {c.step + 1} of {c.steps.length}</p>
        <h2 className="text-[34px] font-bold leading-[1.1] tracking-[-1px] min-[700px]:text-[46px]">{s.title}</h2>
        {under && <p role={left === null ? undefined : "timer"} className={cn("pt-1.5 font-bold tabular-nums leading-tight", left === null ? "text-[22px]" : "text-[56px] min-[700px]:text-[64px]")} style={{ color: left === 0 ? "#FF8A6B" : tone }}>{under}</p>}
        <p className="pt-3 text-[18px] font-medium leading-snug min-[700px]:pt-4 min-[700px]:text-[21px]">{left === 0 && s.kind === "cook" ? "Time is up. Check it now." : s.text}</p>
        {s.points.length > 0 && <ul className="flex flex-col gap-2.5 pt-3.5 min-[700px]:gap-[13px] min-[700px]:pt-[18px]">{s.points.map((x) => <li key={x} className="flex items-baseline gap-3 text-[17px] font-medium min-[700px]:text-[19px]"><span className="h-[9px] w-[9px] shrink-0 -translate-y-0.5 rounded-full" style={{ background: tone }} />{x}</li>)}</ul>}
        <Extra s={s} left={left} className="pt-5" />
      </div>
    </div>
  );
}

/** Its own small timer, or more time. */
function Extra({ s, left, className }: { s: CookStep; left: number | null; className?: string }) {
  const k = useKitchen();
  if (s.kind === "do" && s.minutes != null && left === null) return <div className={className}><Btn icon="timer" look="quiet" className="min-h-14" onClick={() => void k.cook("timer")}>Start {s.minutes} minutes</Btn></div>;
  if (left === null && !s.title.startsWith("Check")) return null;
  return <div className={cn("flex gap-2.5", className)}>{[1, 3, 5].map((m) => <Btn key={m} icon="plus" look="quiet" className="max-[699px]:!px-4" aria-label={`${m} more minutes`} onClick={() => void k.cook("more", m)}>{m} min</Btn>)}</div>;
}

function Picture({ r, c, s, left }: Now) {
  const k = useKitchen(), p = cookerPicture(r, c);
  if (p.show === "plate") return <Plate recipe={r} size={390} className="h-auto w-[76%]" />;
  if (p.show === "bench") return <Bench r={r} s={s} />;
  const own = cookMinutes(r, k.state!.mine);
  const time = s.kind === "steam" ? "Steam" : s.kind === "cook" ? (left === null ? "Auto" : countdown(left)) : s.kind === "set" ? (own === null ? "Auto" : `${own}:00`) : "--:--";
  return <Combi className="block w-full" cooker={r.cooker!} time={time} phase={s.kind === "steam" ? "steam" : s.kind === "cook" && left !== 0 ? "cook" : "off"} level1={p.level1} level2={p.level2} labels={p.labels} done={left === 0} />;
}
/** What goes into this step, on the worktop. */
function Bench({ r, s }: { r: Recipe; s: CookStep }) {
  const all = bench(r, s), one = all.length === 1;
  return <div className={cn("grid w-full justify-items-center gap-4 [&>svg]:h-auto min-[700px]:gap-[26px]", one ? "grid-cols-1 [&>svg]:w-[60%]" : "grid-cols-2 max-[999px]:grid-cols-4 [&>svg]:w-[76%] max-[999px]:[&>svg]:w-full")}>{all.map((i) => <Food key={i} item={i} size={180} />)}</div>;
}

/** With a pan: one very large step. */
function WithPan({ r, c, s, left }: Now) {
  const n = s.text.length, whole = Math.max((s.minutes ?? 0) * 60 + c.added * 60, left ?? 0);
  return (
    <div className="flex flex-col items-center gap-6 min-[1000px]:flex-row min-[1000px]:gap-[30px]">
      <div className="w-full min-w-0 flex-1">
        <p className="text-[18px] font-semibold text-tint min-[700px]:text-[20px]">Step {c.step + 1} of {c.steps.length}: {s.title}</p>
        <h2 className={cn("pt-3 text-[32px] font-bold leading-[1.12] tracking-[-1.2px]", n < 50 ? "min-[700px]:text-[58px]" : n < 85 ? "min-[700px]:text-[48px]" : "min-[700px]:text-[40px]")}>{s.text}</h2>
        {s.minutes != null && <div className="flex flex-wrap items-center gap-5 pt-5">{left !== null && <Ring left={left} whole={whole} />}<Extra s={s} left={left} /></div>}
      </div>
      <div className="flex w-full max-w-[min(430px,36dvh)] min-[700px]:max-w-[min(430px,60dvh)] shrink-0 justify-center min-[1000px]:w-[38%]">{s.pan === "bench" ? <Bench r={r} s={s} /> : <Pan className="block w-full" recipe={r} hot full={s.pan !== "base"} />}</div>
    </div>
  );
}
function Ring({ left, whole }: { left: number; whole: number }) {
  const round = 2 * Math.PI * 65;
  return (
    <div role="timer" aria-label={left === 0 ? "Time is up" : `${countdown(left)} left`} className="relative h-[142px] w-[142px]">
      <svg viewBox="0 0 142 142" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="12" aria-hidden="true"><circle cx="71" cy="71" r="65" stroke="rgba(160,185,255,.18)" /><circle cx="71" cy="71" r="65" stroke="#FFC04D" strokeLinecap="round" strokeDasharray={`${(round * left) / (whole || 1)} ${round}`} style={{ transition: "stroke-dasharray 1s linear" }} /></svg>
      <span className="absolute inset-0 flex items-center justify-center text-[34px] font-bold tabular-nums">{left === 0 ? "Now" : countdown(left)}</span>
    </div>
  );
}

/** The screen stays on while a recipe is followed. A browser lets go of it whenever the page is hidden. */
function useScreenOn() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null, over = false;
    const hold = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const got = await navigator.wakeLock.request("screen");
        if (over) void got.release(); else lock = got;
      } catch { /* not allowed here, or low battery */ }
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => { over = true; document.removeEventListener("visibilitychange", hold); void lock?.release(); };
  }, []);
}
