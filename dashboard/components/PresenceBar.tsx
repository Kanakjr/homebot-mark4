"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { toggleEntity, setLightState } from "@/lib/api";
import type { EntityInfo, EntitiesResponse } from "@/lib/types";
import { dimmableIds, type HomePlug } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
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
  const lightIds = dimmableIds(home, entities.map((e) => e.entity_id));
  const onLightsCount = entities.filter((e) => lightIds.includes(e.entity_id) && e.state === "on").length;

  const handleToggleAllLights = async () => {
    if (toggling["lights"]) return;
    setToggling((prev) => ({ ...prev, lights: true }));
    try {
      const nextState = onLightsCount > 0 ? "off" : "on";
      await Promise.allSettled(
        lightIds.map((id) =>
          setLightState(id, {
            state: nextState,
            brightness: nextState === "on" ? 204 : 0,
          })
        )
      );
      setTimeout(() => onRefresh?.(), 400);
    } catch (err) {
      console.error("Failed to toggle lights summary:", err);
    } finally {
      setTimeout(() => setToggling((prev) => ({ ...prev, lights: false })), 350);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 pb-1 select-none">
      {/* 1. Owner Presence Chip */}
      {sensors.presence && (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium shrink-0 shadow-xs border transition-all",
            isOwnerHome
              ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
              : "bg-card text-muted-taupe border-border"
          )}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              isOwnerHome ? "bg-emerald-500 animate-pulse" : "bg-neutral-500"
            )}
          />
          <span>Owner</span>
          <span className="text-[10px] opacity-75 font-mono">
            {ownerState === null ? "Unknown" : isOwnerHome ? "Home" : "Away"}
          </span>
        </div>
      )}

      {/* 2. Room Door Chip */}
      {sensors.door && (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium shrink-0 shadow-xs border transition-all",
            isDoorOpen
              ? "bg-amber-500/15 text-amber-500 border-amber-500/30"
              : "bg-card text-muted-taupe border-border"
          )}
        >
          <svg viewBox="0 0 16 16" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.4}>
            <rect x="3" y="2" width="10" height="12" rx="1" />
            <circle cx="10.5" cy="8" r="0.8" fill="currentColor" />
          </svg>
          <span>Room Door</span>
          <span className="text-[10px] font-mono opacity-80">
            {doorState === null ? "Unknown" : isDoorOpen ? "Open" : "Closed"}
          </span>
        </div>
      )}

      {/* 3. Motion Chip */}
      {sensors.motion && (
        <div
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium shrink-0 shadow-xs border transition-all",
            isMotionDetected
              ? "bg-sky-500/15 text-sky-400 border-sky-500/30"
              : "bg-card text-muted-taupe border-border"
          )}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              isMotionDetected ? "bg-sky-400 animate-ping" : "bg-neutral-500"
            )}
          />
          <span>Motion</span>
          <span className="text-[10px] font-mono opacity-80">
            {motionState === null ? "Unknown" : isMotionDetected ? "Active" : "Clear"}
          </span>
        </div>
      )}

      {/* 4. Plugs: the locked ones never go off */}
      {home.plugs.map((plug) => {
        const { state, watts } = readPlug(plug);
        return (
          <div
            key={plug.entity_id}
            className="flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium shrink-0 shadow-xs border bg-card text-foreground border-border"
            title={plug.protected ? "Protected plug: it always stays on" : undefined}
          >
            {plug.protected && <span className="text-[10px]">🔒</span>}
            <span>{plug.name}</span>
            <span className={cn("text-[10px] font-mono font-semibold", state === "on" ? "text-emerald-500" : "text-muted-taupe")}>
              {state === null ? "Unknown" : state.toUpperCase()}
              {state === "on" && watts > 0 ? ` · ${watts.toFixed(0)}W` : ""}
            </span>
          </div>
        );
      })}

      {/* 5. Interactive Lights Summary Chip */}
      {lightIds.length > 0 && (
        <button
          onClick={handleToggleAllLights}
          disabled={toggling["lights"]}
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium shrink-0 shadow-xs border cursor-pointer transition-all active:scale-95",
            onLightsCount > 0
              ? "bg-amber-500/15 text-amber-500 border-amber-500/35 hover:bg-amber-500/25"
              : "bg-card text-muted-taupe border-border hover:text-foreground hover:bg-elevated",
            toggling["lights"] && "opacity-50"
          )}
          title="Click to toggle all room lights"
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full transition-colors",
              onLightsCount > 0 ? "bg-amber-500 animate-pulse" : "bg-neutral-500"
            )}
          />
          <span>Lights</span>
          <span className="text-[10px] font-mono opacity-85">
            {onLightsCount > 0 ? `${onLightsCount} On` : "All Off"}
          </span>
        </button>
      )}
    </div>
  );
}
