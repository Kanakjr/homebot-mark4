"use client";

import { useState, useRef, useEffect } from "react";
import { toggleEntity, executeEntityAction } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { numericState } from "@/lib/readings";
import { Card, CardTitle, Icon } from "@/components/ui";

interface DeviceTelemetryCardProps {
  entities: EntityInfo[];
  onRefresh?: () => void;
  className?: string;
}

const BAMBU_SPEED_PROFILES = [
  { level: 1, name: "Silent", multiplier: "50%", desc: "Quietest, slower moves" },
  { level: 2, name: "Standard", multiplier: "100%", desc: "Normal speed" },
  { level: 3, name: "Sport", multiplier: "124%", desc: "Faster, more shaking" },
  { level: 4, name: "Ludicrous", multiplier: "166%", desc: "Fastest, layers may shift" },
];

const STATE_WORDS: Record<string, string> = {
  RUNNING: "Printing",
  PREPARE: "Preparing",
  PAUSE: "Paused",
  FINISH: "Finished",
  IDLE: "Ready",
  FAILED: "Failed",
  OFFLINE: "Offline",
  UNKNOWN: "Unknown",
};

/** A number the printer gave, or null. A missing reading is never zero. */
const given = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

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
  const isOnline: boolean =
    attrs.is_online ?? (printerStatus != null && !["offline", "unknown", "unavailable"].includes(printerStatus.state));
  const gcodeState = String(attrs.gcode_state || printerStatus?.state || "offline").toUpperCase();
  const subtaskName = attrs.subtask_name || "";
  const stageName: string = attrs.stage || "";
  const progressRaw = given(attrs.progress) ?? numericState(printerProgress);
  const progressVal = progressRaw === null ? null : Math.round(progressRaw);

  const nozzleVal = given(attrs.nozzle_temp) ?? numericState(printerNozzle);
  const nozzleTarget = given(attrs.nozzle_target) ?? given(printerNozzle?.attributes?.target);
  const bedVal = given(attrs.bed_temp) ?? numericState(printerBed);
  const bedTarget = given(attrs.bed_target) ?? given(printerBed?.attributes?.target);

  const currentLayer = given(attrs.current_layer) ?? numericState(printerLayer);
  const totalLayers = given(attrs.total_layers) ?? numericState(printerTotalLayers);
  const remainingMinutes = given(attrs.remaining_minutes) ?? numericState(printerTime);
  const endTimeStr = attrs.end_time || "";
  const speedName: string = attrs.speed_name || "";
  const speedLevel: number | null = attrs.speed_level || null;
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
  const isFinished = (progressVal ?? 0) >= 100 || gcodeState === "FINISH";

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

  const stateWord = !isOnline
    ? "Offline"
    : isFinished
      ? "Finished"
      : (STATE_WORDS[gcodeState] ?? gcodeState.charAt(0) + gcodeState.slice(1).toLowerCase());
  const timeLeft =
    isOnline && remainingMinutes !== null && remainingMinutes > 0
      ? `${remainingMinutes >= 60 ? `${Math.floor(remainingMinutes / 60)} h ` : ""}${Math.round(remainingMinutes % 60)} min left`
      : null;
  const detail = [
    timeLeft,
    timeLeft && endTimeStr ? `done ${endTimeStr}` : null,
    isOnline && !isFinished && stageName && stageName !== stateWord ? stageName : null,
    isOnline && totalLayers !== null && totalLayers > 0 && currentLayer !== null ? `layer ${currentLayer} of ${totalLayers}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const speed = BAMBU_SPEED_PROFILES.find((p) => p.level === speedLevel);

  const heat = (label: string, value: number | null, target: number | null) => (
    <div className="tile min-w-0">
      <p className="text-[13px] text-ink-muted">{label}</p>
      <p className="text-[22px] font-bold leading-tight tabular-nums">{isOnline && value !== null ? `${Math.round(value)}°` : "—"}</p>
      <p className="truncate text-[13px] text-ink-muted">
        {!isOnline ? "Offline" : value === null ? "No reading" : target !== null && target > 0 ? `Target ${Math.round(target)}°` : "Not heating"}
      </p>
    </div>
  );

  return (
    <Card className={cn("@container col-span-12 flex flex-col gap-3 @2xl:col-span-6 @4xl:col-span-4", className)}>
      <CardTitle
        className="!mb-0"
        right={
          <button
            type="button"
            onClick={handleToggleLight}
            disabled={togglingLight}
            aria-pressed={chamberLightOn}
            aria-label="Chamber light"
            title={`Chamber light: ${chamberLightOn ? "on" : "off"}`}
            className={cn(
              "flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-45",
              chamberLightOn ? "bg-grad-selection text-white" : "bg-track text-ink-muted",
            )}
          >
            <Icon name="light" />
          </button>
        }
      >
        {attrs.friendly_name || "3D printer"}
      </CardTitle>

      <div className="my-auto space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-[48px] font-bold leading-none tabular-nums">
            {isOnline && progressVal !== null ? (
              <>
                {progressVal}
                <span className="ml-1 text-xl font-medium text-ink-muted">%</span>
              </>
            ) : (
              "—"
            )}
          </p>
          <p className={cn("text-[17px] font-semibold", !isOnline || gcodeState === "FAILED" ? "text-danger" : isPaused ? "text-warn" : isPrinting || isFinished ? "text-ok" : "text-ink-muted")}>
            {stateWord}
          </p>
        </div>
        <div
          className="h-3 overflow-hidden rounded-full bg-track"
          role="progressbar"
          aria-label="Print progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={isOnline && progressVal !== null ? progressVal : undefined}
        >
          <div
            className="h-full rounded-full bg-grad-bars"
            style={{ width: `${isOnline && progressVal !== null ? Math.min(100, Math.max(0, progressVal)) : 0}%` }}
          />
        </div>
        {(detail || subtaskName) && (
          <div className="text-[13px] text-ink-muted">
            {detail && <p className="tabular-nums">{detail}</p>}
            {subtaskName && (
              <p className="truncate" title={subtaskName}>
                {subtaskName}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {heat("Nozzle", nozzleVal, nozzleTarget)}
        {heat("Bed", bedVal, bedTarget)}
      </div>

      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1" ref={speedDropdownRef}>
          <button
            type="button"
            onClick={() => setSpeedDropdownOpen((prev) => !prev)}
            disabled={actionInProgress === "speed" || !isOnline}
            title="Print speed"
            aria-expanded={speedDropdownOpen}
            className="btn w-full !justify-between"
          >
            <span className="truncate">
              {speed ? `${speed.name} · ${speed.multiplier}` : speedName || "Speed"}
            </span>
            <Icon name="chevron" size={16} className={speedDropdownOpen ? "-rotate-90" : "rotate-90"} />
          </button>

          {speedDropdownOpen && (
            <div className="absolute bottom-full left-0 z-40 mb-2 flex w-60 max-w-[80vw] flex-col gap-1 rounded-tile border border-border bg-card p-1.5 shadow-pop">
              {BAMBU_SPEED_PROFILES.map((p) => {
                const isActive = p.level === speedLevel;
                return (
                  <button
                    key={p.level}
                    type="button"
                    onClick={() => handleSelectSpeed(p.level)}
                    aria-pressed={isActive}
                    className={cn("flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left", isActive ? "bg-track" : "hover:bg-track")}
                  >
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold text-ink">
                        {p.name} <span className="font-normal text-ink-muted">{p.multiplier}</span>
                      </span>
                      <span className="block text-[13px] text-ink-muted">{p.desc}</span>
                    </span>
                    {isActive && <Icon name="check" size={18} className="text-tint" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {isPrinting && (
          <button type="button" onClick={(e) => handlePrintControl(e, "pause")} disabled={actionInProgress === "pause"} title="Pause the print" className="btn">
            <Icon name="pause" size={16} />
            Pause
          </button>
        )}
        {isPaused && (
          <button type="button" onClick={(e) => handlePrintControl(e, "resume")} disabled={actionInProgress === "resume"} title="Resume the print" className="btn-main">
            <Icon name="play" size={16} />
            Resume
          </button>
        )}
      </div>

      {amsTrays.length === 0 ? (
        <p className="text-[13px] text-ink-muted">No filament data</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 @xs:grid-cols-4" aria-label="Filament slots">
          {amsTrays.slice(0, 4).map((tray, idx) => {
            const isTrayActive = tray.active || (attrs.active_tray !== undefined && attrs.active_tray === (tray.id ?? idx));
            const tip = `Slot ${idx + 1}: ${tray.name} (${tray.remain >= 0 ? `${tray.remain}%` : "loaded"})${isTrayActive ? ", in use" : ""}`;
            return (
              <li
                key={tray.id ?? idx}
                title={tip}
                aria-label={tip}
                className={cn("flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded-full bg-track px-2 text-[13px]", isTrayActive ? "font-bold ring-2 ring-inset ring-tint" : "text-ink-muted")}
              >
                <span className="h-3 w-3 shrink-0 rounded-full ring-1 ring-inset ring-black/20" style={{ backgroundColor: tray.color || "var(--hb-muted)" }} />
                <span className="truncate">{tray.type || "Spool"}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
