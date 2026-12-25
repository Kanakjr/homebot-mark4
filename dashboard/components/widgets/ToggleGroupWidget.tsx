"use client";

import { Switch } from "@/components/ui/Switch";
import { useState } from "react";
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
    <div className="flex min-h-11 items-center justify-between gap-3">
      <span className="min-w-0 truncate text-[15px] font-semibold">{entity.friendly_name}</span>
      <Switch checked={isOn} onChange={handleToggle} label={entity.friendly_name} disabled={busy} />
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
      <p className="text-[13px] text-ink-muted">No matching entities found.</p>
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
