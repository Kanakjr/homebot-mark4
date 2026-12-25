"use client";

import { useState, useRef, useEffect } from "react";
import { setLightState, executeEntityAction } from "@/lib/api";
import { dimmableIds, lampName, type HomeLamp, type HomeLayout } from "@/lib/home";
import type { EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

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
  icon: string;
  kelvin?: number;
  rgb?: [number, number, number];
}

const LIGHTING_PRESETS: LightingPreset[] = [
  { id: "candle", label: "Candle", sublabel: "2200K", icon: "🕯️", kelvin: 2200 },
  { id: "warm", label: "Warm", sublabel: "2700K", icon: "🌙", kelvin: 2700 },
  { id: "read", label: "Read", sublabel: "4000K", icon: "📖", kelvin: 4000 },
  { id: "daylight", label: "Daylight", sublabel: "6500K", icon: "☀️", kelvin: 6500 },
  { id: "cyber", label: "Cyber", sublabel: "Violet", icon: "🔮", rgb: [180, 50, 255] },
];

function getBrightnessPct(entity?: EntityInfo): number {
  if (!entity || entity.state !== "on") return 0;
  const raw = entity.brightness ?? entity.attributes?.brightness;
  if (typeof raw === "number") {
    return raw > 100 ? Math.round((raw / 255) * 100) : Math.round(raw);
  }
  return 80;
}

/** One lamp: its name, a switch, and a brightness track when it dims. */
function LampTile({
  lamp,
  isOn,
  pct,
  onToggle,
  onChange,
}: {
  lamp: HomeLamp;
  isOn: boolean;
  pct: number;
  onToggle: () => void;
  onChange: (pct: number) => void;
}) {
  const name = lampName(lamp);
  return (
    <div className={cn("rounded-2xl bg-elevated/50 border border-border/70 hover:border-border transition-all", lamp.dims ? "p-2.5" : "px-2.5 py-2")}>
      <div className={cn("flex items-center justify-between gap-2", lamp.dims && "mb-1.5")}>
        <div className="flex items-center gap-2 min-w-0">
          <span className={cn("text-sm", isOn ? "text-amber-400 drop-shadow-sm" : "opacity-40")}>
            {!lamp.dims ? "🔌" : lamp.role === "bedside_light" ? "🛏️" : "💡"}
          </span>
          <div className="min-w-0">
            <span className="text-xs font-medium text-foreground block leading-tight truncate">{name}</span>
            <span className="text-[9px] font-mono text-muted-taupe hidden @md:block">{lamp.dims ? "Dimmable" : "On/Off only"}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-mono font-semibold text-foreground">
            {!isOn ? "OFF" : lamp.dims ? `${pct}%` : "ON"}
          </span>
          <button
            onClick={onToggle}
            className={cn(
              "w-9 h-5 rounded-full p-0.5 flex items-center transition-all cursor-pointer shadow-inner",
              isOn ? "bg-[#F27A24] justify-end" : "bg-neutral-800 justify-start border border-border"
            )}
            title={`Toggle ${name}`}
          >
            <div className="w-4 h-4 rounded-full bg-white shadow-xs" />
          </button>
        </div>
      </div>

      {lamp.dims && (
        <div className="relative w-full h-2 rounded-full bg-black/40 overflow-hidden cursor-pointer group/rail">
          <input
            type="range"
            min="0"
            max="100"
            value={pct}
            onChange={(e) => onChange(Number(e.target.value))}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            title={`${name} brightness: ${pct}%`}
          />
          <div
            className={cn(
              "h-full rounded-full transition-all duration-150",
              isOn ? "bg-gradient-to-r from-amber-400 to-[#F27A24]" : "bg-neutral-700"
            )}
            style={{ width: `${isOn ? pct : 0}%` }}
          />
        </div>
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
  const [activePreset, setActivePreset] = useState<string | null>("warm");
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
        await setLightState(id, newVal === 0 ? { state: "off" } : { state: "on", brightness: Math.round((newVal / 100) * 255) });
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
        await setLightState(lamp.entity_id, { state: next, brightness: next === "on" ? Math.round((full / 100) * 255) : 0 });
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
        ...lightIds.map((id) => setLightState(id, next === "on" ? { state: "on", brightness: 204 } : { state: "off" })),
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
    const rawBrt = Math.round((nextVal / 100) * 255);
    try {
      await Promise.allSettled(
        lightIds.map((id) =>
          nextVal === 0
            ? setLightState(id, { state: "off" })
            : setLightState(id, { state: "on", brightness: rawBrt })
        )
      );
      onRefresh?.();
    } catch (err) {
      console.error("Master step error:", err);
    }
  };

  // Mood / Color Temp Preset Handler
  const handleSelectPreset = async (preset: LightingPreset) => {
    setActivePreset(preset.id);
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

  // 270° Circular Arc Gauge Math for Master Dial
  const radius = 44;
  const strokeDash = 2 * Math.PI * radius * (270 / 360);
  const displayPct = !anyLightOn ? 0 : dimming.length > 0 ? masterBrightness : 100;
  const tiles = lamps.map((lamp) => (
    <LampTile
      key={lamp.entity_id}
      lamp={lamp}
      isOn={isOn(lamp)}
      pct={pct(lamp)}
      onToggle={() => handleToggle(lamp)}
      onChange={(value) => handleChange(lamp, value)}
    />
  ));
  const progressOffset = strokeDash * (1 - displayPct / 100);

  return (
    <div className={cn("@container col-span-12 md:col-span-6 xl:col-span-4 min-h-[320px] rounded-[28px] bg-card border border-border p-5 flex flex-col justify-between shadow-lg group hover:border-foreground/20 transition-all select-none overflow-hidden", className)}>
      {/* 1. Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#F27A24]/15 text-[#F27A24] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform shadow-xs">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4.5 h-4.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold text-foreground leading-tight truncate">Smart Lighting</h3>
              <span
                className={cn(
                  "text-[10px] font-mono px-2 py-0.5 rounded-full font-medium transition-colors shrink-0",
                  anyLightOn
                    ? "bg-[#F27A24]/15 text-[#F27A24] border border-[#F27A24]/30"
                    : "bg-elevated text-muted-taupe border border-border"
                )}
              >
                {anyLightOn ? `${onCount} ON` : "ALL OFF"}
              </span>
            </div>
            <p className="text-xs text-muted-taupe leading-tight mt-0.5 truncate">
              {`${home.room} Lighting Suite`}
            </p>
          </div>
        </div>

        {/* Master All On / All Off Group */}
        <div className="flex items-center p-0.5 rounded-full bg-elevated/90 border border-border/80 shadow-xs shrink-0">
          <button
            onClick={() => handleAll("on")}
            disabled={isProcessing}
            title="Turn on all room lights"
            className="px-2.5 py-1 rounded-full text-[11px] font-mono font-medium transition-all cursor-pointer hover:bg-[#F27A24] hover:text-white text-muted-taupe active:scale-95"
          >
            All On
          </button>
          <div className="w-[1px] h-3 bg-border/80 mx-0.5" />
          <button
            onClick={() => handleAll("off")}
            disabled={isProcessing}
            title="Turn off all room lights"
            className="px-2.5 py-1 rounded-full text-[11px] font-mono font-medium transition-all cursor-pointer hover:bg-rose-500/20 hover:text-rose-400 text-muted-taupe active:scale-95"
          >
            All Off
          </button>
        </div>
      </div>

      {/* 2. Responsive Content Body */}
      {/* --- A. Wide Container (> 420px): 2-Column Split Layout --- */}
      <div className="hidden @md:flex @md:flex-row @md:items-center @md:justify-between @md:gap-5 my-auto w-full">
        {/* Left Column: Fluid Master Intensity Arc Gauge */}
        <div className="w-[42%] flex flex-col items-center justify-center shrink-0">
          <div className="w-28 h-28 @lg:w-32 @lg:h-32 relative flex items-center justify-center">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-225">
              <defs>
                <linearGradient id="lightMasterAmberGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#F5B027" />
                  <stop offset="100%" stopColor="#F27A24" />
                </linearGradient>
              </defs>

              {/* Background 270° Track */}
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="var(--gauge-track)"
                strokeWidth="8.5"
                strokeLinecap="round"
                strokeDasharray={`${strokeDash} 999`}
              />

              {/* Active Progress Arc */}
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="url(#lightMasterAmberGrad)"
                strokeWidth="8.5"
                strokeLinecap="round"
                strokeDasharray={`${strokeDash} 999`}
                strokeDashoffset={progressOffset}
                className="transition-all duration-300 ease-out"
              />
            </svg>

            {/* Central Master Switch & Readout */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <button
                onClick={handleMasterToggle}
                title="Toggle All Lights"
                className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center transition-all cursor-pointer shadow-xs active:scale-90 mb-0.5",
                  anyLightOn
                    ? "bg-[#F27A24]/15 text-[#F27A24] border border-[#F27A24]/40 hover:bg-[#F27A24]/25"
                    : "bg-elevated text-muted-taupe border border-border hover:text-foreground"
                )}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="w-3.5 h-3.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5.636 5.636a9 9 0 1 0 12.728 0M12 3v9" />
                </svg>
              </button>
              <span className="text-xl font-bold tracking-tight text-foreground leading-none font-mono">
                {displayPct}%
              </span>
              <span className="text-[9px] text-muted-taupe font-mono uppercase tracking-wider mt-0.5">
                {anyLightOn ? "Master" : "Off"}
              </span>
            </div>
          </div>

          {/* Quick Fine-Tuning Step Controls */}
          <div className={cn("flex items-center gap-2 mt-1", dimming.length === 0 && "hidden")}>
            <button
              onClick={() => handleMasterStep(-10)}
              className="w-6 h-6 rounded-full bg-elevated hover:bg-elevated/80 border border-border text-foreground flex items-center justify-center text-xs font-bold shadow-xs active:scale-90 transition-all cursor-pointer"
              title="Step down room brightness (-10%)"
            >
              −
            </button>
            <span className="text-[10px] font-mono text-muted-taupe">Step</span>
            <button
              onClick={() => handleMasterStep(10)}
              className="w-6 h-6 rounded-full bg-elevated hover:bg-elevated/80 border border-border text-foreground flex items-center justify-center text-xs font-bold shadow-xs active:scale-90 transition-all cursor-pointer"
              title="Step up room brightness (+10%)"
            >
              +
            </button>
          </div>
        </div>

        {/* Right Column: Direct Dual Fixture Interactive Sliders */}
        <div className="w-[58%] flex flex-col justify-center gap-2.5">
          {tiles}
        </div>
      </div>

      {/* --- B. Narrow Container (< 420px): Vertical Dual Fixture Stack --- */}
      <div className="@md:hidden flex flex-col justify-center gap-3 my-auto w-full">
        {tiles}
      </div>

      {/* 3. Bottom Row: 5 Mood & Color Temp Scene Capsules */}
      <div className={cn("grid grid-cols-5 gap-1.5 pt-1 border-t border-border/50 shrink-0", dimming.length === 0 && "hidden")}>
        {LIGHTING_PRESETS.map((preset) => {
          const isActive = activePreset === preset.id && anyLightOn;
          return (
            <button
              key={preset.id}
              onClick={() => handleSelectPreset(preset)}
              title={`${preset.label} Mode (${preset.sublabel})`}
              className={cn(
                "py-1 px-1 rounded-xl text-center transition-all cursor-pointer flex flex-col items-center justify-center border",
                isActive
                  ? "bg-[#F27A24]/15 border-[#F27A24] text-[#F27A24] shadow-xs"
                  : "bg-elevated/60 border-border/60 text-muted-taupe hover:text-foreground hover:bg-elevated"
              )}
            >
              <span className="text-xs leading-none mb-0.5">{preset.icon}</span>
              <span className={cn("text-[10px] font-medium leading-none", isActive ? "text-[#F27A24]" : "text-foreground")}>
                {preset.label}
              </span>
              <span className="text-[8px] font-mono text-muted-taupe mt-0.5">
                {preset.sublabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
