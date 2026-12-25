/** What is playing, and the songs of the Music page. The same rules as the app's MediaStore.swift and Music.swift. */
import type { EntityInfo } from "./types";

export const SPOTIFY = "media_player.spotify";

export interface Song {
  uri: string;
  title: string;
  artist: string;
  album: string;
  art: string | null;
  seconds: number;
}
export interface Crate {
  id: string;
  name: string;
  note: string;
  songs: Song[];
}
export interface Tape {
  uri: string;
  name: string;
  by: string;
  count: number;
  art: string | null;
}
export interface Shelves {
  crates: Crate[];
  albums: Tape[];
  tapes: Tape[];
  hours: { minutes: number[]; since: number | null };
}

/** What was just asked for, shown until Spotify catches up. */
export interface MusicHold {
  playing?: boolean;
  position?: number;
  positionAt: number;
  volume?: number;
  shuffle?: boolean;
  repeating?: string;
  speaker?: string;
}

/** Whatever is playing; otherwise the song Spotify has paused. */
export function readPlayer(entities: Record<string, EntityInfo>, seen: Map<string, number>, hold: MusicHold | null) {
  const all = Object.values(entities).filter((e) => e.entity_id.startsWith("media_player.") && e.attributes?.media_title);
  const e = all.filter((x) => x.state === "playing").sort((a, b) => b.entity_id.localeCompare(a.entity_id))[0] ?? all.find((x) => x.entity_id === SPOTIFY);
  if (!e) return null;
  const a = e.attributes ?? {};
  const playing = hold?.playing ?? e.state === "playing";
  const duration = Number(a.media_duration) || 0;
  const held = hold?.position !== undefined;
  const position = held ? (hold.position as number) : Number(a.media_position) || 0;
  const since = held ? hold.positionAt : (seen.get(e.entity_id) ?? Date.now());
  return {
    id: e.entity_id,
    title: String(a.media_title),
    artist: String(a.media_artist ?? ""),
    art: typeof a.entity_picture === "string" && a.entity_picture.startsWith("https://") ? a.entity_picture : null,
    playing,
    duration,
    volume: hold?.volume ?? Math.round((Number(a.volume_level ?? 0.5) || 0) * 100),
    shuffle: hold?.shuffle ?? a.shuffle === true,
    repeating: hold?.repeating ?? String(a.repeat ?? "off"),
    speaker: hold?.speaker ?? (a.device_name || e.friendly_name || ""),
    positionAt(now: number) {
      const p = playing ? position + Math.max(0, (now - since) / 1000) : position;
      return duration > 0 ? Math.min(p, duration) : p;
    },
  };
}

/** "Song - From “A Film”" is just "Song" where there is little room. */
export function shortTitle(title: string): string {
  return title.replace(/\s*[-–([]\s*(from|feat\.?|remaster(ed)?|original motion)\b.*$/i, "") || title;
}

export const clockOf = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** When the music is on, in words. */
export function listening(hours: Shelves["hours"]) {
  const m = hours.minutes;
  const top = Math.max(...m);
  if (m.length !== 24 || !(top > 0)) return null;
  const peak = m.indexOf(top);
  const total = Math.round(m.reduce((a, b) => a + b, 0) / 60);
  const since = hours.since ? ` since ${new Date(hours.since * 1000).toLocaleDateString("en-GB", { month: "long" })}` : "";
  const beside = [peak - 1, peak + 1].filter((h) => h >= 0 && h < 24).sort((a, b) => m[b] - m[a])[0];
  return {
    title: peak < 5 || peak > 20 ? "Night owl" : peak < 12 ? "Morning person" : peak < 17 ? "Afternoon listener" : "Evening listener",
    detail: `${peak % 12 || 12} ${peak < 12 ? "am" : "pm"} is your loudest hour, ${total} hour${total === 1 ? "" : "s"}${since}`,
    loud: new Set([peak, ...(m[beside] > top * 0.6 ? [beside] : [])]),
  };
}
