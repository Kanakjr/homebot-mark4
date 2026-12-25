import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** One number and what it is. */
export const Tile = ({ name, value, unit, note, warn }: { name: string; value: string; unit?: string; note: ReactNode; warn?: boolean }) => (
  <section className="card min-w-0 max-[999px]:last:odd:col-span-2">
    <h2 className="truncate text-[16px] font-semibold">{name}</h2>
    <p className="mt-1.5 truncate text-[34px] font-bold leading-[40px] tracking-[-0.8px] tabular-nums">{value} {unit && <span className="text-[15px] font-normal tracking-normal text-ink-muted">{unit}</span>}</p>
    <p className={cn("mt-1 truncate text-[14px]", warn ? "font-semibold text-warn" : "text-ink-muted")}>{note}</p>
  </section>
);
export const TILES = "grid shrink-0 grid-cols-2 gap-3.5 min-[1000px]:auto-cols-fr min-[1000px]:grid-flow-col min-[1000px]:grid-cols-none";
export const Dot = ({ tone }: { tone: "ok" | "bad" | "off" }) => <span aria-hidden="true" className={cn("h-2.5 w-2.5 shrink-0 rounded-full", tone === "ok" ? "bg-ok" : tone === "bad" ? "bg-danger" : "bg-ink-muted/40")} />;
