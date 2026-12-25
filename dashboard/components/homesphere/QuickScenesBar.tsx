"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getModes, runMode } from "@/lib/api";
import { useEntityStore } from "@/lib/entity-store-client";
import { runMessage } from "@/lib/modes";
import type { Mode, ModesResponse } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "@/components/ui";

// Line icons for the modes the dashboard knows, by id or by the app's symbol name. Which modes exist and what they
// do comes from the server; any other mode keeps the icon the server sent.
const BOOK = "M12 6.500C10 5 7 4.500 3.500 5v13c3.500-.500 6.500 0 8.500 1.500 2-1.500 5-2 8.500-1.500V5C17 4.500 14 5 12 6.500zM12 6.500v13";
const FLAME = "M12 3c1 4 6 5.500 6 11a6 6 0 0 1-12 0c0-2.500 1.500-4 2.500-5 .200 2 1 3 2 3.500C10 9 10.500 6 12 3z";
const PLAY_BOX = "M4 5h16v14H4zM10 9l5 3-5 3z";
const LINES: Record<string, string | { name: IconName }> = {
  bright: { name: "sun" },
  "sun.max": { name: "sun" },
  study: BOOK,
  book: BOOK,
  relax: FLAME,
  flame: FLAME,
  movie: PLAY_BOX,
  "play.rectangle": PLAY_BOX,
  goodnight: { name: "moon" },
  moon: { name: "moon" },
};

function ModeIcon({ mode }: { mode: Mode }) {
  const line = LINES[mode.id] ?? LINES[mode.symbol];
  if (!line) return <span className="text-[22px] leading-6">{mode.icon}</span>;
  if (typeof line !== "string") return <Icon name={line.name} size={24} />;
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={line} />
    </svg>
  );
}

export default function QuickScenesBar({ onRefresh }: { onRefresh?: () => void }) {
  // undefined while the first answer is on its way, null when it could not be fetched
  const [list, setList] = useState<ModesResponse | null | undefined>(undefined);
  const [running, setRunning] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const latest = useRef(0); // an answer older than the last request or run is dropped
  const busy = useRef(false);

  const load = useCallback(() => {
    if (busy.current) return; // the run asks again when it is done
    const asked = ++latest.current;
    getModes()
      .then((next) => asked === latest.current && setList(next))
      // A list that did load stays on screen if a later check fails.
      .catch(() => asked === latest.current && setList((old) => old || null));
  }, []);

  // The server drops the active mode when a lamp is changed some other way, so ask again then.
  const { entitiesMap } = useEntityStore();
  const lamps = [...new Set(list?.modes.flatMap((m) => m.lamps.map((l) => l.entity_id)))];
  // Only what a person would see change: a plug's power reading moves all the time.
  const lampStates = JSON.stringify(
    lamps.map((id) => {
      const e = entitiesMap[id];
      const seen = ["brightness", "color_temp", "color_temp_kelvin", "rgb", "rgb_color"];
      return [e?.state, ...seen.map((key) => e?.[key] ?? e?.attributes?.[key])];
    }),
  );

  // Asked twice: a mode run elsewhere is only marked once its last device (the purifier) has answered.
  useEffect(() => {
    load();
    const again = setTimeout(load, 2500);
    return () => clearTimeout(again);
  }, [load, lampStates]);

  useEffect(() => {
    const lookedAtAgain = () => {
      setMessage(null); // what was said about an earlier run may no longer be true
      load();
    };
    window.addEventListener("focus", lookedAtAgain);
    return () => window.removeEventListener("focus", lookedAtAgain);
  }, [load]);

  const handleRun = async (mode: Mode) => {
    if (busy.current) return;
    busy.current = true;
    latest.current++;
    setRunning(mode.id);
    setMessage(null);
    try {
      const result = await runMode(mode.id);
      setList((old) => old && { ...old, active: result.active });
      setMessage(runMessage(result, mode.name));
    } catch (err) {
      console.error(`Error running mode ${mode.id}:`, err);
      setMessage(`Could not tell whether ${mode.name} started`);
    } finally {
      busy.current = false;
      setRunning(null);
      load();
      setTimeout(() => onRefresh?.(), 500);
    }
  };

  if (list?.modes.length === 0) return null; // a home without lamps
  const active = running ?? list?.active;

  return (
    <div className="w-full">
      <h2 className="sr-only">Modes</h2>

      {list === undefined && <p className="text-[13px] text-ink-muted">Loading modes…</p>}

      {list === null && (
        <p className="text-[15px] text-ink-muted">
          Modes are not available right now{" "}
          <button
            type="button"
            onClick={() => {
              setList(undefined);
              load();
            }}
            className="btn ml-1"
          >
            Try again
          </button>
        </p>
      )}

      {list && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3 max-[560px]:[&>*:last-child:nth-child(odd)]:col-span-2">
          {list.modes.map((mode) => {
            const isCurrent = active === mode.id;
            const isRunning = running === mode.id;

            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => handleRun(mode)}
                disabled={running !== null}
                aria-pressed={isCurrent}
                aria-busy={isRunning}
                className={cn(
                  "card flex min-w-0 flex-col gap-2 !rounded-[20px] !p-3.5 text-left",
                  isCurrent && "!bg-grad-selection !text-white",
                )}
              >
                <span className="flex min-h-6 items-center justify-between gap-2">
                  <span aria-hidden="true">
                    <ModeIcon mode={mode} />
                  </span>
                  {isRunning ? (
                    <Icon name="refresh" size={16} className="animate-spin" />
                  ) : isCurrent ? (
                    <span className="text-[13px] font-semibold">On</span>
                  ) : null}
                </span>
                <span>
                  <span className="block break-words text-[15px] font-semibold">{mode.name}</span>
                  <span className={cn("line-clamp-2 text-[13px] leading-snug", isCurrent ? "text-white" : "text-ink-muted")}>{mode.detail}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      <p role="status" className={cn("text-[13px] text-ink-muted", message && "mt-2")}>
        {message}
      </p>
    </div>
  );
}
