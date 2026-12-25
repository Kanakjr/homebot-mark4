/** What the AI behind HomeBot costs, from GET /api/costs. Same names as the app's AI costs page. */
import type { CostReport } from "./types";

const NAMES: Record<string, string> = {
  ipad_talk: "Talks on the iPad",
  desk_talk: "Desk assistant",
  chat: "Chat with Gemini",
  voice_note: "Telegram voice notes",
};

export const costName = (id: string): string => NAMES[id] ?? "Other";

const number = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export function parseCosts(value: unknown): CostReport {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r.total !== "number") throw new Error("HomeBot sent no costs");
  return {
    currency: typeof r.currency === "string" && r.currency ? r.currency : "USD",
    estimate: r.estimate === true,
    total: number(r.total),
    today: number(r.today),
    features: (Array.isArray(r.features) ? r.features : [])
      .filter((f): f is { id: string; usd: number } => typeof f?.id === "string" && number(f.usd) > 0)
      .map((f) => ({ id: f.id, usd: f.usd }))
      .sort((a, b) => b.usd - a.usd),
  };
}
