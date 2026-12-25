"use client";

import { useState, useRef, useEffect } from "react";
import { toggleEntity, executeEntityAction } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

interface DeviceTelemetryCardProps {
  entities: EntityInfo[];
  onRefresh?: () => void;
  className?: string;
}

const BAMBU_SPEED_PROFILES = [
  { level: 1, name: "Silent", multiplier: "50%", icon: "🤫", desc: "Ultra-quiet, reduced acceleration" },
  { level: 2, name: "Standard", multiplier: "100%", icon: "⚡", desc: "Default optimal print speed" },
  { level: 3, name: "Sport", multiplier: "124%", icon: "🚀", desc: "High speed, increased vibration" },
  { level: 4, name: "Ludicrous", multiplier: "166%", icon: "🔥", desc: "Max speed, risk of layer shift" },
];

export default function DeviceTelemetryCard({
  className,
  entities,
  onRefresh,
}: DeviceTelemetryCardProps) {
  const [togglingLight, setTogglingLight] = useState(false);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [speedDropdownOpen, setSpeedDropdownOpen] = useState(false);
  const speedDropdownRef = useRef<HTMLDivElement>(null);

  // Bambu Lab 3D Printer entities
  const printerStatus = entities.find((e) => e.entity_id === "sensor.printer_status");
  const printerProgress = entities.find((e) => e.entity_id === "sensor.printer_progress");
  const printerNozzle =
    entities.find((e) => e.entity_id === "sensor.printer_nozzle_temperature") ||
    entities.find((e) => e.entity_id === "sensor.printer_nozzle_temp");
  const printerBed =
    entities.find((e) => e.entity_id === "sensor.printer_bed_temperature") ||
    entities.find((e) => e.entity_id === "sensor.printer_bed_temp");
  const printerLayer = entities.find((e) => e.entity_id === "sensor.printer_current_layer");
  const printerTotalLayers = entities.find((e) => e.entity_id === "sensor.printer_total_layers");
  const printerTime = entities.find((e) => e.entity_id === "sensor.printer_remaining_time");
  const chamberLightSwitch = entities.find((e) => e.entity_id === "switch.printer_chamber_light");

  const attrs = printerStatus?.attributes || {};
  const isOnline = attrs.is_online ?? (printerStatus?.state !== "offline" && printerStatus?.state !== "unknown");
  const gcodeState = (attrs.gcode_state || printerStatus?.state || "offline").toUpperCase();
  const subtaskName = attrs.subtask_name || "";
  const stageName = attrs.stage || (gcodeState === "RUNNING" ? "Printing" : gcodeState);
  const progressVal = Math.round(attrs.progress ?? (printerProgress?.state ? parseFloat(printerProgress.state) : 0));

  const nozzleVal = attrs.nozzle_temp ?? (printerNozzle?.state ? parseFloat(printerNozzle.state) : 0);
  const nozzleTarget = attrs.nozzle_target ?? (printerNozzle?.attributes?.target ? parseFloat(printerNozzle.attributes.target) : 0);
  const bedVal = attrs.bed_temp ?? (printerBed?.state ? parseFloat(printerBed.state) : 0);
  const bedTarget = attrs.bed_target ?? (printerBed?.attributes?.target ? parseFloat(printerBed.attributes.target) : 0);

  const currentLayer = attrs.current_layer ?? (printerLayer?.state ? parseInt(printerLayer.state) : 0);
  const totalLayers = attrs.total_layers ?? (printerTotalLayers?.state ? parseInt(printerTotalLayers.state) : 0);
  const remainingMinutes = attrs.remaining_minutes ?? (printerTime?.state ? parseInt(printerTime.state) : 0);
  const endTimeStr = attrs.end_time || "";
  const speedName = attrs.speed_name || "Standard";
  const speedLevel = attrs.speed_level || 2;
  const chamberLightOn = (attrs.chamber_light === "on") || (chamberLightSwitch?.state === "on");

  // AMS Spools
  const amsTrays: Array<{
    id: number;
    name: string;
    type: string;
    color: string;
    remain: number;
    active: boolean;
    empty?: boolean;
  }> = attrs.ams_trays ?? [];

  const isPrinting = gcodeState === "RUNNING" || gcodeState === "PREPARE";
  const isPaused = gcodeState === "PAUSE";
  const isFinished = progressVal >= 100 || gcodeState === "FINISH";

  // Actions
  const handleToggleLight = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (togglingLight) return;
    setTogglingLight(true);
    try {
      if (chamberLightSwitch) {
        await toggleEntity("switch.printer_chamber_light");
      } else {
        await executeEntityAction("sensor.printer_status", "toggle_light");
      }
      setTimeout(() => onRefresh?.(), 500);
    } catch (err) {
      console.error("Toggle chamber light error:", err);
    } finally {
      setTimeout(() => setTogglingLight(false), 300);
    }
  };

  const handlePrintControl = async (e: React.MouseEvent, action: "pause" | "resume") => {
    e.preventDefault();
    e.stopPropagation();
    if (actionInProgress) return;
    setActionInProgress(action);
    try {
      await executeEntityAction("sensor.printer_status", action);
      setTimeout(() => onRefresh?.(), 600);
    } catch (err) {
      console.error(`Printer action ${action} failed:`, err);
    } finally {
      setTimeout(() => setActionInProgress(null), 400);
    }
  };

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (speedDropdownRef.current && !speedDropdownRef.current.contains(e.target as Node)) {
        setSpeedDropdownOpen(false);
      }
    }
    if (speedDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [speedDropdownOpen]);

  const handleSelectSpeed = async (level: number) => {
    setSpeedDropdownOpen(false);
    if (actionInProgress === "speed" || level === speedLevel) return;
    setActionInProgress("speed");
    try {
      await executeEntityAction("sensor.printer_status", "set_speed", { speed_level: level });
      setTimeout(() => onRefresh?.(), 500);
    } catch (err) {
      console.error("Set speed error:", err);
    } finally {
      setTimeout(() => setActionInProgress(null), 300);
    }
  };

  // SVG Gauge calculations
  const radius = 44;
  const strokeDash = 2 * Math.PI * radius * (270 / 360);
  const printerProgressOffset = strokeDash * (1 - Math.min(100, Math.max(0, progressVal)) / 100);

  return (
    <div className={cn("@container col-span-12 md:col-span-6 xl:col-span-4 min-h-[320px] rounded-[28px] bg-card border border-border p-5 flex flex-col justify-between shadow-lg group hover:border-foreground/20 transition-all select-none overflow-hidden", className)}>
      {/* 1. Header Row */}
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#F27A24]/15 text-[#F27A24] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform shadow-xs">
            {/* 3D Printer Gantry Cube SVG */}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4.5 h-4.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5.25L3 7.5m18 0l-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
            </svg>
          </div>

          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-foreground leading-tight truncate">
              {attrs.friendly_name || "3D Printer"}
            </h3>
            <p className="text-xs text-muted-taupe leading-tight mt-0.5 truncate" title={subtaskName || "Bambu Lab Telemetry"}>
              {subtaskName || "Bambu Lab · LAN Direct"}
            </p>
          </div>
        </div>

        {/* Header Right Actions: Chamber Light & Status Pill */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Chamber Light Toggle */}
          <button
            onClick={handleToggleLight}
            disabled={togglingLight}
            title={`Chamber Light: ${chamberLightOn ? "ON" : "OFF"}`}
            className={cn(
              "p-1.5 rounded-full border transition-all cursor-pointer flex items-center justify-center shadow-xs",
              chamberLightOn
                ? "bg-[#F5B027]/20 border-[#F5B027]/40 text-[#F5B027] shadow-sm shadow-[#F5B027]/20"
                : "bg-elevated border-border text-neutral-400 hover:text-foreground",
              togglingLight && "opacity-50"
            )}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5">
              <path d="M12 2a7 7 0 0 0-7 7c0 2.38 1.19 4.47 3 5.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26c1.81-1.27 3-3.36 3-5.74a7 7 0 0 0-7-7zm-3 18a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-1H9v1z" />
            </svg>
          </button>

          {/* Status Pill */}
          <span
            className={cn(
              "px-2.5 py-1 rounded-full text-[10px] font-mono uppercase font-semibold border flex items-center gap-1.5 shrink-0 transition-colors",
              !isOnline
                ? "bg-red-500/15 text-red-500 dark:text-red-400 border-red-500/20"
                : isFinished
                ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/25"
                : isPrinting
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                : isPaused
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/25"
                : "bg-elevated text-muted-taupe border-border"
            )}
          >
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                !isOnline
                  ? "bg-red-500"
                  : isFinished
                  ? "bg-emerald-500"
                  : isPrinting
                  ? "bg-emerald-500 animate-pulse"
                  : isPaused
                  ? "bg-amber-500"
                  : "bg-neutral-400"
              )}
            />
            <span>{isOnline ? (isFinished ? "FINISH" : gcodeState) : "OFFLINE"}</span>
          </span>
        </div>
      </div>

      {/* 2. Responsive Content Body */}
      {/* --- A. Wide Container (> 420px): 2-Column Split Layout --- */}
      <div className="hidden @md:flex @md:flex-row @md:items-center @md:justify-between @md:gap-5 my-auto w-full">
        {/* Left Column: Fluid Circular Progress Arc */}
        <div className="w-[42%] flex flex-col items-center justify-center shrink-0">
          <div className="w-28 h-28 @lg:w-32 @lg:h-32 relative flex items-center justify-center">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-225">
              <defs>
                <linearGradient id="printerArcGradWide" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#F5B027" />
                  <stop offset="100%" stopColor="#F27A24" />
                </linearGradient>
                <linearGradient id="printerFinishGradWide" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#34D399" />
                  <stop offset="100%" stopColor="#10B981" />
                </linearGradient>
              </defs>

              {/* Track */}
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="var(--gauge-track)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={`${strokeDash} 999`}
              />

              {/* Active Progress Arc */}
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke={isFinished ? "url(#printerFinishGradWide)" : "url(#printerArcGradWide)"}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={`${strokeDash} 999`}
                strokeDashoffset={printerProgressOffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>

            {/* Center Readout */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center select-none pointer-events-none">
              <span
                className={cn(
                  "text-2xl @lg:text-3xl font-bold tracking-tight font-mono leading-none",
                  isFinished ? "text-emerald-500" : "text-foreground"
                )}
              >
                {isOnline ? `${progressVal}%` : "—"}
              </span>
              <span
                className={cn(
                  "text-[9px] font-mono font-semibold tracking-wider mt-1 px-2 py-0.5 rounded-full border",
                  isFinished
                    ? "text-emerald-500 bg-emerald-500/10 border-emerald-500/25"
                    : "text-[#F27A24] bg-[#F27A24]/10 border-[#F27A24]/20"
                )}
              >
                {isFinished
                  ? "READY"
                  : isOnline
                  ? totalLayers > 0
                    ? `L ${currentLayer}/${totalLayers}`
                    : stageName
                  : "OFFLINE"}
              </span>
            </div>
          </div>

          {/* Time & ETA Readout Below Gauge */}
          <div className="text-center text-[10px] font-mono text-muted-taupe mt-1 truncate max-w-full">
            {isOnline && remainingMinutes > 0 ? (
              <span>
                {remainingMinutes}m rem {endTimeStr && `· ETA ${endTimeStr}`}
              </span>
            ) : isOnline ? (
              <span>{isFinished ? "Print Complete" : stageName}</span>
            ) : (
              <span>Printer Offline</span>
            )}
          </div>
        </div>

        {/* Right Column: Speed Profile, Thermal Matrix, & Pause Controls */}
        <div className="w-[58%] flex flex-col justify-center gap-2.5">
          {/* Speed Selection Dropdown & Controls Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="relative flex-1" ref={speedDropdownRef}>
              <button
                onClick={() => setSpeedDropdownOpen((prev) => !prev)}
                disabled={actionInProgress === "speed" || !isOnline}
                title="Select 3D print speed profile"
                aria-expanded={speedDropdownOpen}
                className={cn(
                  "w-full px-2.5 py-1.5 rounded-xl border text-[11px] font-mono transition-all flex items-center justify-between cursor-pointer select-none",
                  speedDropdownOpen
                    ? "bg-[#F27A24]/15 border-[#F27A24] text-[#F27A24] shadow-sm"
                    : "bg-elevated hover:bg-elevated/80 border-border text-muted-taupe hover:text-foreground"
                )}
              >
                <div className="flex items-center gap-1.5 truncate">
                  <span>{BAMBU_SPEED_PROFILES.find((p) => p.level === speedLevel)?.icon || "⚡"}</span>
                  <span className="font-medium text-foreground truncate">
                    {BAMBU_SPEED_PROFILES.find((p) => p.level === speedLevel)?.name || speedName}
                  </span>
                  <span className="text-[10px] text-muted-taupe">
                    ({BAMBU_SPEED_PROFILES.find((p) => p.level === speedLevel)?.multiplier || "100%"})
                  </span>
                </div>
                <svg
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={cn(
                    "w-3 h-3 text-muted-taupe transition-transform duration-200 shrink-0",
                    speedDropdownOpen && "rotate-180"
                  )}
                >
                  <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
                </svg>
              </button>

              {speedDropdownOpen && (
                <div className="absolute left-0 top-full mt-1.5 z-40 w-52 rounded-2xl bg-[#141210]/95 backdrop-blur-xl border border-border shadow-2xl p-1.5 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150">
                  <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-muted-taupe border-b border-border/50 flex items-center justify-between">
                    <span>Speed Profile</span>
                    <span className="text-[#F27A24]">Bambu Lab</span>
                  </div>
                  {BAMBU_SPEED_PROFILES.map((p) => {
                    const isActive = p.level === speedLevel;
                    return (
                      <button
                        key={p.level}
                        onClick={() => handleSelectSpeed(p.level)}
                        className={cn(
                          "w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between transition-all cursor-pointer",
                          isActive
                            ? "bg-[#F27A24]/20 text-white font-medium border border-[#F27A24]/40"
                            : "hover:bg-elevated text-muted-taupe hover:text-foreground"
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm">{p.icon}</span>
                          <div className="flex flex-col">
                            <div className="flex items-center gap-1.5">
                              <span className={cn("font-medium", isActive ? "text-[#F27A24]" : "text-foreground")}>
                                {p.name}
                              </span>
                              <span className="text-[10px] font-mono text-muted-taupe">({p.multiplier})</span>
                            </div>
                            <span className="text-[9px] text-muted-taupe line-clamp-1">{p.desc}</span>
                          </div>
                        </div>
                        {isActive && <span className="text-xs font-bold text-[#F27A24]">✓</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Pause / Resume Button */}
            {isPrinting && (
              <button
                onClick={(e) => handlePrintControl(e, "pause")}
                disabled={actionInProgress === "pause"}
                title="Pause 3D print"
                className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 border border-amber-500/30 text-[11px] font-medium transition-all cursor-pointer shrink-0"
              >
                ⏸ Pause
              </button>
            )}
            {isPaused && (
              <button
                onClick={(e) => handlePrintControl(e, "resume")}
                disabled={actionInProgress === "resume"}
                title="Resume 3D print"
                className="px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 border border-emerald-500/30 text-[11px] font-medium transition-all cursor-pointer shrink-0"
              >
                ▶ Resume
              </button>
            )}
          </div>

          {/* Thermal Telemetry Cards Grid */}
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-2xl bg-elevated/50 border border-border/70 flex flex-col justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
                <span className="text-[#F27A24]">🔥</span> Hotend
              </span>
              <span className="text-base font-mono font-bold text-foreground">
                {isOnline ? nozzleVal : "—"}&deg;C
              </span>
              <span className="text-[9px] font-mono text-muted-taupe mt-0.5">
                {!isOnline ? "Offline" : nozzleTarget > 0 ? `Target ${nozzleTarget}°` : "Standby"}
              </span>
            </div>

            <div className="p-2.5 rounded-2xl bg-elevated/50 border border-border/70 flex flex-col justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
                <span className="text-amber-500">♨️</span> Bed
              </span>
              <span className="text-base font-mono font-bold text-foreground">
                {isOnline ? bedVal : "—"}&deg;C
              </span>
              <span className="text-[9px] font-mono text-muted-taupe mt-0.5">
                {!isOnline ? "Offline" : bedTarget > 0 ? `Target ${bedTarget}°` : "Standby"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* --- B. Narrow Container (< 420px): Centered Circular Arc Layout --- */}
      <div className="@md:hidden flex flex-col items-center justify-center my-auto w-full">
        <div className="w-full flex items-center justify-between px-2">
          {/* Left Flank: Hotend */}
          <div className="flex flex-col items-center justify-center py-2 px-2.5 rounded-2xl bg-elevated/60 border border-border/60 shadow-xs min-w-[70px]">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
              <span className="text-[#F27A24]">🔥</span> Hotend
            </span>
            <span className="text-base font-mono font-bold text-foreground leading-tight">
              {isOnline ? nozzleVal : "—"}&deg;C
            </span>
            <span className="text-[9px] font-mono text-muted-taupe mt-0.5">
              {!isOnline ? "Offline" : nozzleTarget > 0 ? `T ${nozzleTarget}°` : "Standby"}
            </span>
          </div>

          {/* Center Arc Gauge */}
          <div className="w-28 h-28 relative flex items-center justify-center">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-225">
              <defs>
                <linearGradient id="printerArcGradNarrow" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#F5B027" />
                  <stop offset="100%" stopColor="#F27A24" />
                </linearGradient>
                <linearGradient id="printerFinishGradNarrow" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#34D399" />
                  <stop offset="100%" stopColor="#10B981" />
                </linearGradient>
              </defs>

              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="var(--gauge-track)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={`${strokeDash} 999`}
              />

              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke={isFinished ? "url(#printerFinishGradNarrow)" : "url(#printerArcGradNarrow)"}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={`${strokeDash} 999`}
                strokeDashoffset={printerProgressOffset}
                className="transition-all duration-500 ease-out"
              />
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center text-center select-none pointer-events-none">
              <span
                className={cn(
                  "text-2xl font-bold tracking-tight font-mono leading-none",
                  isFinished ? "text-emerald-500" : "text-foreground"
                )}
              >
                {isOnline ? `${progressVal}%` : "—"}
              </span>
              <span
                className={cn(
                  "text-[9px] font-mono font-semibold tracking-wider mt-1 px-1.5 py-0.5 rounded-full border",
                  isFinished
                    ? "text-emerald-500 bg-emerald-500/10 border-emerald-500/25"
                    : "text-[#F27A24] bg-[#F27A24]/10 border-[#F27A24]/20"
                )}
              >
                {isFinished ? "READY" : isOnline ? (totalLayers > 0 ? `L ${currentLayer}/${totalLayers}` : stageName) : "OFFLINE"}
              </span>
            </div>
          </div>

          {/* Right Flank: Bed */}
          <div className="flex flex-col items-center justify-center py-2 px-2.5 rounded-2xl bg-elevated/60 border border-border/60 shadow-xs min-w-[70px]">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted-taupe flex items-center gap-1 mb-0.5">
              <span className="text-amber-500">♨️</span> Bed
            </span>
            <span className="text-base font-mono font-bold text-foreground leading-tight">
              {isOnline ? bedVal : "—"}&deg;C
            </span>
            <span className="text-[9px] font-mono text-muted-taupe mt-0.5">
              {!isOnline ? "Offline" : bedTarget > 0 ? `T ${bedTarget}°` : "Standby"}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Bottom Row: AMS 4-Spool Filament Spool Bar */}
      <div className="w-full pt-1 border-t border-border/50 shrink-0">
        <div className="grid grid-cols-4 gap-2">
          {amsTrays.length === 0 && (
            <span className="col-span-4 text-center font-mono text-[9px] text-muted-taupe py-1">No AMS data</span>
          )}
          {amsTrays.slice(0, 4).map((tray, idx) => {
            const isTrayActive = tray.active || (attrs.active_tray !== undefined && attrs.active_tray === (tray.id ?? idx));
            return (
              <div
                key={tray.id ?? idx}
                title={`Slot ${idx + 1}: ${tray.name} (${tray.remain >= 0 ? `${tray.remain}%` : "Loaded"})${isTrayActive ? " [ACTIVE EXTRUDER FEED]" : ""}`}
                className={cn(
                  "py-1 px-1.5 rounded-full text-xs flex items-center justify-center gap-1.5 transition-all select-none border",
                  isTrayActive
                    ? "bg-emerald-500/15 border-emerald-500/60 text-foreground font-semibold shadow-xs ring-1 ring-emerald-500/40"
                    : "bg-elevated border-border/70 text-muted-taupe hover:text-foreground"
                )}
              >
                {/* Filament Color Swatch */}
                <div className="relative shrink-0">
                  <div
                    className="w-2.5 h-2.5 rounded-full border border-white/25 shadow-inner"
                    style={{ backgroundColor: tray.color || "#888888" }}
                  />
                  {isTrayActive && (
                    <span className="absolute -top-0.5 -right-0.5 w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                </div>

                {/* Filament Slot & Type */}
                <span className="font-mono text-[9px] truncate leading-none">
                  {idx + 1}&middot;{tray.type || "Spool"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
