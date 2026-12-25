"use client";

import { useState } from "react";
import { toggleEntity } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Action {
  label: string;
  entity_id: string;
  domain: string;
  service: string;
}

interface QuickActionsWidgetProps {
  config: { actions: Action[] };
  onRefresh?: () => void;
}

export default function QuickActionsWidget({ config, onRefresh }: QuickActionsWidgetProps) {
  const [busyIdx, setBusyIdx] = useState<number | null>(null);

  const handleAction = async (action: Action, idx: number) => {
    if (busyIdx !== null) return;
    setBusyIdx(idx);
    try {
      const svc = action.service as "toggle" | "turn_on" | "turn_off";
      await toggleEntity(action.entity_id, svc);
      setTimeout(() => onRefresh?.(), 1500);
    } catch {
      // ignore
    } finally {
      setBusyIdx(null);
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      {config.actions.map((action, i) => (
        <button
          key={`${action.entity_id}-${action.service}-${i}`}
          onClick={() => handleAction(action, i)}
          disabled={busyIdx !== null}
          className={cn(
            "rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-hover hover:border-[#F27A24]/30 shadow-2xs transition-all",
            busyIdx === i && "opacity-50",
          )}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
