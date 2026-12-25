"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { BlurFade } from "@/components/magicui/blur-fade";
import { useEntities } from "@/lib/hooks/useEntities";
import { ColourRow, ColourSection, useLampColours } from "@/components/homesphere/LampColours";
import { shownLight } from "@/lib/colours";
import { setLightState, toggleEntity, executeEntityAction } from "@/lib/api";
import { forRoles, lampName, type HomeLamp } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import type { EntityInfo } from "@/lib/types";
import { MOODS, type LightTarget, type Mood } from "@/lib/moods";
import { cn } from "@/lib/utils";

const NO_LAMPS: HomeLamp[] = [];

function rgbToCss(rgb: [number, number, number] | null | undefined, opacity = 1): string {
  if (!rgb) return `rgba(255,215,0,${opacity})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${opacity})`;
}

function kelvinToRgb(k: number | null | undefined): [number, number, number] {
  if (!k) return [255, 210, 140];
  const t = Math.max(1000, Math.min(40000, k)) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const clamp = (v: number) => Math.round(Math.max(0, Math.min(255, v)));
  return [clamp(r), clamp(g), clamp(b)];
}

function lightTargetColor(entity: EntityInfo | undefined): [number, number, number] {
  if (!entity) return [180, 180, 180];
  const shown = shownLight(entity);
  if (!shown) return [255, 210, 140];
  if ("kelvin" in shown) return kelvinToRgb(shown.kelvin);
  // a little cream, as on the colour tiles: full-strength colours are too loud for the page
  const cream = [255, 241, 220];
  return shown.rgb.map((c, i) => Math.round(c * 0.78 + cream[i] * 0.22)) as [number, number, number];
}

function lightGradient(rgb: [number, number, number], brightness_pct: number): string {
  const a = Math.max(0.25, brightness_pct / 100);
  return `linear-gradient(135deg, rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a}) 0%, rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a * 0.45}) 60%, rgba(0,0,0,0.35) 100%), #1a1614`;
}

function brightnessPct(entity: EntityInfo | undefined): number {
  if (!entity || entity.state !== "on") return 0;
  if (entity.brightness == null) return 100;
  return Math.round((entity.brightness / 255) * 100);
}

// ---------- Icons ----------

function LampIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 3h8l2 7H6L8 3Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 10v7" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 17h8" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M10 17v4h4v-4" />
    </svg>
  );
}

function BedIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 18V7" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 18v-5a3 3 0 0 0-3-3H3" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 18h18" />
      <circle cx="7.5" cy="12" r="1.5" />
    </svg>
  );
}

function PlugIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 3v4m6-4v4M6 7h12v3a6 6 0 0 1-6 6v0a6 6 0 0 1-6-6V7Zm6 9v5" />
    </svg>
  );
}

function PowerIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v9" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 6.5A7 7 0 1 0 16.5 6.5" />
    </svg>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 1 1-3.3-6.9" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 4v5h-5" />
    </svg>
  );
}

// ---------- Sub-components ----------

interface MoodCardProps {
  mood: Mood;
  active: boolean;
  onClick: () => void;
  delay?: number;
}

function MoodCard({ mood, active, onClick, delay = 0 }: MoodCardProps) {
  // Tint the card with the scene's gradient veiled behind a dark overlay.
  // Inactive cards get a heavier veil (just a hint of colour); active cards
  // lift the veil so the scene tint pops.
  const veil = active ? "rgba(8,8,12,0.55)" : "rgba(10,10,14,0.82)";
  const cardBackground = `linear-gradient(${veil}, ${veil}), ${mood.gradient}`;

  return (
    <BlurFade delay={delay}>
      <motion.button
        whileTap={{ scale: 0.96 }}
        onClick={onClick}
        title={mood.description}
        className={cn(
          "group relative aspect-square w-full rounded-2xl border text-left transition-all overflow-hidden backdrop-blur-sm",
          active
            ? "border-white/60 ring-2 ring-white/40 shadow-lg shadow-black/50"
            : "border-white/10 hover:border-white/25",
        )}
        style={{ background: cardBackground }}
      >
        <div className="relative flex h-full w-full flex-col items-center justify-between p-3">
          <div className="flex-1 flex items-center justify-center w-full">
            <div
              className={cn(
                "relative aspect-square overflow-hidden rounded-full transition-transform",
                active ? "w-[68%] ring-2 ring-white/70" : "w-[62%] ring-1 ring-white/10",
                "group-hover:scale-105",
              )}
              style={{
                // Gradient lives on the wrapper so it acts as a fallback
                // while the photo loads (or if it fails to load entirely).
                background: mood.gradient,
                boxShadow: active
                  ? "0 0 24px rgba(255,255,255,0.15), inset 0 0 20px rgba(0,0,0,0.25)"
                  : "inset 0 0 20px rgba(0,0,0,0.35)",
              }}
            >
              {mood.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={mood.image}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 h-full w-full object-cover"
                  onError={(e) => {
                    // Hide broken images so the gradient fallback shows.
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
              )}
              {/* Subtle inner shadow to anchor the circle onto the card */}
              <div
                className="pointer-events-none absolute inset-0 rounded-full"
                style={{ boxShadow: "inset 0 0 18px rgba(0,0,0,0.35)" }}
              />
            </div>
          </div>
          <div className="pt-1 text-center text-[11px] sm:text-xs font-medium text-white/95 leading-tight line-clamp-2 w-full">
            {mood.name}
          </div>
        </div>
      </motion.button>
    </BlurFade>
  );
}

interface LightCardProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  isOn: boolean;
  brightnessPct: number;
  color: [number, number, number];
  unavailable?: boolean;
  badge?: string;
  dimmable?: boolean;
  onToggle: () => void;
  onBrightnessChange?: (pct: number) => void;
  children?: React.ReactNode;
  expanded: boolean;
  onExpand: () => void;
}

function LightCard({
  title,
  subtitle,
  icon,
  isOn,
  brightnessPct,
  color,
  unavailable,
  badge,
  dimmable = true,
  onToggle,
  onBrightnessChange,
  children,
  expanded,
  onExpand,
}: LightCardProps) {
  // Local slider state so the user's drag position isn't overwritten by
  // late-arriving server updates. Resync from the prop after the user has
  // stopped interacting for a beat.
  const [localPct, setLocalPct] = useState(brightnessPct);
  const lastTouchRef = useRef(0);

  useEffect(() => {
    if (Date.now() - lastTouchRef.current > 1500) {
      setLocalPct(brightnessPct);
    }
  }, [brightnessPct]);

  const handleSlider = (v: number) => {
    lastTouchRef.current = Date.now();
    setLocalPct(v);
    onBrightnessChange?.(v);
  };

  const displayPct = localPct;
  const bg = isOn ? lightGradient(color, displayPct) : "rgba(255,255,255,0.03)";
  const accent = rgbToCss(color, isOn ? 1 : 0.4);

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border transition-all shadow-sm",
        isOn ? "border-white/20" : "border-border bg-card hover:border-border/80",
        unavailable && "opacity-50",
      )}
      style={isOn ? { background: bg } : undefined}
    >
      {isOn && (
        <div
          className="absolute -top-20 -right-10 h-56 w-56 rounded-full blur-3xl pointer-events-none"
          style={{ background: rgbToCss(color, 0.35) }}
        />
      )}
      <div className="relative flex items-center gap-3 p-4">
        <button
          type="button"
          onClick={dimmable ? onExpand : onToggle}
          disabled={unavailable}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-expanded={dimmable ? expanded : undefined}
        >
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors"
            style={{
              borderColor: isOn ? accent : "var(--border)",
              color: isOn ? "#fff" : "currentColor",
              background: isOn ? rgbToCss(color, 0.35) : "var(--bg-elevated)",
            }}
          >
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <div className={cn("truncate text-sm font-semibold", isOn ? "text-white" : "text-foreground")}>
                {title}
              </div>
              {badge && (
                <span className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider border font-medium",
                  isOn ? "border-white/20 bg-black/40 text-white/80" : "border-border bg-elevated text-subtle-taupe"
                )}>
                  {badge}
                </span>
              )}
            </div>
            <div className={cn("truncate text-xs mt-0.5", isOn ? "text-white/80" : "text-subtle-taupe")}>
              {unavailable ? "Unavailable" : subtitle}
            </div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => {
            if (!unavailable) onToggle();
          }}
          disabled={unavailable}
          aria-label={isOn ? "Turn off" : "Turn on"}
          className={cn(
            "relative h-7 w-12 shrink-0 rounded-full transition-colors border cursor-pointer",
            isOn ? "border-transparent" : "border-border bg-neutral-300 dark:bg-neutral-700",
          )}
          style={isOn ? { background: accent } : undefined}
        >
          <span
            className={cn(
              "absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all shadow-xs",
              isOn ? "left-[22px]" : "left-0.5",
            )}
          />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {dimmable && expanded && !unavailable && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="relative overflow-hidden"
          >
            <div className="px-4 pb-4 pt-0 space-y-3">
              <div>
                <div className="flex items-center justify-between text-[11px] text-white/70 mb-1">
                  <span>Brightness</span>
                  <span className="font-mono">{displayPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={displayPct}
                  onChange={(e) => handleSlider(parseInt(e.target.value, 10))}
                  className="light-slider w-full"
                  style={{
                    background: `linear-gradient(to right, ${accent} 0%, ${accent} ${displayPct}%, rgba(255,255,255,0.12) ${displayPct}%)`,
                  }}
                />
              </div>
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------- Page ----------

export default function LightsPage() {
  const { data, refresh } = useEntities(10_000);
  const { home } = useHome();
  const lamps = home?.lamps ?? NO_LAMPS;
  const nameOf = useCallback(
    (id: string) => {
      const lamp = lamps.find((l) => l.entity_id === id);
      return lamp ? lampName(lamp) : id;
    },
    [lamps],
  );
  const colours = useLampColours(refresh, nameOf);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [activeMood, setActiveMood] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const waiting = timers.current;
    return () => waiting.forEach((timer) => clearTimeout(timer));
  }, []);

  const entities = useMemo(() => {
    const all = Object.values(data?.domains ?? {}).flatMap((d) => d?.entities ?? []);
    return Object.fromEntries(lamps.map((lamp) => [lamp.entity_id, all.find((e) => e.entity_id === lamp.entity_id)]));
  }, [data, lamps]);
  const dimming = Object.fromEntries(lamps.filter((l) => l.dims).map((l) => [l.entity_id, entities[l.entity_id]]));

  const lampsOn = lamps.filter((l) => entities[l.entity_id]?.state === "on");
  const dimmingOn = lampsOn.filter((l) => l.dims);
  const lightsOnCount = lampsOn.length;
  const masterOn = lightsOnCount > 0;
  const avgBrightness =
    dimmingOn.length === 0
      ? 0
      : Math.round(dimmingOn.reduce((sum, l) => sum + brightnessPct(entities[l.entity_id]), 0) / dimmingOn.length);

  // ------ lamp commands ------
  const setLamp = useCallback(
    (lamp: HomeLamp, action: "turn_on" | "turn_off") =>
      lamp.dims ? toggleEntity(lamp.entity_id, action) : executeEntityAction(lamp.entity_id, action),
    [],
  );

  const toggleLamp = useCallback(
    async (lamp: HomeLamp) => {
      setBusy(true);
      try {
        if (lamp.dims) await toggleEntity(lamp.entity_id);
        else await setLamp(lamp, entities[lamp.entity_id]?.state === "on" ? "turn_off" : "turn_on");
        setTimeout(refresh, lamp.dims ? 700 : 400);
      } finally {
        setBusy(false);
      }
    },
    [entities, setLamp, refresh],
  );

  const setBulbBrightness = useCallback(
    (entityId: string, pct: number) => {
      clearTimeout(timers.current.get(entityId));
      timers.current.set(
        entityId,
        setTimeout(async () => {
          try {
            await setLightState(entityId, { brightness: Math.round((pct / 100) * 255) });
            setTimeout(refresh, 700);
          } catch {
            /* ignore */
          }
        }, 200),
      );
    },
    [refresh],
  );

  // ------ mood application ------
  const moodJobs = home ? forRoles<keyof Pick<Mood, "bedside" | "main">>(home, { bedside_light: "bedside", main_light: "main" }) : [];

  const applyMood = async (mood: Mood) => {
    setActiveMood(mood.id);
    setBusy(true);
    try {
      await Promise.allSettled(
        moodJobs.map(({ lamp, want }) => {
          const target: LightTarget = mood[want];
          if (!target.on) return setLamp(lamp, "turn_off");
          if (!lamp.dims) return setLamp(lamp, "turn_on");
          return setLightState(lamp.entity_id, {
            brightness: Math.max(1, Math.round((target.brightness_pct / 100) * 255)),
            ...(target.rgb_color && { rgb_color: target.rgb_color }),
            ...(target.color_temp_kelvin && { color_temp_kelvin: target.color_temp_kelvin }),
          });
        }),
      );
    } finally {
      setBusy(false);
      setTimeout(refresh, 900);
    }
  };

  // ------ master controls ------
  const masterToggle = async () => {
    setBusy(true);
    try {
      const found = lamps.filter((l) => entities[l.entity_id] && (entities[l.entity_id]?.state === "on") === masterOn);
      await Promise.allSettled(found.map((l) => setLamp(l, masterOn ? "turn_off" : "turn_on")));
    } finally {
      setBusy(false);
      setTimeout(refresh, 900);
    }
  };

  const masterBrightness = (pct: number) => dimmingOn.forEach((l) => setBulbBrightness(l.entity_id, pct));

  // Clear active mood when lights change by user outside the mood picker
  useEffect(() => {
    if (activeMood) {
      const t = setTimeout(() => setActiveMood(null), 15_000);
      return () => clearTimeout(t);
    }
  }, [activeMood]);

  const masterAccentColor: [number, number, number] = !masterOn
    ? [160, 160, 160]
    : dimmingOn.length > 0
      ? lightTargetColor(entities[dimmingOn[0].entity_id])
      : [255, 215, 0];
  const masterAccent = rgbToCss(masterAccentColor, 0.95);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6 pb-28">
      <BlurFade delay={0}>
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-border">
          <div>
            <div className="text-xs uppercase tracking-widest text-[#F27A24] font-semibold font-sans">
              {home?.room ?? "Lights"}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight mt-0.5">Lights &amp; Moods</h1>
            <p className="mt-1 text-sm text-subtle-taupe">
              {lightsOnCount > 0
                ? `${lightsOnCount} on · ${avgBrightness}% avg`
                : "All lights off"}
            </p>
          </div>
          <button
            onClick={() => refresh()}
            aria-label="Refresh"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-subtle-taupe hover:text-foreground hover:bg-hover shadow-xs transition-colors"
          >
            <RefreshIcon className="h-4 w-4" />
          </button>
        </div>
      </BlurFade>

      {/* Master dimmer pill */}
      <BlurFade delay={0.05}>
        <div
          className={cn(
            "relative overflow-hidden rounded-full border px-4 py-3 flex items-center gap-3 shadow-sm transition-all",
            masterOn ? "border-white/20" : "border-border bg-card",
          )}
          style={{
            background: masterOn
              ? `linear-gradient(90deg, ${rgbToCss(masterAccentColor, 0.45)} 0%, ${rgbToCss(masterAccentColor, 0.18)} 100%), #1a1614`   // dark under the tint: the text on it is white in both themes
              : undefined,
          }}
        >
          <button
            onClick={masterToggle}
            disabled={busy}
            aria-label="Master power"
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-full border transition-colors cursor-pointer",
              masterOn
                ? "border-white/30 bg-white/20 text-white"
                : "border-border bg-elevated text-subtle-taupe hover:text-foreground",
            )}
          >
            <PowerIcon className="h-5 w-5" />
          </button>
          <div className="flex-1">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className={masterOn ? "text-white/80" : "text-subtle-taupe"}>All lights</span>
              <span className={cn("font-mono font-medium", masterOn ? "text-white" : "text-foreground")}>{avgBrightness}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={avgBrightness}
              onChange={(e) => masterBrightness(parseInt(e.target.value, 10))}
              disabled={!masterOn}
              className="light-slider w-full"
              style={{
                background: `linear-gradient(to right, ${masterAccent} 0%, ${masterAccent} ${avgBrightness}%, ${masterOn ? "rgba(255,255,255,0.15)" : "var(--border)"} ${avgBrightness}%)`,
              }}
            />
          </div>
        </div>
      </BlurFade>

      <BlurFade delay={0.08}>
        <ColourSection colours={colours} entities={dimming} />
      </BlurFade>

      {/* Moods */}
      {moodJobs.length > 0 && (
      <div>
        <BlurFade delay={0.1}>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[11px] uppercase tracking-widest text-neutral-500 font-mono">
              Moods
            </h2>
            <span className="text-[11px] text-neutral-600 font-mono">
              {MOODS.length} presets
            </span>
          </div>
        </BlurFade>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {MOODS.map((mood, i) => (
            <MoodCard
              key={mood.id}
              mood={mood}
              active={activeMood === mood.id}
              onClick={() => applyMood(mood)}
              delay={0.12 + i * 0.02}
            />
          ))}
        </div>
      </div>
      )}

      {/* Individual lights */}
      <div>
        <BlurFade delay={0.2}>
          <h2 className="mb-3 text-[11px] uppercase tracking-widest text-neutral-500 font-mono">
            Lights
          </h2>
        </BlurFade>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-2">
          {lamps.map((lamp, i) => {
            const id = lamp.entity_id;
            const entity = entities[id];
            const isOn = entity?.state === "on";
            const Icon = !lamp.dims ? PlugIcon : lamp.role === "bedside_light" ? BedIcon : LampIcon;
            const how = lamp.dims ? "" : " · On/off only";
            return (
              <BlurFade key={id} delay={0.22 + i * 0.03}>
                <LightCard
                  title={lampName(lamp)}
                  badge={id.startsWith("switch.") ? "Plug" : undefined}
                  subtitle={!entity ? "Not found" : isOn ? (lamp.dims ? `On · ${brightnessPct(entity)}%` : `On${how}`) : `Off${how}`}
                  icon={<Icon className="h-5 w-5" />}
                  isOn={isOn}
                  brightnessPct={lamp.dims ? brightnessPct(entity) : isOn ? 100 : 0}
                  color={lamp.dims ? lightTargetColor(entity) : [255, 190, 110]}
                  unavailable={!entity || entity.state === "unavailable"}
                  dimmable={lamp.dims}
                  onToggle={() => toggleLamp(lamp)}
                  onBrightnessChange={(pct) => setBulbBrightness(id, pct)}
                  expanded={expanded === id}
                  onExpand={() => setExpanded(expanded === id ? null : id)}
                >
                  <ColourRow colours={colours} lampId={id} entity={entity} />
                </LightCard>
              </BlurFade>
            );
          })}
        </div>
      </div>
    </div>
  );
}
