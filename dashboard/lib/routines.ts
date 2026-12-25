/** Routines that start by themselves, and timers (GET /api/routines). The rules live in core/routines.py. */

export interface AutoRoutine {
  id: string;
  name: string;
  icon: string;
  when: string;
  detail: string;
  on: boolean;
  next_run: string | null;
  last_run: string | null;
  last_result: string | null;
}

export interface HomeTimer {
  id: string;
  name: string;
  time: string;
}

export interface RoutinesPage {
  paused: boolean;
  routines: AutoRoutine[];
  timers: HomeTimer[];
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === "object") : [];

export function parseRoutines(value: unknown): RoutinesPage {
  const page = value as Record<string, unknown> | null;
  if (!page || !Array.isArray(page.routines)) throw new Error("HomeBot sent no routines");
  return {
    paused: page.paused === true,
    routines: list(page.routines)
      .filter((r) => text(r.id) && text(r.name))
      .map((r) => ({
        id: text(r.id),
        name: text(r.name),
        icon: text(r.icon),
        when: text(r.when),
        detail: text(r.detail),
        on: r.on === true,
        next_run: text(r.next_run) || null,
        last_run: text(r.last_run) || null,
        last_result: text(r.last_result) || null,
      })),
    timers: list(page.timers)
      .filter((t) => text(t.id))
      .map((t) => ({ id: text(t.id), name: text(t.name) || "Timer", time: text(t.time) })),
  };
}

/** "Today 05:30: Turned off: Bedside", or that it has not run yet. */
export function lastRun(r: AutoRoutine, now = new Date()): string {
  if (!r.last_run || !r.last_result) return "Has not run yet";
  const at = new Date(r.last_run);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = days === 0 ? "Today" : days === 1 ? "Yesterday" : at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day} ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}: ${r.last_result}`;
}

/** Why HomeBot refused, from an "API 400: {detail}" error, or null when it did not say. */
export function refusal(error: unknown): string | null {
  const body = /^API 400: ([\s\S]*)$/.exec(error instanceof Error ? error.message : "")?.[1];
  try {
    const detail = body && (JSON.parse(body) as { detail?: unknown }).detail;
    return typeof detail === "string" && detail ? detail.charAt(0).toUpperCase() + detail.slice(1) : null;
  } catch {
    return null;
  }
}
