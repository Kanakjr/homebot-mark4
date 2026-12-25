"use client";

import { useState } from "react";
import { toggleEntity, executeEntityAction } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { HomeSensors } from "@/lib/home";
import { numericState } from "@/lib/readings";

interface ClimatePurifierCardProps {
  purifier: string;
  sensors: HomeSensors;
  className?: string;
  entities: EntityInfo[];
  onRefresh?: () => void;
}

const MODES = [
  { id: "auto", label: "Auto", icon: "⚡" },
  { id: "silent", label: "Silent", icon: "🌙" },
  { id: "favorite", label: "Favorite", icon: "⭐" },
  { id: "turbo", label: "Max", icon: "💨" },
];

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
  const activeMode = fanEntity?.attributes?.mode || "auto";
  const filterLife: number | null = fanEntity?.attributes?.filter_life_remaining ?? null;

  const pm25Raw = numericState(pm25Entity);
  const tempRaw = numericState(tempEntity);
  const humRaw = numericState(humEntity);
  const pm25 = pm25Raw === null ? null : Math.round(pm25Raw);
  const temp = tempRaw === null ? "—" : tempRaw.toFixed(1);
  const hum = humRaw === null ? "—" : Math.round(humRaw);

  // AQI Evaluation & Color Scheme
  const aqiInfo = (() => {
    if (pm25 === null) {
      return { label: "No reading", color: "var(--foreground)", stroke: "var(--gauge-track)", badge: "bg-elevated text-muted-taupe border-border" };
    }
    if (pm25 <= 15) {
      return { label: "Good", color: "#10B981", stroke: "#10B981", badge: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30" };
    }
    if (pm25 <= 35) {
      return { label: "Moderate", color: "#F5B027", stroke: "#F5B027", badge: "bg-amber-500/15 text-amber-500 border-amber-500/30" };
    }
    if (pm25 <= 75) {
      return { label: "Unhealthy", color: "#F27A24", stroke: "#F27A24", badge: "bg-orange-500/15 text-orange-500 border-orange-500/30" };
    }
    return { label: "Hazardous", color: "#EF4444", stroke: "#EF4444", badge: "bg-rose-500/15 text-rose-500 border-rose-500/30" };
  })();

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

  // 240° SVG Arc calculations:
  // Radius = 50, Circumference = 314.16, 240° arc = 209.44
  const arcLength = 209.44;
  const pm25Pct = Math.min(1, Math.max(0, (pm25 ?? 0) / 100));
  const progressOffset = isOn ? arcLength * (1 - pm25Pct) : arcLength;

  return (
    <div className={cn("@container col-span-12 md:col-span-12 xl:col-span-4 min-h-[320px] rounded-[28px] bg-card border border-border p-5 flex flex-col justify-between shadow-lg group hover:border-foreground/20 transition-all select-none overflow-hidden", className)}>
      {/* 1. Header Row */}
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#F27A24]/15 text-[#F27A24] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform shadow-xs">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4.5 h-4.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m-3-2.818.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold text-foreground leading-tight truncate">Air Purifier 4</h3>
              <span
                className={cn(
                  "text-[10px] font-mono px-2 py-0.5 rounded-full font-medium border shrink-0 transition-colors",
                  isOn ? aqiInfo.badge : "bg-elevated text-muted-taupe border-border"
                )}
              >
                {isOn ? aqiInfo.label : "Standby"}
              </span>
            </div>
            <p className="text-xs text-muted-taupe leading-tight mt-0.5 truncate font-mono">
              Xiaomi Smart LAN · Active Air
            </p>
          </div>
        </div>

        {/* Toggle Pill Switch */}
        <button
          onClick={handleToggle}
          disabled={toggling}
          className={cn(
            "w-12 h-6 rounded-full p-0.5 flex items-center transition-all cursor-pointer shadow-inner shrink-0",
            isOn ? "bg-[#F27A24] justify-end" : "bg-elevated justify-start border border-border",
            toggling && "opacity-60"
          )}
          title={isOn ? "Turn Off Purifier" : "Turn On Purifier"}
        >
          <div className="w-5 h-5 rounded-full bg-white shadow-md transition-transform" />
        </button>
      </div>

      {/* 2. Responsive Content Body */}
      {/* --- A. Wide Container (> 420px): 2-Column Split Layout --- */}
      <div className="hidden @md:flex @md:flex-row @md:items-center @md:justify-between @md:gap-5 my-auto w-full">
        {/* Left Column: Fluid PM2.5 / AQI Dial */}
        <div className="w-[42%] flex flex-col items-center justify-center shrink-0">
          <div
            className={cn(
              "w-28 h-28 @lg:w-32 @lg:h-32 relative flex items-center justify-center transition-all duration-300",
              !isOn && "opacity-40 filter grayscale-[40%]"
            )}
          >
            <svg viewBox="0 0 140 140" className="w-full h-full -rotate-210">
              <defs>
                <linearGradient id="purifierAqiGradWide" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#10B981" />
                  <stop offset="50%" stopColor="#F5B027" />
                  <stop offset="100%" stopColor={aqiInfo.color} />
                </linearGradient>
              </defs>

              {/* Background Track 240° */}
              <circle
                cx="70"
                cy="70"
                r="50"
                fill="none"
                stroke="var(--gauge-track)"
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={`${arcLength} 999`}
              />

              {/* Active Arc */}
              <circle
                cx="70"
                cy="70"
                r="50"
                fill="none"
                stroke={isOn ? "url(#purifierAqiGradWide)" : "var(--gauge-track)"}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={`${arcLength} 999`}
                strokeDashoffset={progressOffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>

            {/* Central Metric Readout */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center select-none pointer-events-none -mt-1">
              <span className="text-[9px] text-muted-taupe font-mono uppercase tracking-wider">
                {isOn ? "PM2.5" : "OFF"}
              </span>
              <span
                className="text-2xl @lg:text-3xl font-bold tracking-tight font-mono leading-none mt-0.5"
                style={{ color: isOn ? aqiInfo.color : "var(--foreground)" }}
              >
                {isOn ? (pm25 ?? "—") : "—"}
              </span>
              <span className="text-[9px] text-muted-taupe font-mono mt-0.5">
                {isOn ? "μg/m³" : "Standby"}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Climate Telemetry + 2x2 Mode Tiles */}
        <div className="w-[58%] flex flex-col justify-center gap-2.5">
          {/* Dual Environmental Metrics */}
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-2xl bg-elevated/50 border border-border/70 flex flex-col">
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
                <span className="text-[#F27A24]">🌡️</span> Temp
              </span>
              <span className="text-base font-mono font-bold text-foreground">
                {temp}&deg;C
              </span>
            </div>

            <div className="p-2.5 rounded-2xl bg-elevated/50 border border-border/70 flex flex-col">
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
                <span className="text-sky-400">💧</span> Humidity
              </span>
              <span className="text-base font-mono font-bold text-foreground">
                {hum}%
              </span>
            </div>
          </div>

          {/* 4 Fan Modes in 2x2 Clean Grid */}
          <div className="grid grid-cols-2 gap-1.5">
            {MODES.map((m) => {
              const isSelected = activeMode === m.id && isOn;
              return (
                <button
                  key={m.id}
                  onClick={() => handleModeClick(m.id)}
                  disabled={!isOn || modeChanging}
                  className={cn(
                    "py-1.5 px-2 rounded-xl text-[11px] font-medium transition-all cursor-pointer flex items-center justify-center gap-1.5 border",
                    isSelected
                      ? "bg-[#F27A24] text-white border-[#F27A24] shadow-xs font-semibold"
                      : "bg-elevated/60 text-muted-taupe border-border/60 hover:text-foreground hover:bg-elevated",
                    !isOn && "opacity-40 cursor-not-allowed"
                  )}
                >
                  <span className="text-xs">{m.icon}</span>
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* --- B. Narrow Container (< 420px): Compact Vertical Layout --- */}
      <div className="@md:hidden flex flex-col items-center justify-center my-auto w-full">
        <div className="w-full flex items-center justify-between px-2">
          {/* Left Flank: Temperature */}
          <div className="flex flex-col items-center justify-center py-2 px-2.5 rounded-2xl bg-elevated/60 border border-border/60 shadow-xs min-w-[70px]">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
              <span className="text-[#F27A24]">🌡️</span> Temp
            </span>
            <span className="text-base font-mono font-bold text-foreground leading-tight">
              {temp}&deg;C
            </span>
          </div>

          {/* Center Dial */}
          <div
            className={cn(
              "w-28 h-28 relative flex items-center justify-center transition-all duration-300",
              !isOn && "opacity-40 filter grayscale-[40%]"
            )}
          >
            <svg viewBox="0 0 140 140" className="w-full h-full -rotate-210">
              <defs>
                <linearGradient id="purifierAqiGradNarrow" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#10B981" />
                  <stop offset="50%" stopColor="#F5B027" />
                  <stop offset="100%" stopColor={aqiInfo.color} />
                </linearGradient>
              </defs>

              <circle
                cx="70"
                cy="70"
                r="50"
                fill="none"
                stroke="var(--gauge-track)"
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={`${arcLength} 999`}
              />

              <circle
                cx="70"
                cy="70"
                r="50"
                fill="none"
                stroke={isOn ? "url(#purifierAqiGradNarrow)" : "var(--gauge-track)"}
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={`${arcLength} 999`}
                strokeDashoffset={progressOffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center text-center select-none pointer-events-none -mt-1">
              <span className="text-[9px] text-muted-taupe font-mono uppercase tracking-wider">
                {isOn ? "PM2.5" : "OFF"}
              </span>
              <span
                className="text-2xl font-bold tracking-tight font-mono leading-none mt-0.5"
                style={{ color: isOn ? aqiInfo.color : "var(--foreground)" }}
              >
                {isOn ? (pm25 ?? "—") : "—"}
              </span>
              <span className="text-[9px] text-muted-taupe font-mono mt-0.5">
                {isOn ? "μg/m³" : "Standby"}
              </span>
            </div>
          </div>

          {/* Right Flank: Humidity */}
          <div className="flex flex-col items-center justify-center py-2 px-2.5 rounded-2xl bg-elevated/60 border border-border/60 shadow-xs min-w-[70px]">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
              <span className="text-sky-400">💧</span> Hum
            </span>
            <span className="text-base font-mono font-bold text-foreground leading-tight">
              {hum}%
            </span>
          </div>
        </div>

        {/* 4 Mode Pills for Narrow Container */}
        <div className="grid grid-cols-4 gap-1.5 w-full mt-3">
          {MODES.map((m) => {
            const isSelected = activeMode === m.id && isOn;
            return (
              <button
                key={m.id}
                onClick={() => handleModeClick(m.id)}
                disabled={!isOn || modeChanging}
                className={cn(
                  "py-1.5 px-1 rounded-full text-[11px] font-medium transition-all cursor-pointer flex items-center justify-center gap-1 border",
                  isSelected
                    ? "bg-[#F27A24] text-white border-[#F27A24] shadow-xs font-semibold"
                    : "bg-elevated/70 text-muted-taupe border-border/70 hover:text-foreground hover:bg-elevated",
                  !isOn && "opacity-40 cursor-not-allowed"
                )}
              >
                <span className="text-xs">{m.icon}</span>
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Bottom Row / Auxiliary Status Bar (Only in Wide View) */}
      <div className="hidden @md:flex items-center justify-between pt-1 border-t border-border/50 text-[10px] font-mono text-muted-taupe shrink-0">
        <span>HEPA Filter · {filterLife == null ? "No reading" : `${filterLife}% life left`}</span>
      </div>
    </div>
  );
}
