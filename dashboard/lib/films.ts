/** Films and series as HomeBot's /api/cinema tells them, and the words for them. No browser needed here. */
export interface Film { id: string; type: string; title: string; year?: number | null; rating?: number | null; minutes?: number | null; genres?: string[] | null; reason?: string | null }
export interface Going { id: string; type: string; title: string; resume: boolean; season?: number | null; episode?: number | null; progress?: number | null; minutesLeft?: number | null }
export interface Coming { id: string; title: string; season: number; episode: number; name?: string | null; airs?: string | null; out: boolean }
export interface Shelf { continue: Going[]; episodes: Coming[] }
export interface Part { season: number; episode: number; name?: string | null; airs?: string | null; out: boolean; watched: boolean }
export interface Card extends Partial<Pick<Film, "year" | "rating" | "minutes" | "genres">> {
  overview?: string | null;
  saved: boolean;
  resume: boolean;
  minutesLeft?: number | null;
  season?: number | null;
  episode?: number | null;
  episodes: Part[];
}
export interface Playing {
  id?: string | null;
  type?: string | null;
  title: string;
  season?: number | null;
  episode?: number | null;
  seconds: number;
  duration: number;
  paused: boolean;
  loading?: boolean | null;
  volume?: number | null;
  /** Seconds since the screen reported this. */
  age: number;
  segments: { type: string; start: number; end?: number | null }[];
}
export interface Screen { id: string; name: string; desktop: boolean; playing?: Playing | null }

/** Pictures come from the same place Cinema gets them. */
export const filmArt = (kind: "poster" | "background" | "logo", id: string | null | undefined) => (id ? `https://images.metahub.space/${kind}/medium/${encodeURIComponent(id)}/img` : null);

/** "2025, 7.5" */
export const filmNote = (f: Film) => [f.year, f.rating?.toFixed(1)].filter(Boolean).join(", ") || (f.type === "series" ? "Series" : "Film");
export const filmFacts = (f: Film, c: Card | null) => {
  const m = f.minutes ?? c?.minutes;
  const r = f.rating ?? c?.rating;
  return [f.year ?? c?.year, (f.genres ?? c?.genres ?? [])[0]?.toLowerCase(), m && (m < 60 ? `${m} minutes` : `${Math.floor(m / 60)} h ${m % 60} min`), r && `rated ${r.toFixed(1)}`].filter(Boolean).join(", ");
};
export const doing = (p: Playing) => (p.paused ? "Paused" : p.loading ? "Loading" : "Playing");
export const partOf = (p: Playing) => (p.season != null && p.episode != null ? `Season ${p.season}, episode ${p.episode}` : null);
export const seriesFrom = (season: number, episode: number) => ({ season, episode });
export const seriesName = (s: number) => (s === 0 ? "Specials" : `Season ${s}`);

/** The part that can be skipped now. A scene after the credits is not one. */
export function skippable(p: Playing, at: number): { name: string; to: number } | null {
  const m = p.segments.find((x) => ["intro", "recap", "credits"].includes(x.type) && at >= x.start && at < (x.end ?? 0) - 2);
  return m?.end ? { name: `Skip ${m.type}`, to: m.end } : null;
}
/** Where to go on: the one half seen, else the first one out that was not seen after the last one that was. */
export function nextPart(c: Card): Part | null {
  const half = c.episodes.find((e) => e.season === c.season && e.episode === c.episode);
  if (half) return half;
  const main = c.episodes.filter((e) => e.season > 0);
  return main.slice(main.findLastIndex((e) => e.watched) + 1).find((e) => e.out) ?? main.find((e) => e.out) ?? null;
}
export const partAfter = (c: Card, s: number, e: number) => c.episodes.find((x) => x.season > 0 && (x.season > s || (x.season === s && x.episode > e))) ?? null;

/** "Tomorrow", "Monday" or "31 December" */
export function filmDay(iso: string | null | undefined, now = new Date()): string | null {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days > 1 && days < 7 ? d.toLocaleDateString(undefined, { weekday: "long" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "long" });
}
/** "out tomorrow", "out on Monday" */
export const outText = (iso: string | null | undefined, now = new Date()) => {
  const d = filmDay(iso, now);
  return !d ? "not out yet" : ["Today", "Tomorrow"].includes(d) ? `out ${d.toLowerCase()}` : `out on ${d}`;
};
export const filmClock = (s: number) => {
  const n = Math.max(0, Math.floor(s));
  const two = (x: number) => String(x).padStart(2, "0");
  return n >= 3600 ? `${Math.floor(n / 3600)}:${two(Math.floor(n / 60) % 60)}:${two(n % 60)}` : `${Math.floor(n / 60)}:${two(n % 60)}`;
};
