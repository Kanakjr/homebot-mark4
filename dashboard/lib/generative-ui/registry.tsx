"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { defineRegistry } from "@json-render/react";
import { cn } from "@/lib/utils";
import { Slider } from "@/components/ui/Slider";
import { Switch } from "@/components/ui/Switch";
import { catalog } from "./catalog";
import { actionHandlers } from "./actions";
import { percentOf } from "@/lib/brightness";

export type EntityLookup = (id: string) => {
  entity_id: string;
  state: string;
  friendly_name: string;
  brightness?: number | null;
  current_temperature?: number | null;
  preset_mode?: string | null;
  preset_modes?: string[];
} | undefined;

let _entityLookup: EntityLookup = () => undefined;

export function setEntityLookup(fn: EntityLookup) {
  _entityLookup = fn;
}

let _onRefresh: (() => void) | undefined;
export function setOnRefresh(fn: (() => void) | undefined) {
  _onRefresh = fn;
}

function DeviceToggleImpl({
  entity_id,
  label,
}: {
  entity_id: string;
  label: string | null;
}) {
  const entity = _entityLookup(entity_id);
  const [optimisticOn, setOptimisticOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const prevState = useRef(entity?.state);

  useEffect(() => {
    if (entity?.state !== prevState.current) {
      prevState.current = entity?.state;
      setOptimisticOn(null);
    }
  }, [entity?.state]);

  const isOn =
    optimisticOn !== null ? optimisticOn : entity?.state === "on";
  const name = label || entity?.friendly_name || entity_id;

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    setOptimisticOn(!isOn);
    try {
      await actionHandlers.toggle_entity({
        entity_id,
        action: "toggle",
      });
      setTimeout(() => _onRefresh?.(), 1500);
    } catch {
      setOptimisticOn(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-11 items-center justify-between gap-2">
      <span className="min-w-0 truncate text-[15px]">{name}</span>
      <Switch checked={isOn} onChange={handleToggle} label={name} disabled={busy} />
    </div>
  );
}

function LightControlImpl({
  entity_id,
  label,
}: {
  entity_id: string;
  label: string | null;
}) {
  const entity = _entityLookup(entity_id);
  const isOn = entity?.state === "on";
  const currentBrt = isOn ? percentOf(entity) : 0;
  const [brightness, setBrightness] = useState(currentBrt);
  const [busy, setBusy] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const name = label || entity?.friendly_name || entity_id;

  useEffect(() => {
    setBrightness(currentBrt);
  }, [currentBrt]);

  const sendBrightness = useCallback(
    (pct: number) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(async () => {
        setBusy(true);
        try {
          await actionHandlers.set_light({
            entity_id,
            brightness: pct,
          });
          setTimeout(() => _onRefresh?.(), 800);
        } catch {
          /* ignore */
        } finally {
          setBusy(false);
        }
      }, 200);
    },
    [entity_id],
  );

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await actionHandlers.toggle_entity({
        entity_id,
        action: "toggle",
      });
      setBrightness(isOn ? 0 : currentBrt || 100);
      setTimeout(() => _onRefresh?.(), 800);
    } catch {
      /* ignore */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[15px] font-semibold">{name}</span>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[13px] tabular-nums text-ink-muted">{brightness}%</span>
          <Switch checked={isOn} onChange={handleToggle} label={name} disabled={busy} />
        </div>
      </div>
      <Slider
        value={brightness}
        onChange={(val) => {
          setBrightness(val);
          sendBrightness(val);
        }}
        label={`${name} brightness`}
        disabled={busy}
      />
    </div>
  );
}

function ClimateControlImpl({
  entity_id,
  label,
}: {
  entity_id: string;
  label: string | null;
}) {
  const entity = _entityLookup(entity_id);
  const isOn =
    entity?.state !== "off" && entity?.state !== "unavailable";
  const presetModes = entity?.preset_modes ?? [];
  const [activePreset, setActivePreset] = useState<string | null>(
    entity?.preset_mode ?? null,
  );
  const [busy, setBusy] = useState(false);
  const name = label || entity?.friendly_name || entity_id;

  useEffect(() => {
    if (entity?.preset_mode) setActivePreset(entity.preset_mode);
  }, [entity?.preset_mode]);

  const handleToggle = async () => {
    setBusy(true);
    try {
      await actionHandlers.toggle_entity({
        entity_id,
        action: isOn ? "turn_off" : "turn_on",
      });
      setTimeout(() => _onRefresh?.(), 1000);
    } catch {
      /* ignore */
    } finally {
      setBusy(false);
    }
  };

  const handlePreset = async (mode: string) => {
    setActivePreset(mode);
    setBusy(true);
    try {
      await actionHandlers.set_climate({
        entity_id,
        preset_mode: mode,
        temperature: null,
      });
      setTimeout(() => _onRefresh?.(), 1000);
    } catch {
      setActivePreset(entity?.preset_mode ?? null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[15px] font-semibold">{name}</span>
        <Switch checked={isOn} onChange={handleToggle} label={name} disabled={busy} />
      </div>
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
      {entity?.current_temperature != null && (
        <p className="text-[13px] text-ink-muted">
          Now <span className="text-[15px] font-semibold tabular-nums text-ink">{entity.current_temperature}&deg;C</span>
        </p>
      )}
    </div>
  );
}

const GAP_MAP = { sm: "gap-1.5", md: "gap-3", lg: "gap-5" };

export const { registry, handlers } = defineRegistry(catalog, {
  components: {
    // The root card has no box of its own (whoever renders the spec draws one); cards inside it do.
    Card: ({ props, children }) => (
      <div
        className={cn(
          "min-w-0 rounded-tile border border-border [.genui>&]:border-0 [.genui>&]:p-0",
          props.padding === "sm" ? "p-2" : props.padding === "lg" ? "p-5" : "p-3",
        )}
      >
        {props.title && (
          <h3 className="card-title mb-3">
            {props.title}
          </h3>
        )}
        {children}
      </div>
    ),

    Stack: ({ props, children }) => (
      <div
        className={cn(
          "flex",
          props.direction === "horizontal"
            ? "flex-row items-center"
            : "flex-col",
          GAP_MAP[props.gap ?? "md"],
        )}
      >
        {children}
      </div>
    ),

    Grid: ({ props, children }) => {
      const cols = props.columns ?? 2;
      return (
        <div
          className={cn("grid", GAP_MAP[props.gap ?? "md"])}
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          }}
        >
          {children}
        </div>
      );
    },

    DeviceToggle: ({ props }) => (
      <DeviceToggleImpl
        entity_id={props.entity_id}
        label={props.label}
      />
    ),

    LightControl: ({ props }) => (
      <LightControlImpl
        entity_id={props.entity_id}
        label={props.label}
      />
    ),

    ClimateControl: ({ props }) => (
      <ClimateControlImpl
        entity_id={props.entity_id}
        label={props.label}
      />
    ),

    StatCard: ({ props }) => (
      <div className="tile min-w-0">
        <p className="truncate text-[13px] text-ink-muted">
          {props.label}
        </p>
        <div className="mt-1">
          <span className="text-2xl font-bold tabular-nums">
            {props.value}
          </span>
          {props.unit && (
            <span className="ml-1 text-sm text-ink-muted">
              {props.unit}
            </span>
          )}
        </div>
      </div>
    ),

    SensorReading: ({ props }) => {
      const entity = _entityLookup(props.entity_id);
      const name = props.label || entity?.friendly_name || props.entity_id;
      return (
        <div className="tile min-w-0">
          <p className="truncate text-[13px] text-ink-muted">{name}</p>
          <p className="mt-1 text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">
            {entity?.state ?? "--"}
          </p>
        </div>
      );
    },

    ActionButton: ({ props }) => {
      const [busy, setBusy] = useState(false);
      const handleClick = async () => {
        if (busy) return;
        setBusy(true);
        try {
          const handler =
            actionHandlers[
              props.action_type as keyof typeof actionHandlers
            ];
          if (handler) {
            await (handler as (p: Record<string, unknown>) => Promise<void>)(
              (props.action_params as Record<string, unknown>) ?? {},
            );
            setTimeout(() => _onRefresh?.(), 1000);
          }
        } catch {
          /* ignore */
        } finally {
          setBusy(false);
        }
      };

      return (
        <button
          type="button"
          onClick={handleClick}
          disabled={busy}
          className={props.variant === "ghost" ? "btn-quiet" : props.variant === "secondary" ? "btn" : "btn-main"}
        >
          {props.label}
        </button>
      );
    },

    DataTable: ({ props }) => (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead className="border-b border-border">
            <tr>
              {props.columns.map((col, i) => (
                <th
                  key={i}
                  className="px-2 py-1.5 text-left font-semibold"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className="border-t border-border px-2 py-1.5"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),

    TextInput: ({ props }) => (
      <div>
        {props.label && (
          <label className="mb-1 block text-[13px] text-ink-muted">
            {props.label}
          </label>
        )}
        <input
          aria-label={props.label ?? props.placeholder ?? "Text"}
          type={props.field_type ?? "text"}
          placeholder={props.placeholder ?? ""}
          className="min-h-11 w-full rounded-tile bg-track px-3.5 text-[15px] text-ink placeholder:text-ink-muted"
        />
      </div>
    ),

    SelectInput: ({ props }) => (
      <div>
        {props.label && (
          <label className="mb-1 block text-[13px] text-ink-muted">
            {props.label}
          </label>
        )}
        <select aria-label={props.label ?? "Choose"} className="min-h-11 w-full rounded-tile bg-track px-3.5 text-[15px] text-ink">
          {props.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    ),
  },

  actions: {
    toggle_entity: async (params) => {
      await actionHandlers.toggle_entity(
        params as {
          entity_id: string;
          action: "toggle" | "turn_on" | "turn_off";
        },
      );
    },
    set_light: async (params) => {
      await actionHandlers.set_light(
        params as { entity_id: string; brightness: number | null },
      );
    },
    set_climate: async (params) => {
      await actionHandlers.set_climate(
        params as {
          entity_id: string;
          preset_mode: string | null;
          temperature: number | null;
        },
      );
    },
    activate_scene: async (params) => {
      await actionHandlers.activate_scene(
        params as { scene_id: string },
      );
    },
  },
});
