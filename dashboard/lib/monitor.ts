/** The monitor, as its page shows it. The same rules as the app's Monitor.swift. */
import type { EntityInfo } from "./types";

export const MONITOR = "switch.monitor";
export const XBOX = "HDMI";

/** What was just asked for, shown until the monitor catches up; it takes a few seconds. */
export interface MonitorHold {
  on?: boolean;
  brightness?: number;
  volume?: number;
  muted?: boolean;
  input?: string;
}

export function readMonitor(e: EntityInfo | undefined, hold: MonitorHold | null) {
  if (!e || ["unavailable", "unknown", "offline"].includes(e.state) || e.attributes?.available === false) return null;
  const a = e.attributes ?? {};
  const level = (v: unknown) => Math.round(Number(v) || 0);
  const macInput: string = a.mac_input ?? "USB-C";
  const input: string = hold?.input ?? a.input ?? "";
  const note: string | null = hold?.input === undefined ? (a.input_note ?? null) : null;
  const showsMac = input === macInput;
  return {
    on: hold?.on ?? e.state === "on",
    brightness: hold?.brightness ?? level(a.brightness),
    volume: hold?.volume ?? level(a.volume),
    muted: hold?.muted ?? a.muted === true,
    macInput,
    showsMac,
    showsXbox: input === XBOX && !showsMac,
    source: showsMac ? "Mac" : input === XBOX ? "Xbox" : input,
    // The monitor goes back by itself when nothing is playing on the input it was sent to.
    advice: note?.startsWith(XBOX) ? "The Xbox has no picture, so the monitor went back. Is the Xbox on?" : note,
  };
}
