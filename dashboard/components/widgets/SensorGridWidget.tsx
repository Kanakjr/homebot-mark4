"use client";

import type { EntityInfo } from "@/lib/types";

interface SensorGridWidgetProps {
  config: { entities: string[] };
  entities: EntityInfo[];
}

export default function SensorGridWidget({ config, entities }: SensorGridWidgetProps) {
  const items = config.entities
    .map((eid) => entities.find((e) => e.entity_id === eid))
    .filter(Boolean) as EntityInfo[];

  if (items.length === 0) {
    return <p className="text-xs text-subtle-taupe">No sensors found.</p>;
  }

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((s) => (
        <div
          key={s.entity_id}
          className="rounded-xl border border-border bg-elevated/50 p-3"
        >
          <p className="text-xs text-subtle-taupe font-medium truncate">
            {s.friendly_name}
          </p>
          <p className="mt-1 text-base font-bold font-mono text-foreground">{s.state}</p>
        </div>
      ))}
    </div>
  );
}
