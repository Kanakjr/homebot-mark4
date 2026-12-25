/** The ten lamp colours: reading the list, and telling which one a lamp is showing. The list itself comes from core. */
import type { ColourChoice, ColourLamp, EntityInfo } from "./types";

// The whites a lamp can make, when it does not say itself.
const KELVIN_RANGE = [2500, 6500] as const;
const RGB_TOLERANCE = 24;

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

function kelvinRange(entity: EntityInfo): readonly [number, number] {
  const { min_color_temp_kelvin: low, max_color_temp_kelvin: high } = entity.attributes ?? {};
  return typeof low === "number" && typeof high === "number" && low > 0 && high > low ? [low, high] : KELVIN_RANGE;
}

/** The id of the choice one lamp is showing, or null. */
export function choiceForLamp(entity: EntityInfo | undefined, choices: ColourChoice[], lampId: string): string | null {
  if (entity?.state !== "on") return null;
  const shown = shownLight(entity);
  if (!shown) return null;
  const [low, high] = kelvinRange(entity);
  const clamp = (k: number) => Math.min(high, Math.max(low, k));

  let best: string | null = null;
  let bestGap = Infinity;
  for (const choice of choices) {
    const want = choice.lamps.find((l) => l.entity_id === lampId);
    let gap = Infinity;
    if ("kelvin" in shown) {
      if (want?.kelvin) gap = Math.abs(clamp(shown.kelvin) - clamp(want.kelvin));
    } else if (want?.rgb) {
      const difference = Math.max(...want.rgb.map((c, i) => Math.abs(c - shown.rgb[i])));
      if (difference <= RGB_TOLERANCE) gap = difference;
    }
    if (gap < bestGap) {
      best = choice.id;
      bestGap = gap;
    }
  }
  return best;
}

/** The choice every one of these lamps that is on is showing, or null. */
export function choiceForRoom(entities: Record<string, EntityInfo | undefined>, choices: ColourChoice[]): string | null {
  const shown = Object.keys(entities).filter((id) => entities[id]?.state === "on").map((id) =>
    choiceForLamp(entities[id], choices, id),
  );
  return shown.length > 0 && shown.every((id) => id === shown[0]) ? shown[0] : null;
}

/** What to send one lamp. Never a brightness: each lamp keeps its own, and they count it differently. */
export function lampParams(lamp: ColourLamp): { rgb_color: Rgb } | { color_temp_kelvin: number } {
  return lamp.rgb ? { rgb_color: lamp.rgb } : { color_temp_kelvin: lamp.kelvin as number };
}

/** Core can answer 200 and still say the lamp did not change. */
export function lampAnswered(reply: unknown): boolean {
  return record(record(reply).result).success !== false;
}

/** The line to show after a tap, or null when every lamp answered. */
export function failedMessage(lampNames: string[]): string | null {
  return lampNames.length === 0 ? null : `${lampNames.join(" and ")} did not answer`;
}
