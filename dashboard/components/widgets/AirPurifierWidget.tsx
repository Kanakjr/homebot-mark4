"use client";

import { Switch } from "@/components/ui/Switch";
import { numericState } from "@/lib/readings";
import { useState, useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { toggleEntity, setClimateState } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";

interface AirPurifierWidgetProps {
  config: {
    fan_entity: string;
    pm25_entity: string;
    temperature_entity: string;
    humidity_entity: string;
    filter_life_entity: string;
    motor_speed_entity: string;
    climate_entity?: string;
  };
  entities: EntityInfo[];
  onRefresh?: () => void;
}

function AqiLevel(pm25: number): { label: string; color: string } {
  if (pm25 <= 12) return { label: "Good", color: "text-ok" };
  if (pm25 <= 35) return { label: "Fair", color: "text-warn" };
  if (pm25 <= 55) return { label: "Moderate", color: "text-warn" };
  if (pm25 <= 150) return { label: "Poor", color: "text-danger" };
  return { label: "Hazardous", color: "text-danger" };
}

function CircularGauge({
  value,
  max,
  unit,
  label,
  color,
}: {
  value: number | null;
  max: number;
  unit: string;
  label: string;
  color: string;
}) {
  const pct = Math.min((value ?? 0) / max, 1);
  const circumference = 2 * Math.PI * 28;
  const offset = circumference * (1 - pct);

  return (
    <div className="flex flex-col items-center">
      <div className="relative h-16 w-16">
        <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
          <circle cx="32" cy="32" r="28" fill="none" stroke="var(--hb-track)" strokeWidth="4" />
          <motion.circle
            cx="32" cy="32" r="28" fill="none"
            stroke={color}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 0.8, ease: "easeOut" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-sm font-bold tabular-nums">{value ?? "—"}</span>
          <span className="text-[13px] leading-none text-ink-muted">{unit}</span>
        </div>
      </div>
      <span className="mt-1 text-[13px] text-ink-muted">{label}</span>
    </div>
  );
}

export default function AirPurifierWidget({
  config,
  entities,
  onRefresh,
}: AirPurifierWidgetProps) {
  const find = (eid: string) => entities.find((e) => e.entity_id === eid);
  const num = (eid: string) => {
    const v = parseFloat(find(eid)?.state ?? "");
    return isNaN(v) ? 0 : v;
  };

  const fanEntity = find(config.fan_entity);
  const climateEntity = config.climate_entity ? find(config.climate_entity) : null;
  const isOn = fanEntity?.state === "on";
  const pm25 = num(config.pm25_entity);
  const temp = numericState(find(config.temperature_entity));
  const humidity = numericState(find(config.humidity_entity));
  const hasPm25 = numericState(find(config.pm25_entity)) !== null;
  const filterLife = num(config.filter_life_entity);
  const motorSpeed = num(config.motor_speed_entity);
  const aqi = hasPm25 ? AqiLevel(pm25) : { label: "No reading", color: "text-ink-muted" };

  const presetModes = climateEntity?.preset_modes ?? [];
  const currentPreset = climateEntity?.preset_mode ?? null;
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const prevPresetRef = useRef(currentPreset);

  useEffect(() => {
    if (currentPreset !== prevPresetRef.current) {
      prevPresetRef.current = currentPreset;
      setActivePreset(currentPreset);
    }
  }, [currentPreset]);

  useEffect(() => {
    if (activePreset === null && currentPreset) setActivePreset(currentPreset);
  }, [activePreset, currentPreset]);

  const handleToggle = async () => {
    setBusy(true);
    try {
      await toggleEntity(config.fan_entity, isOn ? "turn_off" : "turn_on");
      setTimeout(() => onRefresh?.(), 1000);
    } catch { /* ignore */ }
    finally { setBusy(false); }
  };

  const handlePreset = async (mode: string) => {
    if (!config.climate_entity) return;
    setActivePreset(mode);
    setBusy(true);
    try {
      if (!isOn) {
        await toggleEntity(config.fan_entity, "turn_on");
        await new Promise((r) => setTimeout(r, 500));
      }
      await setClimateState(config.climate_entity, { preset_mode: mode });
      setTimeout(() => onRefresh?.(), 1000);
    } catch { setActivePreset(currentPreset); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[15px] font-semibold">{fanEntity?.friendly_name ?? "Air purifier"}</span>
        <Switch checked={isOn} onChange={handleToggle} label={fanEntity?.friendly_name ?? "Air purifier"} disabled={busy} />
      </div>

      {/* Main readings */}
      <div className="flex items-center justify-around">
        <div className="text-center">
          <p className={cn("text-3xl font-bold tabular-nums", aqi.color)}>{hasPm25 ? pm25 : "—"}</p>
          <p className="text-[13px] text-ink-muted">PM2.5 µg/m³</p>
          <p className={cn("text-[13px] font-medium", aqi.color)}>{aqi.label}</p>
        </div>
        <CircularGauge value={temp === null ? null : Math.round(temp)} max={50} unit="°C" label="Temperature" color="var(--hb-now-bottom)" />
        <CircularGauge value={humidity === null ? null : Math.round(humidity)} max={100} unit="%" label="Humidity" color="var(--hb-accent)" />
      </div>

      {/* Filter + Motor */}
      <div className="grid grid-cols-2 gap-2">
        <div className="tile">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[13px] text-ink-muted">Filter</span>
            <span className={cn("text-[13px] font-semibold tabular-nums", filterLife > 20 ? "text-ink" : "text-warn")}>{filterLife}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-track">
            <div className={cn("h-full rounded-full", filterLife > 20 ? "bg-grad-bars" : "bg-grad-now")} style={{ width: `${filterLife}%` }} />
          </div>
        </div>
        <div className="tile">
          <span className="text-[13px] text-ink-muted">Motor</span>
          <p className="text-[13px] font-semibold tabular-nums">{motorSpeed} rpm</p>
        </div>
      </div>

      {/* Preset modes */}
      {presetModes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {presetModes.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={activePreset === mode}
              onClick={() => handlePreset(mode)}
              disabled={busy}
              className={activePreset === mode ? "btn-main" : "btn"}
            >
              {mode.charAt(0).toUpperCase() + mode.slice(1)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
