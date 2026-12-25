"use client";

import { useState } from "react";
import { toggleEntity, executeEntityAction } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { HomeSensors } from "@/lib/home";
import { numericState } from "@/lib/readings";
import { Card, CardTitle, Segmented, Switch } from "@/components/ui";

interface ClimatePurifierCardProps {
  purifier: string;
  sensors: HomeSensors;
  className?: string;
  entities: EntityInfo[];
  onRefresh?: () => void;
}

const MODES = [
  { value: "auto", label: "Auto" },
  { value: "silent", label: "Silent" },
  { value: "favorite", label: "Favorite" },
  { value: "turbo", label: "Max" },
];

// 270 degrees of a circle of radius 52, open at the bottom.
const RADIUS = 52;
const ARC = 2 * Math.PI * RADIUS * 0.75;

export default function ClimatePurifierCard({
  purifier,
  sensors,
  className,
  entities,
  onRefresh,
}: ClimatePurifierCardProps) {
  const [toggling, setToggling] = useState(false);
  const [modeChanging, setModeChanging] = useState(false);

  const fanEntity = entities.find((e) => e.entity_id === purifier);
  const pm25Entity = entities.find((e) => e.entity_id === sensors.air_dust);
  const tempEntity = entities.find((e) => e.entity_id === sensors.air_temperature);
  const humEntity = entities.find((e) => e.entity_id === sensors.air_humidity);

  const isOn = fanEntity ? fanEntity.state === "on" : false;
  const activeMode: string | null = fanEntity?.attributes?.mode?.toLowerCase() || null; // nothing is marked when it did not say
  const answering = fanEntity != null && fanEntity.state !== "unavailable";
  const filterLife: number | null = fanEntity?.attributes?.filter_life_remaining ?? null;

  const pm25Raw = numericState(pm25Entity);
  const tempRaw = numericState(tempEntity);
  const humRaw = numericState(humEntity);
  const pm25 = pm25Raw === null ? null : Math.round(pm25Raw);
  const temp = tempRaw === null ? null : Math.round(tempRaw);
  const hum = humRaw === null ? null : Math.round(humRaw);
  const quality = pm25 === null ? null : pm25 <= 15 ? "Good" : pm25 <= 35 ? "Moderate" : pm25 <= 75 ? "Unhealthy" : "Hazardous";

  const handleToggle = async () => {
    if (toggling) return;
    setToggling(true);
    try {
      await toggleEntity(purifier, isOn ? "turn_off" : "turn_on");
      setTimeout(() => onRefresh?.(), 500);
    } catch (err) {
      console.error("Purifier toggle error:", err);
    } finally {
      setTimeout(() => setToggling(false), 400);
    }
  };

  const handleModeClick = async (modeId: string) => {
    if (modeChanging) return;
    setModeChanging(true);
    try {
      await executeEntityAction(purifier, "set_mode", { mode: modeId });
      setTimeout(() => onRefresh?.(), 500);
    } catch (err) {
      console.error("Failed to set purifier mode:", err);
    } finally {
      setTimeout(() => setModeChanging(false), 350);
    }
  };

  const humShare = hum === null ? 0 : Math.min(100, Math.max(0, hum)) / 100;

  return (
    <Card tone="air" className={cn("@container col-span-12 flex flex-col gap-4 @2xl:col-span-12 @4xl:col-span-4", className)}>
      <CardTitle
        className="!mb-0"
        right={
          <div className="flex items-center gap-2 text-ink">
            <span className="font-semibold">{!answering ? "Not answering" : !isOn ? "Off" : (quality ?? "No reading")}</span>
            <Switch
              checked={isOn}
              onChange={handleToggle}
              disabled={toggling}
              label="Air purifier"
              className="[&>span]:ring-2 [&>span]:ring-white/70"
            />
          </div>
        }
      >
        Air purifier
      </CardTitle>

      <div className="my-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
        <div className="relative h-40 w-40 shrink-0">
          <svg viewBox="0 0 128 128" className="h-full w-full" aria-hidden="true">
            <g transform="rotate(135 64 64)" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round">
              <circle cx="64" cy="64" r={RADIUS} strokeOpacity="0.22" strokeDasharray={`${ARC} 999`} />
              {hum !== null && <circle cx="64" cy="64" r={RADIUS} strokeDasharray={`${ARC * humShare} 999`} />}
            </g>
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-[40px] font-bold leading-none tabular-nums">{temp === null ? "—" : `${temp}°`}</span>
            <span className="mt-1 text-[13px] text-ink-muted">{hum === null ? "No humidity" : `${hum}% humid`}</span>
          </div>
        </div>

        <dl className="min-w-[7rem] space-y-3">
          <div>
            <dt className="text-[13px] text-ink-muted">Fine dust</dt>
            <dd className="text-[17px] font-bold tabular-nums">
              {pm25 === null ? "No reading" : !isOn ? "—" : (
                <>
                  {pm25} <span className="text-[13px] font-normal text-ink-muted">µg/m³</span>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-[13px] text-ink-muted">Filter</dt>
            <dd className="text-[17px] font-bold tabular-nums">{filterLife == null ? "No reading" : `${filterLife}% left`}</dd>
          </div>
        </dl>
      </div>

      <Segmented
        label="Purifier mode"
        options={MODES}
        value={isOn ? activeMode : null}
        onChange={handleModeClick}
        disabled={!isOn || modeChanging}
        className="[&>*]:!px-1"
      />
    </Card>
  );
}
