"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader, Slider, Switch } from "@/components/ui";
import { useLampColours } from "@/components/homesphere/LampColours";
import { useEntities } from "@/lib/hooks/useEntities";
import { brightnessValue, percentOf } from "@/lib/brightness";
import { choiceForLamp, choiceForRoom } from "@/lib/colours";
import { setLightState, toggleEntity, executeEntityAction } from "@/lib/api";
import { forRoles, lampName, type HomeLamp } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import type { ColourChoice, EntityInfo } from "@/lib/types";
import { MOODS, type LightTarget, type Mood } from "@/lib/moods";
import { cn } from "@/lib/utils";

const NO_LAMPS: HomeLamp[] = [];
/** The `where` that useLampColours reads as every lamp at once. */
const EVERY_LAMP = "all";

function brightnessPct(entity: EntityInfo | undefined): number {
  return entity?.state === "on" ? percentOf(entity) : 0;
}

// ---------- Parts ----------

function LampGlyph({ lamp }: { lamp: HomeLamp }) {
  const path = !lamp.dims
    ? "M9 3v4m6-4v4M6 7h12v3a6 6 0 0 1-12 0zM12 16v5"
    : lamp.role === "bedside_light"
      ? "M8 4h8l2 7H6zM12 11v8M8 20h8"
      : "M7 4h7l2 6H5zM10.5 10v4l5 3v3M9 20h11";
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** A slider's own value, so a drag isn't overwritten by late server updates. It follows the server again after a beat. */
function useDragValue(value: number) {
  const [local, setLocal] = useState(value);
  const lastTouch = useRef(0);
  useEffect(() => {
    if (Date.now() - lastTouch.current > 1500) setLocal(value);
  }, [value]);
  const drag = useCallback((next: number) => {
    lastTouch.current = Date.now();
    setLocal(next);
  }, []);
  return [local, drag] as const;
}

function LampRow({
  lamp,
  entity,
  onToggle,
  onBrightnessChange,
}: {
  lamp: HomeLamp;
  entity: EntityInfo | undefined;
  onToggle: () => void;
  onBrightnessChange: (pct: number) => void;
}) {
  const isOn = entity?.state === "on";
  const unavailable = !entity || entity.state === "unavailable";
  const pct = lamp.dims ? brightnessPct(entity) : 0;
  const name = lampName(lamp);

  const [localPct, drag] = useDragValue(pct);

  const how = lamp.dims ? "" : lamp.entity_id.startsWith("switch.") ? " · plug, on or off" : " · on or off only";
  const state = !entity
    ? "Not found"
    : entity.state === "unavailable"
      ? "Unavailable"
      : isOn
        ? lamp.dims
          ? `${localPct}%`
          : `On${how}`
        : `Off${how}`;

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-track">
        <LampGlyph lamp={lamp} />
      </span>
      <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
        <p className="truncate font-semibold">{name}</p>
        <p className="truncate text-[13px] tabular-nums text-ink-muted">{state}</p>
      </div>
      {lamp.dims && (
        <Slider
          label={`${name} brightness`}
          value={localPct}
          disabled={unavailable}
          onChange={(v) => {
            drag(v);
            onBrightnessChange(v);
          }}
          className="order-last basis-full sm:order-none sm:basis-0 sm:flex-1"
        />
      )}
      <Switch checked={isOn} onChange={onToggle} disabled={unavailable} label={name} className={cn(!lamp.dims && "sm:ml-auto")} />
    </li>
  );
}

/** One colour as a shaded ball. The colours are the lamps' own. */
function Dot({ colours }: { colours: string[] }) {
  return (
    <span
      aria-hidden="true"
      className="block h-8 w-8 shrink-0 rounded-full shadow-md"
      style={{
        background: `radial-gradient(circle at 32% 26%, rgb(255 255 255 / 0.7), rgb(255 255 255 / 0) 45%), linear-gradient(135deg, ${colours[0]}, ${colours[colours.length - 1]})`,
      }}
    />
  );
}

/** The colour taps for one lamp, or for every colour lamp at once. */
function ColourDots({
  colours,
  where,
  marked,
  entities,
  className,
}: {
  colours: ReturnType<typeof useLampColours>;
  where: string;
  marked: (choices: ColourChoice[]) => string | null;
  entities: (choice: ColourChoice) => string[];
  className?: string;
}) {
  const { choices, running, message, pick, retry } = colours;

  if (choices === undefined) return <p className="text-[13px] text-ink-muted">Loading colours…</p>;
  if (choices === null)
    return (
      <p className="text-[13px] text-ink-muted">
        Colours are not available right now{" "}
        <button type="button" onClick={retry} className="ml-1 min-h-11 min-w-11 font-semibold text-ink underline">
          Try again
        </button>
      </p>
    );

  const pending = running && (running.where === where || running.where === EVERY_LAMP) ? running.id : null;
  const current = pending ?? marked(choices);

  return (
    <div>
      <div className={cn("grid grid-cols-5 gap-1", className)}>
        {choices.map((choice) => {
          const swatches = entities(choice);
          if (swatches.length === 0) return null;
          return (
            <button
              key={choice.id}
              type="button"
              onClick={() => pick(choice, where)}
              disabled={running !== null}
              aria-pressed={current === choice.id}
              aria-busy={running?.where === where && running.id === choice.id}
              className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl py-1.5 aria-busy:animate-pulse aria-pressed:bg-track aria-pressed:font-semibold disabled:cursor-default"
            >
              <Dot colours={swatches} />
              <span className="max-w-full truncate text-[13px]">{choice.name}</span>
            </button>
          );
        })}
      </div>
      <p role="status" className={cn("text-[13px] text-ink-muted", message?.where === where && "mt-2")}>
        {message?.where === where ? message.text : null}
      </p>
    </div>
  );
}

function MoodTile({ mood, active, onClick }: { mood: Mood; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={mood.description}
      aria-pressed={active}
      className="tile flex min-h-16 min-w-0 items-center gap-3 !p-2.5 text-left aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-tint"
    >
      {/* The gradient shows while the photo loads, or if it cannot be loaded. */}
      <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded-full" style={{ background: mood.gradient }}>
        {mood.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={mood.image}
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover"
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
        )}
      </span>
      <span className="min-w-0 text-sm font-semibold leading-tight">{mood.name}</span>
    </button>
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
            await setLightState(entityId, { brightness: brightnessValue(entities[entityId], pct) });
            setTimeout(refresh, 700);
          } catch {
            /* ignore */
          }
        }, 200),
      );
    },
    [entities, refresh],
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
            brightness: brightnessValue(entities[lamp.entity_id], target.brightness_pct),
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

  const [masterPct, dragMaster] = useDragValue(avgBrightness);
  const masterBrightness = (pct: number) => {
    dragMaster(pct);
    dimmingOn.forEach((l) => setBulbBrightness(l.entity_id, pct));
  };

  // Clear active mood when lights change by user outside the mood picker
  useEffect(() => {
    if (activeMood) {
      const t = setTimeout(() => setActiveMood(null), 15_000);
      return () => clearTimeout(t);
    }
  }, [activeMood]);

  const whole = (choice: ColourChoice) => choice.lamps.map((l) => l.swatch);
  const colourLamps = lamps.filter((l) => colours.choices?.some((c) => c.lamps.some((x) => x.entity_id === l.entity_id)));

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Lights"
        sub={lightsOnCount > 0 ? `${lightsOnCount} on · ${avgBrightness}% average` : "All lights off"}
        right={
          <button type="button" onClick={() => refresh()} aria-label="Refresh" className="btn !px-0">
            <Icon name="refresh" size={18} />
          </button>
        }
      />

      <Card tone="lights">
        <CardTitle
          right={
            <button type="button" onClick={masterToggle} disabled={busy} className="btn !text-ink">
              {masterOn ? "All off" : "All on"}
            </button>
          }
        >
          {home?.room ?? "Lights"}
        </CardTitle>

        {lamps.length === 0 ? (
          <Empty message={home ? "No lamps are set up" : "Loading lamps…"} />
        ) : (
          <ul className="space-y-3">
            {lamps.map((lamp) => (
              <LampRow
                key={lamp.entity_id}
                lamp={lamp}
                entity={entities[lamp.entity_id]}
                onToggle={() => toggleLamp(lamp)}
                onBrightnessChange={(pct) => setBulbBrightness(lamp.entity_id, pct)}
              />
            ))}
          </ul>
        )}

        {lamps.some((l) => l.dims) && (
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
            <p className="text-[13px] text-ink-muted sm:w-[13.75rem] sm:shrink-0">
              All lamps together <span className="tabular-nums">{masterPct}%</span>
            </p>
            <Slider
              label="All lamps brightness"
              value={masterPct}
              onChange={masterBrightness}
              disabled={!masterOn}
              className="basis-full sm:basis-0 sm:flex-1"
            />
          </div>
        )}

        {(!colours.choices || colours.choices.length > 0) && lamps.some((l) => l.dims) && (
          <div className="mt-4">
            <h3 className="mb-1 text-[13px] text-ink-muted">Colour for all lamps</h3>
            <ColourDots
              colours={colours}
              where={EVERY_LAMP}
              marked={(choices) => choiceForRoom(dimming, choices)}
              entities={whole}
              className="md:grid-cols-10"
            />
          </div>
        )}
      </Card>

      {colourLamps.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {colourLamps.map((lamp) => (
            <Card key={lamp.entity_id}>
              <CardTitle>{lampName(lamp)} colour</CardTitle>
              <ColourDots
                colours={colours}
                where={lamp.entity_id}
                marked={(choices) => choiceForLamp(entities[lamp.entity_id], choices, lamp.entity_id)}
                entities={(choice) => choice.lamps.filter((l) => l.entity_id === lamp.entity_id).map((l) => l.swatch)}
              />
            </Card>
          ))}
        </div>
      )}

      {moodJobs.length > 0 && (
        <Card>
          <CardTitle>Moods</CardTitle>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {MOODS.map((mood) => (
              <MoodTile key={mood.id} mood={mood} active={activeMood === mood.id} onClick={() => applyMood(mood)} />
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
