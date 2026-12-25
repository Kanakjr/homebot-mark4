"use client";

import { useEffect, useRef, useState } from "react";
import { getHomeCheck } from "@/lib/api";
import { homeCheckView, type HomeCheckReport } from "@/lib/home-check";
import { cn } from "@/lib/utils";

const STALE_MS = 5 * 60_000; // the core caches for as long

export default function NeedsAttentionCard() {
  // undefined while the first answer is on its way, null when it could not be fetched
  const [report, setReport] = useState<HomeCheckReport | null | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const loadedAt = useRef(0);

  // Checked when the home screen is opened or looked at again, never on a timer.
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== "visible" || Date.now() - loadedAt.current < STALE_MS) return;
      loadedAt.current = Date.now();
      getHomeCheck()
        .then((r) => alive && setReport(r))
        .catch(() => alive && setReport(null));
    };
    load();
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      loadedAt.current = 0;
      document.removeEventListener("visibilitychange", load);
    };
  }, []);

  if (report === undefined || report?.wanted === false) return null;
  const view = homeCheckView(report, expanded);

  if (view.kind === "calm") {
    return <p className="px-1 text-[11px] font-mono text-muted-taupe">{view.text}</p>;
  }

  return (
    <section
      aria-label="Needs attention"
      className="p-3 rounded-2xl border border-border bg-card/80 backdrop-blur-md shadow-xs"
    >
      <div className="flex items-baseline justify-between gap-3 mb-2">
        <h2 className="text-[11px] font-mono uppercase tracking-wider text-muted-taupe font-semibold">
          Needs attention
        </h2>
        <span className="text-[10px] font-mono text-muted-taupe text-right">{view.checked}</span>
      </div>
      <ul className="space-y-2">
        {view.findings.map((f) => (
          <li key={f.id} className="flex gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className={cn("mt-1 w-2 h-2 shrink-0 rounded-full", f.level >= 2 ? "bg-rose-500" : "bg-[#F27A24]")}
            />
            <div className="min-w-0 break-words">
              <p className="text-xs font-semibold text-foreground">
                <span className="sr-only">{f.level >= 2 ? "Problem: " : "Warning: "}</span>
                {f.title}
              </p>
              <p className="text-[11px] text-muted-taupe mt-0.5">
                {[f.meaning, f.step].filter(Boolean).join(" ")}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {(view.hidden > 0 || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-2 py-1 text-[11px] font-mono font-medium text-subtle-taupe hover:text-foreground cursor-pointer"
        >
          {expanded ? "Show less" : `${view.hidden} more`}
        </button>
      )}
    </section>
  );
}
