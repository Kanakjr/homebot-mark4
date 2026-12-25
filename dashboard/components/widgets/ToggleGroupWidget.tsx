"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { toggleEntity } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";

interface ToggleGroupWidgetProps {
  config: { entities: string[] };
  entities: EntityInfo[];
  onRefresh?: () => void;
}

function ToggleRow({
  entity,
  onRefresh,
}: {
  entity: EntityInfo;
  onRefresh?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [optimisticOn, setOptimisticOn] = useState<boolean | null>(null);

  const realIsOn =
    entity.state === "on" ||
    entity.state === "open" ||
    entity.state === "active";

  const isOn = optimisticOn !== null ? optimisticOn : realIsOn;

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    setOptimisticOn(!isOn);
    try {
      await toggleEntity(entity.entity_id);
      setTimeout(() => onRefresh?.(), 1500);
    } catch {
      setOptimisticOn(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 cursor-pointer hover:bg-hover transition-colors shadow-2xs"
      onClick={handleToggle}
    >
      <span className="text-sm font-semibold text-foreground truncate">
        {entity.friendly_name}
      </span>
      <button
        disabled={busy}
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          busy && "opacity-50",
          isOn ? "bg-emerald-500/25 border border-emerald-500/30" : "bg-elevated border border-border",
        )}
        aria-label={isOn ? "Turn off" : "Turn on"}
      >
        <span
          className={cn(
            "absolute top-0.5 h-4 w-4 rounded-full transition-all",
            isOn ? "left-[18px] bg-emerald-500" : "left-0.5 bg-muted-taupe",
          )}
        />
      </button>
    </div>
  );
}

export default function ToggleGroupWidget({
  config,
  entities,
  onRefresh,
}: ToggleGroupWidgetProps) {
  const items = config.entities
    .map((eid) => entities.find((e) => e.entity_id === eid))
    .filter(Boolean) as EntityInfo[];

  if (items.length === 0) {
    return (
      <p className="text-xs text-subtle-taupe">No matching entities found.</p>
    );
  }

  return (
    <div className="space-y-2">
      {items.map((entity) => (
        <ToggleRow key={entity.entity_id} entity={entity} onRefresh={onRefresh} />
      ))}
    </div>
  );
}
