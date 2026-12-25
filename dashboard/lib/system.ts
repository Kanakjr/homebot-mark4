/** The words and sums of the System page: containers, backups, the network and the days. The same rules as the app's System.swift. */

export interface Container { name: string; image: string; status: string; health: string | null; uptime: string }
export interface Backups {
  local?: { last_run?: string | null; archives?: { name: string; size: string; date: string }[] };
  gdrive_mirror?: { last_sync?: string | null; size?: string | null };
  gdrive_snapshots?: { snapshots?: { name: string; size: string; date: string }[] };
}
export interface Route { hostname: string; service: string }
export interface Client { entity_id: string; friendly_name: string; state: string; ip: string; connection_type: string; deco_device: string; down_kbps: number; up_kbps: number }
export interface NetworkReport {
  mesh_nodes: { entity_id: string; friendly_name: string; state: string; master?: boolean; internet_online?: boolean }[];
  clients: Client[];
  bandwidth_history: { entity_id: string; value: number; ts: string }[];
  online_clients: number;
  stale: boolean;
}

/** "homebot-cinema" as "Homebot cinema" */
export const plainName = (id: string): string => {
  const t = id.replace(/[-_]+/g, " ").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : id;
};

/** Failing first, then running, then those that are switched off; by name within each. */
export type Health = "bad" | "ok" | "off";
// Docker keeps the last health note of a container that was stopped long ago, so that alone means nothing.
export const healthOf = (c: Container): Health => (["restarting", "dead"].includes(c.status) || (c.status === "running" && c.health === "unhealthy") ? "bad" : c.status === "running" ? "ok" : "off");
export const sortContainers = (list: Container[]) => {
  const at = { bad: 0, ok: 1, off: 2 };
  return [...list].sort((a, b) => at[healthOf(a)] - at[healthOf(b)] || a.name.localeCompare(b.name));
};
export const containerWords = (c: Container): string => {
  const h = healthOf(c);
  if (h === "bad") return c.status === "running" ? "Not healthy" : c.status === "restarting" ? "Restarting again and again" : "Crashed";
  return h === "off" ? "Stopped" : c.health === "starting" ? "Starting" : c.uptime ? `Up ${c.uptime.split(" ")[0].replace(/^(\d+)([dhm])$/, (_, n, u) => `${n} ${{ d: "day", h: "hour", m: "minute" }[u as "d"]}${n === "1" ? "" : "s"}`)}` : "Running";
};

/** The server's times are its own local ones, without a zone. */
export const whenOf = (raw: string | null | undefined): number | null => {
  const t = raw ? Date.parse(raw.trim().replace(" ", "T")) : NaN;
  return Number.isNaN(t) ? null : t;
};
export function ago(at: number | null, now = Date.now()): string {
  if (at === null) return "Never";
  const m = Math.max(0, Math.round((now - at) / 60_000));
  if (m < 2) return "Just now";
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 36) return h === 1 ? "An hour ago" : `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}
/** "23.2G" as "23.2 GB" */
export const sizeText = (s: string | null | undefined) => (s ?? "").replace(/^([\d.]+)\s*([KMGT])i?B?$/i, (_, n, u) => `${n} ${u.toUpperCase()}B`);

export interface Copy { id: string; name: string; at: number | null; size: string; late: boolean }
/** Each kind of backup, and whether it is overdue: a daily one after a day and a half, a weekly one after eight days. */
export function copies(b: Backups, now = Date.now()): Copy[] {
  const HOUR = 3_600_000;
  const late = (at: number | null, hours: number) => at === null || now - at > hours * HOUR;
  const shots = [...(b.gdrive_snapshots?.snapshots ?? [])].map((s) => ({ ...s, at: whenOf(s.date) })).sort((x, y) => (y.at ?? 0) - (x.at ?? 0));
  const day = whenOf(b.gdrive_mirror?.last_sync);
  const out: Copy[] = [];
  if (b.gdrive_mirror) out.push({ id: "daily", name: "Daily copy on Drive", at: day, size: sizeText(b.gdrive_mirror.size), late: late(day, 36) });
  if (b.gdrive_snapshots) out.push({ id: "weekly", name: "Weekly snapshot on Drive", at: shots[0]?.at ?? null, size: sizeText(shots[0]?.size), late: late(shots[0]?.at ?? null, 24 * 8) });
  return out;
}

/** "transmission:9091" from "http://transmission:9091" */
export const serviceText = (s: string) => s.replace(/^[a-z]+:\/\//, "").replace(/\/$/, "").replace("host.docker.internal", "this Mac");

/** The router counts in kilobytes a second. */
export const speedText = (kb: number): string => (kb < 1 ? "0 kB/s" : kb < 1000 ? `${Math.round(kb)} kB/s` : `${(kb / 1000).toFixed(kb < 100_000 ? 1 : 0)} MB/s`);
export const linkText = (type: string): string => ({ band5: "5 GHz", band2_4: "2.4 GHz", band6: "6 GHz", wired: "Cable" })[type] ?? "Wi-Fi";

/** Down and up in equal steps up to now; a step nobody measured stays empty. */
export function trafficLines(points: NetworkReport["bandwidth_history"], hours: number, steps: number, now = Date.now()) {
  const size = (hours * 3_600_000) / steps;
  const line = (part: string) => {
    const sums: [number, number][] = Array.from({ length: steps }, () => [0, 0]);
    for (const p of points) {
      if (!p.entity_id.includes(part) || !Number.isFinite(p.value)) continue;
      const at = Date.parse(/Z|[+-]\d\d:\d\d$/.test(p.ts) ? p.ts : `${p.ts}Z`); // sent as UTC without saying so
      const s = sums[Math.min(steps - 1, steps - 1 - Math.floor((now - at) / size))];
      if (s) { s[0] += p.value; s[1] += 1; }
    }
    return sums.map(([sum, n]) => (n ? sum / n : null));
  };
  return { down: line("download"), up: line("upload"), at: (i: number) => new Date(now - (steps - i - 0.5) * size) };
}

export interface DayRow { day: string; [k: string]: unknown }
/** One number for every one of the last `days` days, oldest first; a day without a record is null. */
export function perDay<T extends DayRow>(rows: T[], days: number, value: (row: T) => number, now = new Date()): { day: string; value: number | null }[] {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.day.slice(0, 10), (sums.get(r.day.slice(0, 10)) ?? 0) + (value(r) || 0));
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i));
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { day, value: sums.get(day) ?? null };
  });
}
/** A bare day must not be read as midnight in London. */
export const dayOf = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`);
