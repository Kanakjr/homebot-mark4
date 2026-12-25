/** The 3D printer, as its page shows it. The same rules as the app's MediaStore.swift and Prints.swift. */
import type { EntityInfo } from "./types";

export interface Tray {
  id: number;
  type: string;
  colour: string;
  left: number | null;
  active: boolean;
  empty: boolean;
}
export interface PastPrint {
  id: string;
  title: string;
  plate: number;
  started: number;
  minutes: number | null;
  grams: number | null;
  picture: boolean;
  model?: boolean;
}

export function readPrinter(e: EntityInfo | undefined) {
  const a = e?.attributes ?? {};
  const num = (k: string) => Number(a[k]) || 0;
  const int = (k: string) => Math.round(num(k));
  const state = typeof a.gcode_state === "string" ? a.gcode_state.toLowerCase() : "offline";
  const paused = state === "pause" || state === "paused";
  const layers = int("total_layers");
  const percent = int("progress");
  const trays = Array.isArray(a.ams_trays) ? a.ams_trays : [];
  return {
    state,
    job: String(a.subtask_name ?? ""),
    stage: String(a.stage ?? ""),
    percent,
    minutesLeft: int("remaining_minutes"),
    layer: int("current_layer"),
    layers,
    speed: int("speed_level") || 2,
    nozzle: num("nozzle_temp"),
    nozzleTarget: num("nozzle_target"),
    bed: num("bed_temp"),
    bedTarget: num("bed_target"),
    chamber: num("chamber_temp"),
    offline: state === "offline",
    paused,
    printing: paused || ["running", "prepare", "slicing"].includes(state),
    // Layers are truer to its height than the share of time.
    built: Math.min(1, Math.max(0, layers > 0 ? int("current_layer") / layers : percent / 100)),
    trays: trays.map((t: Record<string, unknown>, i: number): Tray => ({
      id: typeof t.id === "number" ? t.id : i,
      type: String(t.type ?? ""),
      colour: `#${String(t.color ?? "").replace("#", "").slice(0, 6) || "888888"}`,
      left: typeof t.remain === "number" && t.remain >= 0 ? t.remain : null,
      active: t.active === true,
      empty: t.empty === true,
    })),
  };
}

export const lengthOf = (minutes: number): string =>
  minutes < 60 ? `${minutes} min` : minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

export function printDay(p: PastPrint, now = new Date()): string {
  const at = new Date(p.started * 1000);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : at.toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

export const printFacts = (p: PastPrint): string =>
  [p.minutes ? lengthOf(p.minutes) : null, p.grams ? `${p.grams < 10 ? Number(p.grams.toFixed(1)) : Math.round(p.grams)} g` : null].filter(Boolean).join(", ");

/** A plain word for a spool's colour. */
export function colourName(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) || 0) / 255);
  const top = Math.max(r, g, b);
  const d = top - Math.min(r, g, b);
  const s = top ? d / top : 0;
  const h = d === 0 ? 0 : (top === r ? ((g - b) / d + 6) % 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  if (top < 0.2 || (top < 0.3 && s < 0.4)) return "Black";
  if (s < 0.12) return top > 0.9 ? "White" : "Grey";
  if (h < 14 || h >= 345) return s < 0.5 && top > 0.7 ? "Pink" : "Red";
  if (h < 42) return top < 0.65 ? "Brown" : "Orange";
  return h < 70 ? "Yellow" : h < 165 ? "Green" : h < 195 ? "Teal" : h < 255 ? "Blue" : h < 290 ? "Purple" : "Pink";
}
