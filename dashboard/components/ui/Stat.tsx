import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Stat({ label, value, unit, className }: { label: ReactNode; value: ReactNode; unit?: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-[13px] text-ink-muted">{label}</p>
      <p className="big-number">
        {value}
        {unit && <span className="ml-1 text-base font-medium text-ink-muted">{unit}</span>}
      </p>
    </div>
  );
}
