"use client";

/** Cinema, as HomeBot passes it on. Kept between visits to the page. The same behaviour as the app's Cinema.swift. */
import { useSyncExternalStore } from "react";
import { apiGet, apiPost, wordsOf } from "./api";
import { seriesFrom, type Card, type Film, type Playing, type Screen, type Shelf } from "./films";
import { store } from "./store";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
interface Start { id: string; name: string; season?: number; episode?: number; screen: string }

class CinemaStore {
  private version = 0;
  private listeners = new Set<() => void>();
  subscribe = (tell: () => void) => { this.listeners.add(tell); return () => void this.listeners.delete(tell); };
  snapshot = () => this.version;
  private emit = () => { this.version += 1; this.listeners.forEach((tell) => tell()); };

  shelf: Shelf | null = null;
  problem: string | null = null;
  rows: Record<string, Film[]> = {};
  failed = new Set<string>();
  private rowTimes: Record<string, number> = {};
  screens: Screen[] | null = null;
  /** When `screens` was read; positions count on from here. */
  seen = Date.now();
  starting: Start | null = null;
  open: Film | null = null;
  card: Card | null = null;
  cardProblem: string | null = null;
  /** About the series that is on. */
  following: Card | null = null;
  private followingId: string | null = null;
  private heldUntil = 0;
  private turn = 0;
  private volumeTimer: ReturnType<typeof setTimeout> | undefined;
  private chosen: string | null = typeof localStorage === "undefined" ? null : localStorage.getItem("cinemaScreen");

  /** Where things play: the one that was picked, the one that is on, else the Mac. */
  get screen(): Screen | null {
    const s = this.screens ?? [];
    return s.find((x) => x.id === this.chosen) ?? s.find((x) => x.playing) ?? s.find((x) => x.desktop) ?? s[0] ?? null;
  }
  choose(id: string) {
    this.chosen = id;
    localStorage.setItem("cinemaScreen", id);
    this.emit();
  }
  position(p: Playing, now = Date.now()) {
    const at = p.seconds + (p.paused || p.loading ? 0 : p.age + Math.max(0, (now - this.seen) / 1000));
    return p.duration > 0 ? Math.min(p.duration, at) : at;
  }

  loadShelf = async () => {
    try {
      this.shelf = await apiGet<Shelf>("/api/cinema/home", 25_000);
      this.problem = null;
    } catch (e) {
      if (!this.shelf) this.problem = wordsOf(e) ?? "Cinema didn’t load. I’ll keep trying.";
    }
    this.emit();
  };
  static key = (mood: string, type: string | null, query = "") => (query ? `?${query.toLowerCase()}` : `${mood}|${type ?? ""}`);
  loadRow = async (mood: string, type: string | null, query: string, again = false) => {
    const k = CinemaStore.key(mood, type, query);
    if (!again && this.rows[k] && Date.now() - (this.rowTimes[k] ?? 0) < 900_000) return;
    this.failed.delete(k);
    try {
      const q = new URLSearchParams({ mood, ...(type ? { type } : {}), ...(query ? { q: query } : {}) });
      this.rows[k] = (await apiGet<{ titles: Film[] }>(`/api/cinema/titles?${q}`, 25_000)).titles;
      this.rowTimes[k] = Date.now();
    } catch {
      if (!this.rows[k]) this.failed.add(k);
    }
    this.emit();
  };
  loadScreens = async () => {
    const mine = this.turn;
    const r = await apiGet<{ screens: Screen[] }>("/api/cinema/screens").catch(() => null);
    // Just after a tap the screen has not reported back yet, and would undo what was shown.
    if (!r || mine !== this.turn || Date.now() < this.heldUntil) return;
    const was = this.screen?.playing?.id;
    this.screens = r.screens;
    this.seen = Date.now();
    const s = this.starting;
    const p = s && r.screens.find((x) => x.id === s.screen)?.playing;
    if (s && p?.id === s.id && (s.season === undefined || (p.season === s.season && p.episode === s.episode))) this.starting = null;
    this.emit();
    if (was !== this.screen?.playing?.id) void this.loadShelf();
    void this.follow();
  };
  /** Knows what comes after the episode that is on. */
  private async follow() {
    const p = this.screen?.playing;
    if (p?.type !== "series" || !p.id) { this.following = null; this.followingId = null; return; }
    if (this.followingId === p.id) return;
    const id = (this.followingId = p.id);
    this.following = null;
    const got = await this.details(id, "series");
    if (this.followingId !== id) return;
    if (got) this.following = got; else this.followingId = null;
    this.emit();
  }
  private details = (id: string, type: string) => apiGet<Card>(`/api/cinema/title/${type}/${encodeURIComponent(id)}`, 25_000).catch(() => null);

  show(f: Film | null) {
    this.open = f;
    this.card = null;
    this.cardProblem = null;
    this.emit();
    if (!f) return;
    void this.details(f.id, f.type).then((got) => {
      if (this.open?.id !== f.id) return;
      this.card = got;
      if (!got) this.cardProblem = "The details didn’t load, but you can still play it.";
      this.emit();
    });
  }

  async play(id: string, type: string, name: string, more: { season?: number; episode?: number; fromStart?: boolean } = {}) {
    if (store.frozen) return;
    const s = this.screen;
    if (!s) return store.say(this.screens ? "Open Cinema on the Mac first, then try again" : "Cinema isn’t answering yet");
    this.turn += 1;
    const start: Start = { id, name, season: more.season, episode: more.episode, screen: s.id };
    this.starting = start;
    this.show(null);
    const over = (words: string) => { if (this.starting === start) this.starting = null; store.say(words); this.emit(); };
    try {
      const part = more.season !== undefined && more.episode !== undefined ? seriesFrom(more.season, more.episode) : {};
      await apiPost("/api/cinema/play", { screen: s.id, id, type, from_start: more.fromStart === true, ...part }, 25_000);
    } catch (e) {
      return over(wordsOf(e) ?? `${name} didn’t start`);
    }
    await pause(75_000);
    if (this.starting === start) over(`${name} hasn’t started. Have a look at ${s.name}.`);
  }
  pause() {
    const p = this.screen?.playing;
    if (p) this.send(p.paused ? "resume" : "pause", {}, (x) => ({ ...x, seconds: this.position(x), age: 0, paused: !x.paused }));
  }
  seek(to: number) {
    const p = this.screen?.playing;
    if (!p) return;
    const at = Math.max(0, p.duration > 0 ? Math.min(p.duration, to) : to);
    this.send("seek", { seconds: Math.round(at) }, (x) => ({ ...x, seconds: at, age: 0 }));
  }
  jump(by: number) {
    const p = this.screen?.playing;
    if (p) this.seek(this.position(p) + by);
  }
  stop() {
    this.send("stop", {}, () => null);
  }
  /** Shows every step, sends only where the finger comes to rest. */
  setVolume(volume: number) {
    this.hold();
    this.change((p) => ({ ...p, volume }));
    clearTimeout(this.volumeTimer);
    this.volumeTimer = setTimeout(() => this.send("volume", { volume }, (p) => p), 180);
  }
  private hold() {
    this.heldUntil = Date.now() + 3000;
    this.turn += 1;
  }
  private change(edit: (p: Playing) => Playing | null) {
    const id = this.screen?.id;
    const now = Date.now();
    // Everything shown is counted from `seen`, so the others move along with it.
    this.screens = (this.screens ?? []).map((s) => {
      if (!s.playing) return s;
      const p = { ...s.playing, seconds: this.position(s.playing, now), age: 0 };
      return { ...s, playing: s.id === id ? edit(p) : p };
    });
    this.seen = now;
    this.emit();
  }
  private send(action: string, more: Record<string, unknown>, show: (p: Playing) => Playing | null) {
    const s = this.screen;
    if (store.frozen || !s) return;
    this.change(show);
    this.hold();
    const mine = this.turn;
    apiPost("/api/cinema/control", { screen: s.id, action, ...more }).catch((e) => {
      store.say(wordsOf(e) ?? `${s.name} didn’t answer`);
      if (mine === this.turn) { this.heldUntil = 0; void this.loadScreens(); }
    });
  }

  async save(f: Film) {
    if (!this.card || this.card.saved) return;
    this.card = { ...this.card, saved: true };
    this.emit();
    try {
      await apiPost("/api/cinema/save", { id: f.id, type: f.type }, 20_000);
      Object.keys(this.rows).filter((k) => k.startsWith("saved")).forEach((k) => delete this.rows[k]);
    } catch (e) {
      if (this.open?.id === f.id && this.card) this.card = { ...this.card, saved: false };
      store.say(wordsOf(e) ?? `${f.title} was not saved`);
    }
    this.emit();
  }
  /** "Not for me", or taking it back. */
  async dismiss(f: Film, undo: boolean): Promise<boolean> {
    try {
      await apiPost("/api/cinema/dismiss", { id: f.id, type: f.type, undo });
      if (undo) this.rowTimes = {};
      else for (const k of Object.keys(this.rows)) if (!/^(\?|saved)/.test(k)) this.rows[k] = this.rows[k].filter((x) => x.id !== f.id);
      this.emit();
      return true;
    } catch (e) {
      store.say(wordsOf(e) ?? "That didn’t reach Cinema");
      return false;
    }
  }
}

export const cinema = new CinemaStore();
export const rowKey = CinemaStore.key;
export function useCinema(): CinemaStore {
  useSyncExternalStore(cinema.subscribe, cinema.snapshot, () => 0);
  return cinema;
}
