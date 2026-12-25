/** What a lamp shows, and what to send it. The same rules as the app's Lamps.swift. */
import { brightnessValue, percentOf } from "./brightness.ts";
import { shownLight } from "./colours.ts";
import type { HomeLamp } from "./home";
import type { ColourChoice, ColourLamp, EntityInfo, Mode } from "./types";

type Rgb = [number, number, number];
/** One of HomeBot's choices by id, or a colour of no name (null when the lamp does not say which). */
export type Colour = string | Rgb | null;
export interface LampState {
  on: boolean;
  percent: number;
  colour: Colour;
}

const NEAR = 24;
const GREY = "#C9CCD6";
const distance = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const clamp = (v: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, v));

export const isAvailable = (e: EntityInfo | undefined): e is EntityInfo =>
  !!e && !["unavailable", "unknown", "offline"].includes(e.state) && e.attributes?.available !== false;

/** A lamp on a plug has no colour of its own, so it borrows the first lamp's. */
export function lookOf(choice: ColourChoice | undefined, lamp: HomeLamp): ColourLamp | undefined {
  return choice?.lamps.find((l) => l.entity_id === lamp.entity_id) ?? (lamp.dims ? undefined : choice?.lamps[0]);
}
/** Colour and warm light switch the accent lamp off (HomeBot does the same by itself). */
export const quietsAccent = (c: ColourChoice) => c.lamps.some((l) => l.rgb || (l.kelvin !== undefined && l.kelvin <= 2700));

function kelvinRange(e: EntityInfo | undefined): readonly [number, number] {
  const low = Number(e?.attributes?.min_color_temp_kelvin) || 2500;
  return [low, Math.max(low, Number(e?.attributes?.max_color_temp_kelvin) || 6500)];
}

function nearestWhite(kelvin: number, lamp: HomeLamp, e: EntityInfo | undefined, choices: ColourChoice[]): Colour {
  const range = kelvinRange(e);
  let best: Colour = null;
  let gap = Infinity;
  for (const c of choices) {
    const k = lookOf(c, lamp)?.kelvin;
    if (k === undefined) continue;
    const off = Math.abs(clamp(k, range) - clamp(kelvin, range));
    if (off < gap) [best, gap] = [c.id, off];
  }
  return best;
}

/** What the lamp reports, or null when it does not answer. */
export function lampState(lamp: HomeLamp, e: EntityInfo | undefined, choices: ColourChoice[]): LampState | null {
  if (!isAvailable(e)) return null;
  const on = e.state === "on";
  if (!lamp.dims) return { on, percent: 100, colour: "warm" };
  const shown = shownLight(e);
  let colour: Colour = null;
  if (shown && "kelvin" in shown) colour = nearestWhite(shown.kelvin, lamp, e, choices);
  else if (shown) {
    colour = shown.rgb;
    let gap = NEAR + 1;
    for (const c of choices) {
      const rgb = lookOf(c, lamp)?.rgb;
      const off = rgb ? distance(rgb, shown.rgb) : Infinity;
      if (off < gap) [colour, gap] = [c.id, off];
    }
  }
  return { on, percent: percentOf(e), colour };
}

/** Whether a report is what was wished for: a lamp can report a colour a shade off the one it was given. */
export function looksLike(report: LampState | null, wish: LampState, lamp: HomeLamp, slack = 1): boolean {
  if (!report || report.on !== wish.on) return false;
  if (!wish.on || !lamp.dims) return true;
  if (Math.abs(report.percent - wish.percent) > slack) return false;
  if (wish.colour === null) return true;
  if (Array.isArray(wish.colour) && Array.isArray(report.colour)) return distance(wish.colour, report.colour) <= NEAR;
  return report.colour === wish.colour;
}

/** What a lamp should show once a mode has reached it. */
export function modeState(want: Mode["lamps"][number], lamp: HomeLamp, now: LampState, e: EntityInfo | undefined, choices: ColourChoice[]): LampState {
  if (!want.on || !lamp.dims) return { ...now, on: want.on };
  return {
    on: true,
    percent: want.percent ?? now.percent,
    colour: want.kelvin === undefined ? now.colour : nearestWhite(want.kelvin, lamp, e, choices),
  };
}

/** What to draw for a lamp, as a CSS colour. */
export function swatch(colour: Colour, lamp: HomeLamp, choices: ColourChoice[]): string {
  if (Array.isArray(colour)) return `rgb(${colour.join(" ")})`;
  return lookOf(choices.find((c) => c.id === (colour ?? "")), lamp)?.swatch ?? GREY;
}

/** The body for a lamp that dims. The colour goes along only when it changed, so dimming never disturbs one set elsewhere. */
export function lampBody(wish: LampState, lamp: HomeLamp, e: EntityInfo | undefined, was: Colour | undefined, choices: ColourChoice[]) {
  const body: Record<string, unknown> = { state: "on", brightness: brightnessValue(e, wish.percent) };
  if (typeof wish.colour === "string" && wish.colour !== was) {
    const look = lookOf(choices.find((c) => c.id === wish.colour), lamp);
    if (look?.rgb) body.rgb_color = look.rgb;
    else if (look?.kelvin) body.color_temp_kelvin = clamp(look.kelvin, kelvinRange(e));
  }
  return body;
}

/** The exact white or colour a lamp reports, to put it back later. */
export function exactLight(e: EntityInfo | undefined): Record<string, unknown> {
  const shown = shownLight(e);
  return !shown ? {} : "kelvin" in shown ? { color_temp_kelvin: shown.kelvin } : { rgb_color: e?.attributes?.rgb_color };
}

/** "Two lamps on", or null for a home without lamps. */
export function lampWords(on: number, all: number): string | null {
  const word = (n: number) => ["no", "one", "two", "three", "four", "five"][n] ?? String(n);
  if (all === 0) return null;
  if (all === 1) return on === 0 ? "Lamp off" : "Lamp on";
  if (on === 0) return "All lamps off";
  if (on === 1) return "One lamp on";
  if (on === all) return all === 2 ? "Both lamps on" : `All ${word(all)} lamps on`;
  const w = word(on);
  return `${w[0].toUpperCase()}${w.slice(1)} lamps on`;
}

function channels(colour: string): number[] {
  if (colour.startsWith("#")) return [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  return (colour.match(/\d+(\.\d+)?/g) ?? ["201", "204", "214"]).slice(0, 3).map(Number);
}
/** Mixed with a little cream (or another colour), so a bright colour suits the theme. */
export function soften(colour: string, share: number, other = "#FFF1DC"): string {
  const b = channels(other);
  return `rgb(${channels(colour).map((v, i) => Math.round(v * (1 - share) + b[i] * share)).join(" ")})`;
}
