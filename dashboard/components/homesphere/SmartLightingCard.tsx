"use client";

import { useState, useRef, useEffect } from "react";
import { setLightState, executeEntityAction } from "@/lib/api";
import { brightnessValue, percentOf } from "@/lib/brightness";
import { choiceForRoom } from "@/lib/colours";
import { dimmableIds, lampName, type HomeLamp, type HomeLayout } from "@/lib/home";
import type { ColourChoice, EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Card, CardTitle, Icon, Slider, Switch } from "@/components/ui";

interface SmartLightingCardProps {
  home: HomeLayout;
  className?: string;
  entities: EntityInfo[];
  onRefresh?: () => void;
}

interface LightingPreset {
  id: string;
  label: string;
  sublabel: string;
  /** what the dot shows: the colour the lamps are asked for */
  swatch: string;
  kelvin?: number;
  rgb?: [number, number, number];
}

const LIGHTING_PRESETS: LightingPreset[] = [
  { id: "candle", label: "Candle", sublabel: "2200K", swatch: "#f0a55c", kelvin: 2200 },
  { id: "warm", label: "Warm", sublabel: "2700K", swatch: "#f5c383", kelvin: 2700 },
  { id: "read", label: "Read", sublabel: "4000K", swatch: "#f8dfbb", kelvin: 4000 },
  { id: "daylight", label: "Daylight", sublabel: "6500K", swatch: "#dce4f6", kelvin: 6500 },
  { id: "cyber", label: "Violet", sublabel: "colour", swatch: "rgb(180 50 255)", rgb: [180, 50, 255] },
];

/** Whether the lamp said how bright it is; without that no number is shown. */
const saidBrightness = (entity?: EntityInfo) => typeof (entity?.brightness ?? entity?.attributes?.brightness) === "number";

function getBrightnessPct(entity?: EntityInfo): number {
  return entity?.state === "on" ? percentOf(entity) : 0;
}

/** One lamp: its button, its name, and a tall slider when it dims or a switch when it does not. */
function LampRow({
  lamp,
  isOn,
  pct,
  said,
  onToggle,
  onChange,
}: {
  lamp: HomeLamp;
  isOn: boolean;
  pct: number;
  said: boolean;
  onToggle: () => void;
  onChange: (pct: number) => void;
}) {
  const name = lampName(lamp);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={isOn}
        aria-label={`Turn ${isOn ? "off" : "on"} ${name}`}
        title={`Turn ${isOn ? "off" : "on"} ${name}`}
        className={cn(
          "flex h-12 w-12 shrink-0 items-center justify-center rounded-tile",
          isOn ? "bg-[var(--hb-fill)] text-[var(--hb-handle)] shadow-soft dark:text-canvas" : "bg-track text-ink-muted",
        )}
      >
        <Icon name={lamp.dims ? "light" : "power"} size={22} />
      </button>
      <div className={cn("min-w-0", lamp.dims ? "w-[7rem]" : "flex-1")}>
        <p className="truncate text-[15px] font-semibold leading-tight">{name}</p>
        <p className="text-[13px] tabular-nums text-ink-muted">{!isOn ? "Off" : lamp.dims && said ? `${pct}%` : "On"}</p>
      </div>
      {lamp.dims ? (
        <Slider value={isOn ? pct : 0} onChange={onChange} label={`${name} brightness`} className="min-w-0 flex-1" />
      ) : (
        <Switch checked={isOn} onChange={onToggle} label={name} />
      )}
    </div>
  );
}

export default function SmartLightingCard({
  home,
  className,
  entities,
  onRefresh,
}: SmartLightingCardProps) {
  const { lamps } = home;
  const dimming = lamps.filter((l) => l.dims);
  const switched = lamps.filter((l) => !l.dims);
  const lightIds = dimmableIds(home, entities.map((e) => e.entity_id));
  const byId = new Map(entities.map((e) => [e.entity_id, e]));
  const isOn = (lamp: HomeLamp) => byId.get(lamp.entity_id)?.state === "on";

  // Local values for instant feedback; the lamp's own state replaces them whenever it changes.
  const [local, setLocal] = useState<Record<string, number>>({});
  const pct = (lamp: HomeLamp) => local[lamp.entity_id] ?? getBrightnessPct(byId.get(lamp.entity_id));
  const setAll = (value: (lamp: HomeLamp) => number) =>
    setLocal((old) => ({ ...old, ...Object.fromEntries(dimming.map((l) => [l.entity_id, value(l)])) }));
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const seen = useRef<Record<string, string>>({});
  useEffect(() => {
    const changed: Record<string, number> = {};
    for (const lamp of dimming) {
      const entity = byId.get(lamp.entity_id);
      if (!entity) continue;
      const now = `${entity.state}/${entity.brightness}/${entity.attributes?.brightness}`;
      if (seen.current[lamp.entity_id] === now) continue;
      seen.current[lamp.entity_id] = now;
      changed[lamp.entity_id] = getBrightnessPct(entity);
    }
    if (Object.keys(changed).length > 0) setLocal((old) => ({ ...old, ...changed }));
  });

  const onDimming = dimming.filter(isOn);
  const onCount = lamps.filter(isOn).length;
  const anyLightOn = onCount > 0;

  // Master brightness calculation (average of active dimmable lights or last set)
  const masterBrightness = Math.round(
    onDimming.length > 0
      ? onDimming.reduce((sum, l) => sum + pct(l), 0) / onDimming.length
      : Math.max(...dimming.map(pct), 80)
  );

  const handleChange = (lamp: HomeLamp, newVal: number) => {
    const id = lamp.entity_id;
    setLocal((old) => ({ ...old, [id]: newVal }));
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(async () => {
      try {
        await setLightState(id, newVal === 0 ? { state: "off" } : { state: "on", brightness: brightnessValue(byId.get(id), newVal) });
        onRefresh?.();
      } catch (err) {
        console.error("Light change error:", err);
      }
    }, 180));
  };

  const handleToggle = async (lamp: HomeLamp) => {
    try {
      const next = isOn(lamp) ? "off" : "on";
      if (lamp.dims) {
        const full = lamp.role === "main_light" ? 100 : 80;
        await setLightState(lamp.entity_id, { state: next, brightness: next === "on" ? brightnessValue(byId.get(lamp.entity_id), full) : 0 });
        setLocal((old) => ({ ...old, [lamp.entity_id]: next === "on" ? full : 0 }));
      } else {
        await executeEntityAction(lamp.entity_id, `turn_${next}`);
      }
      onRefresh?.();
    } catch (err) {
      console.error("Toggle lamp error:", err);
    }
  };

  const handleAll = async (next: "on" | "off") => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      setAll(() => (next === "on" ? 80 : 0));
      await Promise.allSettled([
        ...lightIds.map((id) => setLightState(id, next === "on" ? { state: "on", brightness: brightnessValue(byId.get(id), 80) } : { state: "off" })),
        ...switched.map((l) => executeEntityAction(l.entity_id, `turn_${next}`)),
      ]);
      setTimeout(() => onRefresh?.(), 400);
    } finally {
      setTimeout(() => setIsProcessing(false), 300);
    }
  };

  const handleMasterToggle = async () => {
    await handleAll(anyLightOn ? "off" : "on");
  };

  const handleMasterStep = async (delta: number) => {
    const nextVal = Math.min(100, Math.max(0, masterBrightness + delta));
    setAll(() => nextVal);
    try {
      await Promise.allSettled(
        lightIds.map((id) =>
          nextVal === 0
            ? setLightState(id, { state: "off" })
            : setLightState(id, { state: "on", brightness: brightnessValue(byId.get(id), nextVal) })
        )
      );
      onRefresh?.();
    } catch (err) {
      console.error("Master step error:", err);
    }
  };

  // Mood / Color Temp Preset Handler
  const handleSelectPreset = async (preset: LightingPreset) => {
    try {
      if (preset.kelvin) {
        await Promise.allSettled(
          lightIds.map((id) =>
            setLightState(id, {
              state: "on",
              color_temp_kelvin: preset.kelvin,
            })
          )
        );
      } else if (preset.rgb) {
        await Promise.allSettled(
          lightIds.map((id) =>
            setLightState(id, {
              state: "on",
              rgb_color: preset.rgb,
            })
          )
        );
      }
      onRefresh?.();
    } catch (err) {
      console.error("Lighting preset error:", err);
    }
  };

  // A colour is marked only when the lamps that are on really show it.
  const choices: ColourChoice[] = LIGHTING_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.label,
    kind: preset.rgb ? "colour" : "white",
    lamps: dimming.map((l) => ({ entity_id: l.entity_id, swatch: preset.swatch, kelvin: preset.kelvin, rgb: preset.rgb })),
  }));
  const shownPreset = choiceForRoom(Object.fromEntries(dimming.map((l) => [l.entity_id, byId.get(l.entity_id)])), choices);

  const displayPct = !anyLightOn ? 0 : dimming.length > 0 ? masterBrightness : 100;
  const masterSaid = onDimming.length > 0 && onDimming.every((l) => saidBrightness(byId.get(l.entity_id)));
  const summary = !anyLightOn ? "All off" : masterSaid ? `${onCount} on · ${displayPct}%` : `${onCount} on`;

  return (
    <Card tone="lights" className={cn("@container col-span-12 flex flex-col gap-4 @2xl:col-span-6 @4xl:col-span-4", className)}>
      <CardTitle
        href="/lights"
        className="!mb-0"
        right={
          <div className="flex gap-1.5">
            <button type="button" onClick={() => handleAll("on")} disabled={isProcessing} aria-label="All lights on" className="btn !px-3 !text-ink">
              All on
            </button>
            <button type="button" onClick={() => handleAll("off")} disabled={isProcessing} aria-label="All lights off" className="btn !px-3 !text-ink">
              All off
            </button>
          </div>
        }
      >
        Lights
      </CardTitle>

      <div className="flex flex-col gap-3">
        {lamps.map((lamp) => (
          <LampRow
            key={lamp.entity_id}
            lamp={lamp}
            isOn={isOn(lamp)}
            pct={pct(lamp)}
            said={local[lamp.entity_id] !== undefined && saidBrightness(byId.get(lamp.entity_id))}
            onToggle={() => handleToggle(lamp)}
            onChange={(value) => handleChange(lamp, value)}
          />
        ))}
      </div>

      {/* Every lamp at once: one switch, and ten per cent steps for those that dim */}
      <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="min-w-0 flex-1 text-[13px] tabular-nums text-ink-muted">{summary}</p>
        {dimming.length > 0 && (
          <>
            <button type="button" onClick={() => handleMasterStep(-10)} aria-label="All lamps 10% dimmer" className="btn !px-0 text-xl">
              −
            </button>
            <button type="button" onClick={() => handleMasterStep(10)} aria-label="All lamps 10% brighter" className="btn !px-0 text-xl">
              +
            </button>
          </>
        )}
        <Switch checked={anyLightOn} onChange={handleMasterToggle} label="All lights" />
      </div>

      {dimming.length > 0 && (
        <div role="group" aria-label="Colour for the dimmable lamps" className="grid grid-cols-5 gap-1">
          {LIGHTING_PRESETS.map((preset) => {
            const isActive = shownPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                aria-pressed={isActive}
                title={`${preset.label} (${preset.sublabel})`}
                className={cn(
                  "flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-tile",
                  isActive && "bg-track",
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-8 w-8 rounded-full shadow-soft ring-1 ring-inset ring-black/10"
                  style={{ background: `radial-gradient(circle at 34% 28%, rgb(255 255 255 / 0.8), rgb(255 255 255 / 0) 50%), ${preset.swatch}` }}
                />
                <span className={cn("max-w-full truncate text-[13px]", isActive ? "font-bold" : "text-ink-muted")}>{preset.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}
