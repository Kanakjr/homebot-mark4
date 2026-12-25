/** Lamp brightness. Lamps count it differently: WiZ lamps 0-255, all others 1-100. Same rules as the app's Lamps.swift. */
import type { EntityInfo } from "./types";

/** An unknown lamp counts 1-100. */
function usesByteScale(entity: EntityInfo | undefined): boolean {
  const model = entity?.attributes?.model;
  return typeof model === "string" && model.startsWith("WiZ");
}

const clamp = (percent: number) => Math.max(1, Math.min(100, Math.round(percent)));

/** What a lamp reports, as 1-100 percent. A lamp that says nothing counts as full. */
export function percentOf(entity: EntityInfo | undefined): number {
  const said = entity?.brightness ?? entity?.attributes?.brightness;
  const raw = typeof said === "number" ? said : 100;
  return clamp(usesByteScale(entity) ? (raw / 255) * 100 : raw);
}

/** The number to send this lamp for a percent. */
export function brightnessValue(entity: EntityInfo | undefined, percent: number): number {
  const p = clamp(percent);
  return usesByteScale(entity) ? Math.round((p / 100) * 255) : p;
}
