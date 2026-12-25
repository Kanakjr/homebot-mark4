/** Average watts for each of the last 24 clock hours, all plugs added together; null where nothing was recorded. */
import type { EnergyHistoryPoint } from "./types";

export interface PowerHour {
  start: Date;
  watts: number | null;
}

const HOUR = 3_600_000;

export function powerHours(points: Pick<EnergyHistoryPoint, "entity_id" | "value" | "ts">[], now = new Date()): PowerHour[] {
  const current = new Date(now).setMinutes(0, 0, 0);
  const sums = Array.from({ length: 24 }, () => new Map<string, [number, number]>());
  for (const p of points) {
    // The server sends UTC without saying so.
    const at = Date.parse(/Z|[+-]\d\d:\d\d$/.test(p.ts) ? p.ts : `${p.ts}Z`);
    const slot = sums[Math.floor((at - current) / HOUR) + 23];
    if (!slot || !Number.isFinite(p.value)) continue;
    const [sum, n] = slot.get(p.entity_id) ?? [0, 0];
    slot.set(p.entity_id, [sum + p.value, n + 1]);
  }
  return sums.map((slot, i) => ({
    start: new Date(current + (i - 23) * HOUR),
    watts: slot.size ? [...slot.values()].reduce((all, [sum, n]) => all + sum / n, 0) : null,
  }));
}
