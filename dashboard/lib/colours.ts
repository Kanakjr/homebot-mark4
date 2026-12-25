/** The ten lamp colours: reading the list, and telling which one a lamp is showing. The list itself comes from core. */
import type { ColourChoice, ColourLamp, EntityInfo } from "./types";

type Rgb = [number, number, number];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isRgb(value: unknown): value is Rgb {
  return Array.isArray(value) && value.length === 3 && value.every((c) => Number.isFinite(c) && c >= 0 && c <= 255);
}

function parseLamp(value: unknown): ColourLamp | null {
  const lamp = record(value);
  const entity_id = text(lamp.entity_id);
  const swatch = text(lamp.swatch);
  if (!entity_id || !swatch) return null;
  if (isRgb(lamp.rgb)) return { entity_id, swatch, rgb: lamp.rgb };
  if (typeof lamp.kelvin === "number" && lamp.kelvin > 0) return { entity_id, swatch, kelvin: lamp.kelvin };
  return null;
}

function parseChoice(value: unknown): ColourChoice | null {
  const choice = record(value);
  const id = text(choice.id);
  const name = text(choice.name);
  const kind = choice.kind;
  const lamps = (Array.isArray(choice.lamps) ? choice.lamps : []).map(parseLamp).filter((l): l is ColourLamp => l !== null);
  if (!id || !name || (kind !== "white" && kind !== "colour") || lamps.length === 0) return null;
  return { id, name, kind, lamps };
}

/** An empty list is a home without colour lamps. Anything unreadable throws, so that it is not taken for one. */
export function parseColours(reply: unknown): ColourChoice[] {
  const list = record(reply).colours;
  if (!Array.isArray(list)) throw new Error("The reply held no colours");
  const colours = list.map(parseChoice).filter((c): c is ColourChoice => c !== null);
  if (list.length > 0 && colours.length === 0) throw new Error("The reply held no usable colours");
  return colours;
}

/** What a lamp says it shows: a white, or a colour at full strength. A reported white wins. */
export function shownLight(entity: EntityInfo | undefined): { kelvin: number } | { rgb: Rgb } | null {
  if (!entity) return null;
  const attributes = entity.attributes ?? {};
  for (const kelvin of [entity.color_temp_kelvin, attributes.color_temp_kelvin, attributes.color_temp]) {
    if (typeof kelvin === "number" && kelvin > 0) return { kelvin };
  }
  const rgb = attributes.rgb_color;
  if (!isRgb(rgb)) return null;
  const largest = Math.max(...rgb);
  if (largest === 0) return null;
  return { rgb: rgb.map((c) => Math.round((c * 255) / largest)) as Rgb };
}
