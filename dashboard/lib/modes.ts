/** Reading the /api/modes replies, and what to say after a mode was run. */

import type { Mode, ModeLamp, ModeRunResult, ModesResponse } from "./types";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function parseLamp(value: unknown): ModeLamp | null {
  const lamp = record(value);
  if (!text(lamp.entity_id) || typeof lamp.on !== "boolean") return null;
  return {
    entity_id: text(lamp.entity_id),
    on: lamp.on,
    ...(typeof lamp.percent === "number" && { percent: lamp.percent }),
    ...(typeof lamp.kelvin === "number" && { kelvin: lamp.kelvin }),
  };
}

function parseMode(value: unknown): Mode | null {
  const mode = record(value);
  const id = text(mode.id);
  const name = text(mode.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    icon: text(mode.icon),
    symbol: text(mode.symbol),
    detail: text(mode.detail),
    lamps: (Array.isArray(mode.lamps) ? mode.lamps : []).map(parseLamp).filter((l): l is ModeLamp => l !== null),
    purifier: text(mode.purifier) || null,
  };
}

/** An empty list is a home without lamps. Anything unreadable throws, so that it is not taken for one. */
export function parseModes(reply: unknown): ModesResponse {
  const body = record(reply);
  if (!Array.isArray(body.modes)) throw new Error("The reply held no modes");
  const modes = body.modes.map(parseMode).filter((m): m is Mode => m !== null);
  if (body.modes.length > 0 && modes.length === 0) throw new Error("The reply held no usable modes");
  const active = modes.some((m) => m.id === body.active) ? (body.active as string) : null;
  return { active, modes };
}

export function parseRunResult(reply: unknown): ModeRunResult {
  const body = record(reply);
  const status = body.status;
  if (status !== "ok" && status !== "partial" && status !== "failed") throw new Error("The reply had no status");
  return {
    status,
    mode: text(body.mode),
    name: text(body.name),
    failed: (Array.isArray(body.failed) ? body.failed : []).map(text).filter(Boolean),
    active: text(body.active) || null,
  };
}
