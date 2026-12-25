"use client";

import { useEffect, useRef, useState } from "react";
import { getHomeCheck } from "@/lib/api";
import { homeCheckView, type HomeCheckReport } from "@/lib/home-check";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui";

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
    return <p className="px-1 text-[13px] text-ink-muted">{view.text}</p>;
  }

  const total = view.findings.length + view.hidden;

  return (
    <section aria-label="Needs you" className="card !py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="card-title flex items-center gap-2 text-warn">
          <Icon name="warning" />
          {total === 1 ? "1 thing needs you" : `${total} things need you`}
        </h2>
        {view.checked && <span className="text-[13px] text-ink-muted">Checked {view.checked}</span>}
      </div>
      <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-2">
        {view.findings.map((f) => (
          <li key={f.id} className="tile min-w-0 break-words !py-2.5">
            <p className="text-[15px] font-semibold">
              <span className={cn(f.level >= 2 ? "text-danger" : "sr-only")}>{f.level >= 2 ? "Problem: " : "Warning: "}</span>
              {f.title}
            </p>
            <p className="text-[13px] text-ink-muted">{[f.meaning, f.step].filter(Boolean).join(" ")}</p>
          </li>
        ))}
      </ul>
      {(view.hidden > 0 || expanded) && (
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="btn-quiet mt-1 !px-2">
          {expanded ? "Show less" : `${view.hidden} more`}
        </button>
      )}
    </section>
  );
}
