"use client";

import { useState, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { toggleEntity } from "@/lib/api";
import { useHome } from "@/lib/hooks/useHome";
import { Icon, Switch, type IconName } from "@/components/ui";
import type { EntityInfo } from "@/lib/types";

const DOMAIN_ICONS: Record<string, IconName> = {
  light: "light",
  switch: "power",
  fan: "air",
  climate: "thermometer",
  sensor: "chart",
  binary_sensor: "target",
  media_player: "music",
  camera: "camera",
  automation: "routine",
  person: "person",
  weather: "sun",
};

const TOGGLEABLE_DOMAINS = new Set(["light", "switch", "fan", "automation"]);

function stateColor(state: string): string {
  switch (state) {
    case "on":
    case "playing":
    case "home":
      return "text-ok";
    case "off":
    case "not_home":
      return "text-ink-muted";
    case "unavailable":
    case "unknown":
      return "text-danger";
    default:
      return "text-ink";
  }
}

interface EntityCardProps {
  entity: EntityInfo;
  domain: string;
  className?: string;
  onToggled?: () => void;
}

export default function EntityCard({
  entity,
  domain,
  className,
  onToggled,
}: EntityCardProps) {
  const icon = DOMAIN_ICONS[domain] ?? "devices";
  // A protected plug must never go off. Until the home is known, no switch can be told apart from one.
  const { home } = useHome();
  const isProtected = domain === "switch" && home?.plugs.find((p) => p.entity_id === entity.entity_id)?.protected === true;
  const unknownPlug = domain === "switch" && !home;
  const toggleable = TOGGLEABLE_DOMAINS.has(domain) && entity.state !== "unavailable" && !isProtected;
  const canToggle = toggleable && !unknownPlug;
  const [optimisticOn, setOptimisticOn] = useState<boolean | null>(null);
  const prevStateRef = useRef(entity.state);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (entity.state !== prevStateRef.current) {
      prevStateRef.current = entity.state;
      setOptimisticOn(null);
    }
  }, [entity.state]);

  const isOn =
    optimisticOn !== null
      ? optimisticOn
      : entity.state === "on" || entity.state === "playing";

  const handleToggle = async () => {
    if (busy || !canToggle) return;
    setBusy(true);
    setOptimisticOn(!isOn);
    try {
      await toggleEntity(entity.entity_id);
      setTimeout(() => onToggled?.(), 1500);
    } catch {
      setOptimisticOn(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cn("tile flex min-h-[68px] min-w-0 items-center gap-3 !py-2.5", canToggle && "cursor-pointer", className)}
      onClick={canToggle ? handleToggle : undefined}
      title={isProtected ? "Protected plug: it always stays on" : entity.entity_id}
    >
      <Icon name={icon} size={20} className="text-ink-muted" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{entity.friendly_name}</p>
        <p className="truncate text-[13px] text-ink-muted">{isProtected ? "Protected" : entity.entity_id}</p>
      </div>

      {toggleable ? (
        // The row toggles too, so a tap on the switch must not count twice.
        <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
          <Switch checked={isOn} onChange={handleToggle} disabled={busy || unknownPlug} label={entity.friendly_name} />
        </span>
      ) : (
        <span className="flex max-w-[45%] shrink-0 items-center gap-1.5 text-sm font-semibold">
          {isProtected && <Icon name="lock" size={16} className="text-ink-muted" />}
          <span className={cn("truncate tabular-nums", stateColor(entity.state))}>{entity.state.replace(/_/g, " ")}</span>
        </span>
      )}
    </div>
  );
}
