"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getModes, runMode } from "@/lib/api";
import { useEntityStore } from "@/lib/entity-store-client";
import { runMessage } from "@/lib/modes";
import type { Mode, ModesResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

// Only the colour of the card on hover. Which modes exist and what they do comes from the server.
const ACCENTS: Record<string, string> = {
  bright: "hover:border-[#F27A24] hover:bg-[#F27A24]/10",
  study: "hover:border-emerald-500 hover:bg-emerald-500/10",
  relax: "hover:border-amber-500 hover:bg-amber-500/10",
  movie: "hover:border-purple-500 hover:bg-purple-500/10",
  goodnight: "hover:border-rose-500 hover:bg-rose-500/10",
};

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
      <div className="mb-2 px-1">
        <h2 className="text-[11px] font-mono tracking-wider text-muted-taupe font-semibold">Modes</h2>
      </div>

      {list === undefined && <p className="px-1 text-[11px] font-mono text-muted-taupe">Loading modes…</p>}

      {list === null && (
        <p className="px-1 text-[11px] font-mono text-muted-taupe">
          Modes are not available right now{" "}
          <button
            type="button"
            onClick={() => {
              setList(undefined);
              load();
            }}
            className="ml-1 py-1 underline font-medium text-subtle-taupe hover:text-foreground cursor-pointer"
          >
            Try again
          </button>
        </p>
      )}

      {list && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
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
                  "group relative flex flex-col min-w-0 text-left p-3 rounded-2xl border bg-card/80 backdrop-blur-md transition-all duration-200 cursor-pointer shadow-xs active:scale-[0.98]",
                  ACCENTS[mode.id],
                  isCurrent
                    ? "border-[#F27A24] bg-[#F27A24]/10 shadow-sm"
                    : "border-border hover:border-border/90 hover:bg-card"
                )}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span aria-hidden="true" className="text-xl group-hover:scale-110 transition-transform">
                    {mode.icon}
                  </span>
                  {isRunning ? (
                    <span className="w-2 h-2 rounded-full bg-[#F27A24] animate-ping" />
                  ) : isCurrent ? (
                    <span className="text-[10px] font-mono text-[#F27A24] font-bold">Active</span>
                  ) : null}
                </div>

                <p className="text-xs font-semibold text-foreground tracking-tight break-words">{mode.name}</p>
                <p className="text-[10px] text-muted-taupe line-clamp-2 mt-0.5 font-medium">{mode.detail}</p>
              </button>
            );
          })}
        </div>
      )}

      <p role="status" className={cn("px-1 text-[11px] font-mono text-muted-taupe", message && "mt-2")}>
        {message}
      </p>
    </div>
  );
}
