"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addTimer, cancelTimer, getRoutines, pauseRoutines, sayTimer, switchRoutine } from "@/lib/api";
import { lastRun, refusal, type RoutinesPage } from "@/lib/routines";
import { cn } from "@/lib/utils";
import { Card, CardTitle, Empty, Icon, Switch, type IconName } from "@/components/ui";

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

const RULE_ICONS: Record<string, IconName> = {
  forgotten_lamps: "light",
  clean_air: "air",
  purifier_reset: "refresh",
};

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
        <p role="alert" className="card text-danger">
          {problem}
        </p>
      )}
      {!page && !problem && <Empty message="Loading routines…" />}
      {page && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Card tone="lights">
            <CardTitle className="!mb-1">Timers</CardTitle>
            {page.timers.length === 0 && <p className="text-[15px] text-ink-muted">None set</p>}
            <ul className="space-y-2">
              {page.timers.map((t) => (
                <li key={t.id} className="tile flex items-center gap-3 !py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-semibold">{t.name}</span>
                    <span className="block text-[13px] tabular-nums text-ink-muted">{t.time}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Cancel ${t.name}`}
                    onClick={() => void change(cancelTimer(t.id), "The timer was not cancelled.")}
                    className="btn-quiet !px-3 !text-ink"
                  >
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[15px]">Lights off in</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {QUICK.map((q) => (
                <button
                  key={q.minutes}
                  type="button"
                  disabled={busy}
                  onClick={() => void change(addTimer("lights off", q.minutes), "The timer was not set.")}
                  className="btn !rounded-tile !px-2"
                >
                  {q.label}
                </button>
              ))}
            </div>
            <form
              className="mt-4 flex gap-2"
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
                className="min-h-11 min-w-0 flex-1 rounded-full bg-track px-4 text-base text-ink placeholder:text-ink-muted sm:text-[15px]"
              />
              <button type="submit" disabled={busy || !words.trim()} className="btn shrink-0">
                Set
              </button>
            </form>
            <p className="mt-4 text-[13px] text-ink-muted">You can also say</p>
            <ul>
              {EXAMPLES.map((e) => (
                <li key={e}>
                  <button
                    type="button"
                    onClick={() => {
                      setWords(e);
                      box.current?.focus();
                    }}
                    className="min-h-11 w-full text-left text-[15px]"
                  >
                    {e}
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="card-title">Runs by itself</h2>
                <p className="text-[13px] text-ink-muted">{page.paused ? "Paused. Your timers still run." : "Leaves a device alone for 2 hours after you change it"}</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void change(pauseRoutines(!page.paused), "Nothing was changed.")}
                className={cn("shrink-0", page.paused ? "btn-main" : "btn")}
              >
                {page.paused ? "Resume" : "Pause all"}
              </button>
            </div>
            <ul className={cn("mt-2 divide-y divide-border", page.paused && "opacity-60")}>
              {page.routines.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-track text-tint">
                    <Icon name={RULE_ICONS[r.id] ?? "routine"} size={22} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{r.name}</span>
                    <span className="block text-[15px]">{r.detail}</span>
                    <span className="block text-[13px] text-ink-muted">{r.when}</span>
                    <span className="block text-[13px] text-ink-muted">{lastRun(r)}</span>
                  </span>
                  <Switch checked={r.on} label={r.name} disabled={busy} onChange={(on) => void change(switchRoutine(r.id, on), `${r.name} was not changed.`)} />
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </section>
  );
}
