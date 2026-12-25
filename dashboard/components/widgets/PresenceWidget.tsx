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
        "flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors",
        isHome
          ? "bg-ok/10 text-ok font-semibold"
          : "bg-track text-ink-muted",
      )}
    >
      <span
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          isHome ? "bg-ok" : "bg-ink-muted",
        )}
      />
      <span className="truncate">{name}</span>
      <span className={cn("text-[13px] font-medium", isHome ? "text-ok" : "text-ink-muted")}>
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
    return <p className="text-[13px] text-ink-muted">No presence entities found.</p>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((entity) => (
        <PresencePill key={entity.entity_id} entity={entity} />
      ))}
    </div>
  );
}
