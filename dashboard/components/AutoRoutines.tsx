"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addTimer, cancelTimer, getRoutines, pauseRoutines, sayTimer, switchRoutine } from "@/lib/api";
import { lastRun, refusal, type RoutinesPage } from "@/lib/routines";
import { cn } from "@/lib/utils";

const QUICK = [
  { label: "15 min", minutes: 15 },
  { label: "30 min", minutes: 30 },
  { label: "1 hour", minutes: 60 },
];

const EXAMPLES = [
  "Lights off every night at 11 pm",
  "Fade the lights out over 20 minutes",
  "Wake me with light at 7 am",
  "Bedside on for 30 minutes",
  "Tell me when the print finishes",
];

function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="flex h-11 w-14 shrink-0 items-center justify-center disabled:opacity-50"
    >
      <span className={cn("flex h-7 w-12 items-center rounded-full p-0.5 transition-colors", on ? "bg-[#F27A24]" : "bg-subtle-taupe/40")}>
        <span className={cn("h-6 w-6 rounded-full bg-white shadow transition-transform", on && "translate-x-5")} />
      </span>
    </button>
  );
}

/** Timers, and the routines HomeBot starts by itself. */
export function AutoRoutines() {
  const [page, setPage] = useState<RoutinesPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const turn = useRef(0); // a slow refresh must not undo a newer tap

  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await getRoutines();
      if (mine === turn.current) {
        setPage(next);
        setProblem(null);
      }
    } catch {
      if (mine === turn.current) setProblem("Routines could not be read. Trying again shortly.");
    }
  }, []);

  useEffect(() => {
    void load();
    const every = setInterval(() => document.visibilityState === "visible" && void load(), 15_000);
    return () => clearInterval(every);
  }, [load]);

  const change = async (what: Promise<RoutinesPage>, failed: string): Promise<boolean> => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      const next = await what;
      if (mine === turn.current) setPage(next);
      setProblem(null);
      return true;
    } catch (e) {
      setProblem(refusal(e) ?? failed);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Routines and timers" className="space-y-4">
      {problem && (
        <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
          {problem}
        </p>
      )}
      {!page && !problem && <p className="animate-pulse text-sm text-muted-taupe">Loading routines...</p>}
      {page && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-base font-bold text-foreground">Timers</h2>
            {page.timers.length === 0 && <p className="mt-2 text-sm text-subtle-taupe">None set.</p>}
            <ul className="mt-2 divide-y divide-border/60">
              {page.timers.map((t) => (
                <li key={t.id} className="flex items-center gap-3 py-1">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium text-foreground">{t.name}</span>
                    <span className="block text-xs text-subtle-taupe">{t.time}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Cancel ${t.name}`}
                    onClick={() => void change(cancelTimer(t.id), "The timer was not cancelled.")}
                    className="h-11 rounded-full px-3 text-sm font-medium text-subtle-taupe transition-colors hover:text-red-500 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm font-medium text-foreground">Lights off in</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {QUICK.map((q) => (
                <button
                  key={q.minutes}
                  type="button"
                  disabled={busy}
                  onClick={() => void change(addTimer("lights off", q.minutes), "The timer was not set.")}
                  className="h-11 rounded-full border border-border bg-elevated px-4 text-sm font-medium text-foreground transition-colors hover:border-[#F27A24]/50 disabled:opacity-50"
                >
                  {q.label}
                </button>
              ))}
            </div>
            <form
              className="mt-5 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (words.trim() && !busy) void change(sayTimer(words.trim()), "The timer was not set.").then((ok) => ok && setWords(""));
              }}
            >
              <input
                ref={box}
                value={words}
                onChange={(e) => setWords(e.target.value)}
                maxLength={100}
                aria-label="Set a timer in words"
                placeholder="Remind me at 6 to call home"
                className="h-11 min-w-0 flex-1 rounded-full border border-border bg-elevated px-4 text-base text-foreground placeholder:text-subtle-taupe focus:border-[#F27A24] focus:outline-none sm:text-sm"
              />
              <button type="submit" disabled={busy || !words.trim()} className="h-11 shrink-0 rounded-full bg-[#F27A24] px-5 text-sm font-semibold text-white disabled:opacity-50">
                Set
              </button>
            </form>
            <p className="mt-4 text-sm font-medium text-foreground">You can also say</p>
            <ul className="mt-1">
              {EXAMPLES.map((e) => (
                <li key={e}>
                  <button
                    type="button"
                    onClick={() => {
                      setWords(e);
                      box.current?.focus();
                    }}
                    className="min-h-11 w-full text-left text-sm text-subtle-taupe transition-colors hover:text-foreground"
                  >
                    {e}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground">Runs by itself</h2>
                <p className="text-xs text-subtle-taupe">{page.paused ? "Paused. Your timers still run." : "Leaves a device alone for 2 hours after you change it."}</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void change(pauseRoutines(!page.paused), "Nothing was changed.")}
                className={cn(
                  "h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors disabled:opacity-50",
                  page.paused ? "border-[#F27A24] bg-[#F27A24]/10 text-foreground" : "border-border bg-elevated text-foreground hover:border-[#F27A24]/50",
                )}
              >
                {page.paused ? "Resume" : "Pause all"}
              </button>
            </div>
            <ul className={cn("mt-3 divide-y divide-border/60", page.paused && "opacity-60")}>
              {page.routines.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-3">
                  <span aria-hidden="true" className="w-7 shrink-0 text-center text-xl">{r.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground">{r.name}</span>
                    <span className="block text-sm text-subtle-taupe">{r.detail}</span>
                    <span className="block text-xs text-subtle-taupe">{r.when}</span>
                    <span className="block text-xs text-subtle-taupe">{lastRun(r)}</span>
                  </span>
                  <Switch on={r.on} label={r.name} disabled={busy} onChange={(on) => void change(switchRoutine(r.id, on), `${r.name} was not changed.`)} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
