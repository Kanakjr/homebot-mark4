"use client";

import { cn } from "@/lib/utils";
import type { EntityInfo } from "@/lib/types";

interface PresenceWidgetProps {
  config: { entities: string[] };
  entities: EntityInfo[];
}

function PresencePill({ entity }: { entity: EntityInfo }) {
  const isHome = entity.state === "home";
  const name = entity.friendly_name || entity.entity_id.split(".").pop() || "";

  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
        isHome
          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 font-semibold"
          : "bg-elevated text-subtle-taupe border border-border",
      )}
    >
      <span
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          isHome ? "bg-emerald-500 animate-pulse" : "bg-muted-taupe",
        )}
      />
      <span className="truncate">{name}</span>
      <span className={cn("text-[10px] font-medium", isHome ? "text-emerald-600 dark:text-emerald-400" : "text-muted-taupe")}>
        {isHome ? "Home" : "Away"}
      </span>
    </div>
  );
}

export default function PresenceWidget({ config, entities }: PresenceWidgetProps) {
  const items = config.entities
    .map((eid) => entities.find((e) => e.entity_id === eid))
    .filter(Boolean) as EntityInfo[];

  if (items.length === 0) {
    return <p className="text-xs text-neutral-500">No presence entities found.</p>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((entity) => (
        <PresencePill key={entity.entity_id} entity={entity} />
      ))}
    </div>
  );
}
