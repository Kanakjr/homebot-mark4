"use client";

import { Switch } from "@/components/ui/Switch";
import { useState, useEffect, useRef } from "react";
import { setClimateState, toggleEntity } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";

interface ClimateControlWidgetProps {
  config: { entity_id: string };
  entities: EntityInfo[];
  onRefresh?: () => void;
}

export default function ClimateControlWidget({
  config,
  entities,
  onRefresh,
}: ClimateControlWidgetProps) {
  const entity = entities.find((e) => e.entity_id === config.entity_id);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const prevPresetRef = useRef(entity?.preset_mode);

  const isOn = entity?.state !== "off" && entity?.state !== "unavailable";
  const presetModes = entity?.preset_modes ?? [];
  const currentPreset = entity?.preset_mode ?? null;

  useEffect(() => {
    if (entity?.preset_mode !== prevPresetRef.current) {
      prevPresetRef.current = entity?.preset_mode;
      setActivePreset(entity?.preset_mode ?? null);
    }
  }, [entity?.preset_mode]);

  useEffect(() => {
    if (activePreset === null && currentPreset) {
      setActivePreset(currentPreset);
    }
  }, [activePreset, currentPreset]);

  const handleToggle = async () => {
    setBusy(true);
    try {
      await toggleEntity(config.entity_id, isOn ? "turn_off" : "turn_on");
      setTimeout(() => onRefresh?.(), 1000);
    } catch { /* ignore */ }
    finally { setBusy(false); }
  };

  const handlePresetChange = async (mode: string) => {
    setActivePreset(mode);
    setBusy(true);
    try {
      if (!isOn) {
        await toggleEntity(config.entity_id, "turn_on");
        await new Promise((r) => setTimeout(r, 500));
      }
      await setClimateState(config.entity_id, { preset_mode: mode });
      setTimeout(() => onRefresh?.(), 1000);
    } catch {
      setActivePreset(currentPreset);
    } finally {
      setBusy(false);
    }
  };

  if (!entity) {
    return <p className="text-[13px] text-ink-muted">Device not found.</p>;
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[15px] font-semibold">{entity.friendly_name}</span>
        <Switch checked={isOn} onChange={handleToggle} label={entity.friendly_name} disabled={busy} />
      </div>

      {presetModes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {presetModes.map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={activePreset === mode}
              onClick={() => handlePresetChange(mode)}
              disabled={busy}
              className={activePreset === mode ? "btn-main" : "btn"}
            >
              {mode.charAt(0).toUpperCase() + mode.slice(1)}
            </button>
          ))}
        </div>
      )}

      {entity.current_temperature != null && (
        <div className="tile flex items-center justify-between">
          <span className="text-[13px] text-ink-muted">Temperature now</span>
          <span className="text-[15px] font-semibold tabular-nums">{entity.current_temperature}&deg;C</span>
        </div>
      )}
    </div>
  );
}
