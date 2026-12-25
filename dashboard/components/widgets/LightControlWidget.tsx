"use client";

import { brightnessValue, percentOf } from "@/lib/brightness";
import { Slider } from "@/components/ui/Slider";
import { Switch } from "@/components/ui/Switch";
import { useState, useEffect, useRef, useCallback } from "react";
import { cn } from "@/lib/utils";
import { setLightState } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";

interface LightControlWidgetProps {
  config: { entities: string[] };
  entities: EntityInfo[];
  onRefresh?: () => void;
}

const PRESET_COLORS: [number, number, number][] = [
  [255, 180, 107],
  [255, 220, 160],
  [255, 255, 255],
  [200, 220, 255],
  [255, 100, 100],
  [100, 255, 100],
  [100, 150, 255],
  [200, 100, 255],
];

function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function LightRow({
  entity,
  onRefresh,
}: {
  entity: EntityInfo;
  onRefresh?: () => void;
}) {
  const isOn = entity.state === "on";
  const currentBrightness = entity.brightness != null ? percentOf(entity) : 0;
  const [brightness, setBrightness] = useState(isOn ? currentBrightness : 0);
  const [activeColor, setActiveColor] = useState<[number, number, number] | null>(
    entity.rgb_color ?? null,
  );
  const [showColors, setShowColors] = useState(false);
  const [busy, setBusy] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevStateRef = useRef(entity.state);
  const supportsColor = entity.supported_color_modes?.some((m) =>
    ["rgb", "rgbw", "rgbww", "hs", "xy"].includes(m),
  );

  useEffect(() => {
    if (entity.state !== prevStateRef.current) {
      prevStateRef.current = entity.state;
      const newBrt = entity.state === "on" && entity.brightness != null
        ? percentOf(entity)
        : entity.state === "on" ? 100 : 0;
      setBrightness(newBrt);
      if (entity.rgb_color) setActiveColor(entity.rgb_color);
    }
  }, [entity.state, entity.brightness, entity.rgb_color]);

  const sendBrightness = useCallback(
    (pct: number) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(async () => {
        setBusy(true);
        try {
          await setLightState(entity.entity_id, {
            brightness: brightnessValue(entity, pct),
          });
          setTimeout(() => onRefresh?.(), 800);
        } catch { /* ignore */ }
        finally { setBusy(false); }
      }, 200);
    },
    [entity, onRefresh],
  );

  const handleBrightnessChange = (val: number) => {
    setBrightness(val);
    sendBrightness(val);
  };

  const handleColorSelect = async (color: [number, number, number]) => {
    setActiveColor(color);
    setBusy(true);
    try {
      await setLightState(entity.entity_id, { rgb_color: color, brightness: brightnessValue(entity, brightness || 50) });
      setTimeout(() => onRefresh?.(), 800);
    } catch { /* ignore */ }
    finally { setBusy(false); }
  };

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { toggleEntity } = await import("@/lib/api");
      await toggleEntity(entity.entity_id);
      setBrightness(isOn ? 0 : (currentBrightness || 100));
      setTimeout(() => onRefresh?.(), 800);
    } catch { /* ignore */ }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[15px] font-semibold">{entity.friendly_name}</span>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[13px] tabular-nums text-ink-muted">{brightness}%</span>
          <Switch checked={isOn} onChange={handleToggle} label={entity.friendly_name} disabled={busy} />
        </div>
      </div>

      <Slider
        value={brightness}
        onChange={handleBrightnessChange}
        label={`${entity.friendly_name} brightness`}
        disabled={busy}
        style={activeColor ? ({ "--hb-fill": rgbToHex(...activeColor) } as React.CSSProperties) : undefined}
      />

      {supportsColor && (
        <div>
          <button type="button" aria-expanded={showColors} onClick={() => setShowColors(!showColors)} className="btn-quiet !px-3">
            {showColors ? "Hide colours" : "Colour"}
          </button>
          {showColors && (
            <div className="mt-1 flex flex-wrap gap-2">
              {PRESET_COLORS.map((color) => {
                const selected = activeColor?.join() === color.join();
                return (
                  <button
                    key={color.join(",")}
                    type="button"
                    aria-label={`Colour ${rgbToHex(...color)}`}
                    aria-pressed={selected}
                    onClick={() => handleColorSelect(color)}
                    disabled={busy}
                    className={cn("h-11 w-11 rounded-full border-4", selected ? "border-tint" : "border-transparent")}
                    style={{ backgroundColor: rgbToHex(...color) }}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function LightControlWidget({
  config,
  entities,
  onRefresh,
}: LightControlWidgetProps) {
  const items = config.entities
    .map((eid) => entities.find((e) => e.entity_id === eid))
    .filter(Boolean) as EntityInfo[];

  if (items.length === 0) {
    return <p className="text-[13px] text-ink-muted">No lights found.</p>;
  }

  return (
    <div className="space-y-4">
      {items.map((entity) => (
        <LightRow key={entity.entity_id} entity={entity} onRefresh={onRefresh} />
      ))}
    </div>
  );
}
