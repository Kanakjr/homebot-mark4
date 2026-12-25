"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { gapLine } from "@/lib/history";
import { cn } from "@/lib/utils";

/** Lets a pointer read a chart: it follows a mouse, and a finger's tap shows a value for two seconds. */
export function useScrub() {
  const [share, setShare] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const read = (e: React.PointerEvent) => {
    clearTimeout(timer.current);
    const r = e.currentTarget.getBoundingClientRect();
    setShare(Math.max(0, Math.min(0.9999, (e.clientX - r.left) / r.width)));
  };
  return {
    share,
    clear: () => setShare(null),
    on: {
      onPointerDown: read,
      onPointerMove: read,
      onPointerLeave: (e: React.PointerEvent) => {
        clearTimeout(timer.current);
        if (e.pointerType === "mouse") setShare(null);
        else timer.current = setTimeout(() => setShare(null), 2000);
      },
    },
  };
}

/** A line over an area, stretched to its box; gaps stay gaps. */
export function LineChart({ values, low, high, id, colours, area, width = 2.5 }: { values: (number | null)[]; low: number; high: number; id: string; colours: [string, string]; area?: string; width?: number }) {
  return (
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-l`} gradientUnits="userSpaceOnUse" x1="0" x2="1000" y1="0" y2="0">
          <stop stopColor={colours[0]} />
          <stop offset="1" stopColor={colours[1]} />
        </linearGradient>
        <linearGradient id={`${id}-a`} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={area} stopOpacity=".42" />
          <stop offset="1" stopColor={area} stopOpacity=".03" />
        </linearGradient>
      </defs>
      {area && <path d={gapLine(values, low, high, true)} fill={`url(#${id}-a)`} />}
      <path d={gapLine(values, low, high)} fill="none" stroke={`url(#${id}-l)`} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The large number over a chart, with a line under it. */
export function ChartHead({ value, unit, below, tone, right }: { value: string; unit: string; below: ReactNode; tone?: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[50px] font-bold leading-[54px] tracking-[-1.5px] tabular-nums">{value}</span>
          <span className="text-[17px] text-ink-muted">{unit}</span>
        </p>
        <p className={cn("text-[16px] font-semibold", tone ?? "text-ink-muted")}>{below}</p>
      </div>
      {right}
    </div>
  );
}

export const Meter = ({ share, fill = "var(--hb-selection)", className }: { share: number; fill?: string; className?: string }) => (
  <span aria-hidden="true" className={cn("block h-2 overflow-hidden rounded-full bg-track", className)}>
    <span className="block h-full min-w-2 rounded-full" style={{ width: `${Math.min(1, Math.max(0, share)) * 100}%`, background: fill }} />
  </span>
);
