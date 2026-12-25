/** The past, from GET /api/history/*. The same words and rules as the app's History.swift. */
import type { HomeLayout } from "./home";

type Span = [number, number];
export type Range = "day" | "week" | "month";
export type AirMetric = "dust" | "temperature" | "humidity";
export const RANGES = [{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }] as const;

export interface DayReport {
  date: string;
  start: number;
  end: number;
  until: number;
  lamps: Span[];
  door: Span[];
  music: Span[];
  dust: (number | null)[];
  totals: { units: number | null; dust: number | null; door: number | null; lamp_hours: number | null; music_hours: number | null };
  usual: { days: number; units: number | null; dust: number | null; door: number | null; lamp_hours: number | null };
}
export interface AirReport {
  metric: AirMetric;
  range: Range;
  end: number;
  points: { at: number; value: number | null }[];
  average: number | null;
  highest: { value: number; at: number } | null;
  lowest: { value: number; at: number } | null;
  typical: (number | null)[];
  peak_hour: number | null;
}
export interface EnergyReport {
  range: Range;
  buckets: { start: number; units: number | null; watts: number | null; previous: number | null }[];
  units: number;
  previous_units: number | null;
  plugs: Record<string, number>;
  cost?: number | null;
  rate?: number | null;
  currency?: string | null;
}

/** "26 min", "2 h 5 min" */
export function spell(seconds: number): string {
  if (Math.round(seconds) < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The day in words, newest first. */
export function dayEvents(d: DayReport): { at: number; text: string }[] {
  const e: { at: number; text: string }[] = [];
  for (const [a, b] of d.door) if (a > d.start) e.push({ at: a, text: b >= d.until && d.until < d.end ? "Door opened, still open" : `Door opened, ${spell(b - a)}` });
  for (const [a, b] of d.lamps) {
    if (a > d.start) e.push({ at: a, text: "Lamps on" });
    if (b < d.until) e.push({ at: b, text: "Lamps off" });
  }
  for (const [a, b] of d.music) e.push({ at: a, text: `Music, ${spell(b - a)}` });
  return e.sort((x, y) => y.at - x.at);
}

/** Only said when both periods were recorded; small differences are not news. */
export function compareEnergy(r: EnergyReport): { text: string; less: boolean } | null {
  if (!r.previous_units || r.previous_units <= 0.05) return null;
  const change = Math.round(((r.units - r.previous_units) / r.previous_units) * 100);
  if (Math.abs(change) < 3) return { text: "About the same as before", less: true };
  const than = { day: "than the 24 hours before", week: "than the week before", month: "than the 30 days before" }[r.range];
  return { text: `${Math.abs(change)}% ${change < 0 ? "less" : "more"} ${than}`, less: change < 0 };
}
export const periodWords = (r: Range) => ({ day: "in the last 24 hours", week: "in the last 7 days", month: "in the last 30 days" })[r];

/** "Dustiest around 11 in the morning" */
export function peakText(r: AirReport): string | null {
  const h = r.peak_hour;
  if (h === null || h === undefined) return null;
  const part = h < 5 ? "at night" : h < 12 ? "in the morning" : h < 17 ? "in the afternoon" : h < 21 ? "in the evening" : "at night";
  const clock = h === 0 ? "midnight" : h === 12 ? "noon" : `${h % 12} ${part}`;
  return `${{ dust: "Dustiest", temperature: "Warmest", humidity: "Most humid" }[r.metric]} around ${clock}`;
}

/** Whether a day has anything to draw, and anything to count. */
export const hasDay = (h: HomeLayout) => h.lamps.length > 0 || Boolean(h.sensors.door) || h.purifier !== null || h.parts.includes("music");
export const hasTotals = (h: HomeLayout) => h.lamps.length > 0 || Boolean(h.sensors.door) || h.purifier !== null || h.plugs.length > 0;
export const timerExamples = (h: HomeLayout) => [
  ...(h.lamps.length ? ["Lights off every night at 11 pm", "Fade the lights out over 20 minutes", "Wake me with light at 7 am", `${h.lamps[0].name} on for 30 minutes`] : []),
  ...(h.parts.includes("printer") ? ["Tell me when the print finishes"] : []),
];

/** A smooth line in a 1000 x 100 box that breaks where nothing was recorded. `fill` closes it down to the bottom. */
export function gapLine(values: (number | null)[], low: number, high: number, fill = false): string {
  const out: string[] = [];
  let run: [number, number][] = [];
  const close = () => {
    if (run.length) {
      const f = (n: number) => n.toFixed(1);
      out.push(`M${f(run[0][0])} ${f(run[0][1])}`);
      if (run.length === 1) out.push("h1");
      for (let i = 1; i < run.length; i++) {
        const [[ax, ay], [bx, by]] = [run[i - 1], run[i]];
        const m = f((ax + bx) / 2);
        out.push(`C${m} ${f(ay)} ${m} ${f(by)} ${f(bx)} ${f(by)}`);
      }
      if (fill) out.push(`L${f(run[run.length - 1][0])} 100 L${f(run[0][0])} 100Z`);
    }
    run = [];
  };
  values.forEach((v, i) => {
    if (v === null || v === undefined) return close();
    run.push([(1000 * i) / Math.max(1, values.length - 1), 100 * (1 - Math.max(0, Math.min(1, (v - low) / (high - low || 1))))]);
  });
  close();
  return out.join("");
}
