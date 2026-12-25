"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { executeEntityAction, setLightState } from "@/lib/api";
import { brightnessValue } from "@/lib/brightness";
import type { EntityInfo, EntitiesResponse } from "@/lib/types";
import type { HomePlug } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import { Icon } from "@/components/ui/Icon";
import { knownState } from "@/lib/readings";

function flattenEntities(data: EntitiesResponse | null): EntityInfo[] {
  if (!data || !data.domains) return [];
  return Object.values(data.domains).flatMap((d) => d?.entities ?? []);
}

export default function PresenceBar({
  entitiesData,
  liveEntities,
  onRefresh,
}: {
  entitiesData?: EntitiesResponse | null;
  liveEntities?: EntityInfo[];
  onRefresh?: () => void;
}) {
  const { home } = useHome();
  const [toggling, setToggling] = useState<Record<string, boolean>>({});

  const entities = useMemo(() => {
    if (liveEntities && liveEntities.length > 0) return liveEntities;
    return flattenEntities(entitiesData ?? null);
  }, [entitiesData, liveEntities]);

  if (!home || !entities.length) return null;
  const { sensors } = home;

  // 1. Owner Presence
  const ownerEntity = entities.find((e) => e.entity_id === sensors.presence);
  const ownerState = knownState(ownerEntity, ["home", "not_home", "away"]);
  const isOwnerHome = ownerState === "home";

  // 2. Room Door
  const doorEntity = entities.find((e) => e.entity_id === sensors.door);
  const doorState = knownState(doorEntity, ["on", "off"]);
  const isDoorOpen = doorState === "on";

  // 3. Motion Sensor
  const motionEntity = entities.find((e) => e.entity_id === sensors.motion);
  const motionState = knownState(motionEntity, ["on", "off"]);
  const isMotionDetected = motionState === "on";

  // 4. Plugs that measure power
  const readPlug = (plug: HomePlug) => {
    const entity = entities.find((e) => e.entity_id === plug.entity_id);
    const power = entities.find((e) => e.entity_id === `sensor.${plug.entity_id.split(".")[1]}_power`);
    const state = entity?.attributes?.is_on === true ? "on" : knownState(entity, ["on", "off"]);
    const watts =
      power?.power ??
      (power?.state ? parseFloat(power.state) : (entity?.power ?? entity?.attributes?.power ?? entity?.attributes?.current_consumption ?? 0));
    return { state, watts };
  };

  // 5. Lights Summary
  const { lamps } = home;
  const byId = new Map(entities.map((e) => [e.entity_id, e]));
  const onLightsCount = lamps.filter((l) => byId.get(l.entity_id)?.state === "on").length;

  const handleToggleAllLights = async () => {
    if (toggling["lights"]) return;
    setToggling((prev) => ({ ...prev, lights: true }));
    try {
      const nextState = onLightsCount > 0 ? "off" : "on";
      await Promise.allSettled(
        lamps.map((lamp) =>
          lamp.dims
            ? setLightState(lamp.entity_id, {
                state: nextState,
                brightness: nextState === "on" ? brightnessValue(byId.get(lamp.entity_id), 80) : 0,
              })
            : executeEntityAction(lamp.entity_id, `turn_${nextState}`)
        )
      );
      setTimeout(() => onRefresh?.(), 400);
    } catch (err) {
      console.error("Failed to toggle lights summary:", err);
    } finally {
      setTimeout(() => setToggling((prev) => ({ ...prev, lights: false })), 350);
    }
  };

  const dot = (on: boolean, colour: string) => <span className={cn("h-2 w-2 rounded-full", on ? colour : "bg-muted-taupe/50")} />;

  return (
    <div className="flex flex-wrap items-center gap-2 pb-1 select-none">
      {/* 1. Owner Presence Chip */}
      {sensors.presence && (
        <div className="chip">
          {dot(isOwnerHome, "bg-ok")}
          <span>Owner</span>
          <span className="font-normal text-ink-muted">{ownerState === null ? "Unknown" : isOwnerHome ? "Home" : "Away"}</span>
        </div>
      )}

      {/* 2. Room Door Chip */}
      {sensors.door && (
        <div className="chip">
          <Icon name="door" size={16} className={isDoorOpen ? "text-warn" : "text-ink-muted"} />
          <span>Room door</span>
          <span className={cn("font-normal", isDoorOpen ? "text-warn" : "text-ink-muted")}>
            {doorState === null ? "Unknown" : isDoorOpen ? "Open" : "Closed"}
          </span>
        </div>
      )}

      {/* 3. Motion Chip */}
      {sensors.motion && (
        <div className="chip">
          {dot(isMotionDetected, "bg-tint")}
          <span>Motion</span>
          <span className="font-normal text-ink-muted">{motionState === null ? "Unknown" : isMotionDetected ? "Active" : "Clear"}</span>
        </div>
      )}

      {/* 4. Plugs: the locked ones never go off */}
      {home.plugs.map((plug) => {
        const { state, watts } = readPlug(plug);
        return (
          <div key={plug.entity_id} className="chip" title={plug.protected ? "Protected plug: it always stays on" : undefined}>
            {plug.protected && <Icon name="lock" size={14} className="text-ink-muted" />}
            <span>{plug.name}</span>
            <span className={cn("font-normal tabular-nums", state === "on" ? "text-ok" : "text-ink-muted")}>
              {state === null ? "Unknown" : state === "on" ? "On" : "Off"}
              {state === "on" && watts > 0 ? ` · ${watts.toFixed(0)} W` : ""}
            </span>
          </div>
        );
      })}

      {/* 5. Interactive Lights Summary Chip */}
      {lamps.length > 0 && (
        <button
          onClick={handleToggleAllLights}
          disabled={toggling["lights"]}
          className="chip !min-h-11 cursor-pointer disabled:opacity-50"
          title="Click to toggle all room lights"
        >
          {dot(onLightsCount > 0, "bg-[var(--hb-now-bottom)]")}
          <span>Lights</span>
          <span className="font-normal text-ink-muted">{onLightsCount > 0 ? `${onLightsCount} on` : "All off"}</span>
        </button>
      )}
    </div>
  );
}
