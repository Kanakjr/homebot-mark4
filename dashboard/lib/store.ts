"use client";

import { useSyncExternalStore } from "react";
import { apiGet, apiPost, getColours, getEnergy, getModes, getRoutines, runMode, wordsOf } from "./api";
import { getEntityStore } from "./entity-store-client";
import type { HomeCheckReport } from "./home-check";
import { listed, type HomeLamp, type HomeLayout } from "./home";
import { exactLight, isAvailable, lampBody, lampState, lampWords, lookOf, looksLike, modeState, quietsAccent, swatch, type Colour, type LampState } from "./lamps";
import { MONITOR, readMonitor, type MonitorHold } from "./monitor";
import { pollWhileShown } from "./poll";
import { readPlayer, SPOTIFY, type MusicHold, type Song } from "./player";
import { powerHours, type PowerHour } from "./power";
import { readPrinter } from "./printer";
import type { RoutinesPage } from "./routines";
import type { ColourChoice, EntityInfo, Mode } from "./types";

export interface Need {
  id: string;
  title: string;
  detail: string;
}
interface Wish {
  state: LampState;
  until: number;
}
interface Send {
  state: LampState;
  exact?: Record<string, unknown>;
}
type Lights = Record<string, unknown>;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** HomeBot can answer 200 and still say inside that the device was not reached. */
function check(reply: unknown) {
  const result = (reply as { result?: { success?: boolean; error?: string } } | null)?.result;
  if (result && typeof result === "object" && result.success === false) throw new Error(`API 502: ${JSON.stringify({ detail: result.error ?? "" })}`);
}

/**
 * The dashboard's one picture of the home: live readings, plus what you just asked for until the device confirms it.
 * The same behaviour as the app's HomeStore.swift.
 */
class HomeStore {
  private version = 0;
  private listeners = new Set<() => void>();
  subscribe = (tell: () => void) => {
    this.listeners.add(tell);
    return () => void this.listeners.delete(tell);
  };
  snapshot = () => this.version;
  private emit() {
    this.version += 1;
    this.listeners.forEach((tell) => tell());
  }

  // --- Readings ---
  entities: Record<string, EntityInfo> = {};
  /** What this home has; null until HomeBot has told us. Not knowing is not the same as having nothing. */
  known: HomeLayout | null = null;
  link: "connecting" | "live" | "offline" = "connecting";
  /** When HomeBot was last heard from. A reading that only repeats itself counts, though nothing redraws for it. */
  heard: () => Date | null = () => null;
  get lastSeen() {
    return this.heard();
  }
  modes: Mode[] = [];
  mode: string | null = null;
  colours: ColourChoice[] = [];
  needsHeard: Need[] = [];
  power: PowerHour[] = [];
  routines: RoutinesPage | null = null;
  routinesMissing = false;
  /** null while not known, or when this home has no check script */
  homeCheck: HomeCheckReport | null = null;
  toast: { id: number; text: string; undo: boolean } | null = null;
  answer: string | null = null;
  asking = false;

  get frozen() {
    return this.link === "offline";
  }
  has(part: string) {
    return this.known?.parts.includes(part) ?? false;
  }
  get lamps(): HomeLamp[] {
    return this.known?.lamps ?? [];
  }
  number(id: string | null | undefined, attribute: string): number | null {
    const v = id ? this.entities[id]?.attributes?.[attribute] : null;
    const n = typeof v === "string" && v.trim() ? Number(v) : v;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  }

  setLayout(home: HomeLayout | null) {
    if (!home || JSON.stringify(home) === JSON.stringify(this.known)) return;
    const lampsChanged = JSON.stringify(home.lamps) !== JSON.stringify(this.known?.lamps);
    this.known = home;
    if (lampsChanged) {
      // Nothing asked of the old lamps may reach the new ones.
      this.wishes.clear();
      this.queued.clear();
      this.before = null;
      this.mode = null;
      this.modeRun += 1;
    }
    this.emit();
    this.load();
  }

  private grace: ReturnType<typeof setTimeout> | null = null;
  setReadings(entities: Record<string, EntityInfo>, connected: boolean, failing: boolean) {
    for (const [id, e] of Object.entries(entities)) {
      if (id.startsWith("media_player.") && this.entities[id] !== e) this.playerSeen.set(id, Date.now());
      const old = this.entities[id];
      if (old && this.lamps.some((l) => l.entity_id === id) && JSON.stringify(exactLight(old)) !== JSON.stringify(exactLight(e))) this.accepted.delete(id);
    }
    this.noticeDoor(entities);
    this.entities = entities;
    const good = connected || (!failing && Object.keys(entities).length > 0);
    if (good) {
      if (this.grace) clearTimeout(this.grace);
      this.grace = null;
      if (this.link === "offline") {
        this.say("HomeBot is back");
        this.load();
      }
      this.link = "live";
    } else if (failing && !this.grace && this.link !== "offline") {
      // HomeBot restarts now and then; only call it offline when it stays away.
      this.grace = setTimeout(() => {
        this.link = "offline";
        this.emit();
      }, 5000);
    }
    this.settle();
    this.emit();
  }

  /** Everything that is asked for now and then, not pushed. */
  load = () => {
    if (!this.known) return;
    const keep = <T>(ask: Promise<T>, take: (got: T) => void) =>
      ask.then((got) => { take(got); this.settle(); this.emit(); }).catch(() => {});
    if (this.lamps.length > 0) {
      keep(getModes(), (r) => (this.modes = r.modes));
      keep(getColours(), (r) => (this.colours = r));
    }
    if (this.known.plugs.length > 0) keep(getEnergy(24), (r) => (this.power = powerHours(r.history)));
    keep(apiGet<{ items: Need[] }>("/api/history/attention"), (r) => (this.needsHeard = r.items ?? []));
    keep(apiGet<HomeCheckReport>("/api/home-check", 60_000), (r) => (this.homeCheck = r));
    this.loadRoutines();
  };

  // --- Lamps ---
  private wishes = new Map<string, Wish>();
  private queued = new Map<string, Send>();
  private sending = new Set<string>();
  private era = new Map<string, number>(); // goes up when a mode takes a lamp over
  private accepted = new Map<string, Colour>();
  private modeTask: Promise<unknown> = Promise.resolve();
  private modeRun = 0;
  private before: { lamps: { lamp: HomeLamp; state: LampState; exact: Lights }[]; mode: string | null; air: string | null } | null = null;

  private reported(lamp: HomeLamp) {
    return lampState(lamp, this.entities[lamp.entity_id], this.colours);
  }
  state(lamp: HomeLamp): LampState | null {
    return this.wishes.get(lamp.entity_id)?.state ?? this.reported(lamp);
  }
  swatch(lamp: HomeLamp): string {
    return swatch(this.state(lamp)?.colour ?? "warm", lamp, this.colours);
  }
  get lampsOn() {
    return this.lamps.filter((l) => this.state(l)?.on).length;
  }
  /** The lamps HomeBot has colours for. */
  get paintable() {
    return this.lamps.filter((l) => l.dims && this.colours.some((c) => lookOf(c, l)));
  }
  get summary(): string {
    if (this.frozen) return "HomeBot is offline";
    if (!this.known || Object.keys(this.entities).length === 0) return "Connecting…";
    const words = lampWords(this.lampsOn, this.lamps.length);
    const open = this.doorText === "Open";
    return words ? words + (open ? ", door open" : "") : open ? "Door open" : "Connected";
  }

  private settle() {
    for (const [id, w] of this.wishes) {
      const lamp = this.lamps.find((l) => l.entity_id === id);
      const idle = !this.queued.has(id) && !this.sending.has(id);
      if (!lamp || w.until < Date.now() || (idle && looksLike(this.reported(lamp), w.state, lamp))) this.wishes.delete(id);
    }
    const m = this.modes.find((x) => x.id === this.mode);
    if (this.mode && !(m && this.showing(m))) this.mode = null;
    this.expire();
  }
  private expiry: ReturnType<typeof setTimeout> | null = null;
  /** A wish the device never confirms runs out by the clock: no reading may come to say so. */
  private expire() {
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = null;
    const first = Math.min(...[...this.wishes.values()].map((w) => w.until));
    if (Number.isFinite(first)) this.expiry = setTimeout(() => { this.settle(); this.emit(); }, Math.max(0, first - Date.now()) + 50);
  }
  /** Whether every lamp still looks the way the mode left it. */
  private showing(m: Mode) {
    return m.lamps.every((want) => {
      const lamp = this.lamps.find((l) => l.entity_id === want.entity_id);
      const now = lamp && this.state(lamp);
      return !lamp || !now || looksLike(now, modeState(want, lamp, now, this.entities[lamp.entity_id], this.colours), lamp, 3);
    });
  }

  toggle(lamp: HomeLamp) {
    this.change(lamp, (s) => ({ ...s, on: !s.on }));
  }
  dim(lamp: HomeLamp, percent: number) {
    this.change(lamp, (s) => ({ ...s, on: percent > 0, percent: percent > 0 ? percent : s.percent }));
  }
  /** Each lamp gets its own colour of the choice. */
  paint(lamps: HomeLamp[], choice: ColourChoice) {
    const painted = lamps.filter((l) => l.dims && lookOf(choice, l) && this.state(l));
    painted.forEach((l) => this.change(l, (s) => ({ ...s, on: true, colour: choice.id })));
    if (painted.length > 0 && quietsAccent(choice))
      this.lamps.filter((l) => l.role === "accent_light" && !painted.includes(l)).forEach((l) => this.change(l, (s) => ({ ...s, on: false })));
  }
  allOffOrOn() {
    this.remember(null);
    const on = this.lampsOn > 0;
    this.lamps.forEach((l) => this.change(l, (s) => ({ ...s, on: !on })));
    this.say(on ? "All lamps are off" : "All lamps are on", true);
  }
  private remember(air: string | null) {
    this.before = {
      lamps: this.lamps.flatMap((lamp) => {
        const state = this.state(lamp);
        return state ? [{ lamp, state, exact: lamp.dims && state.on && !this.wishes.has(lamp.entity_id) ? exactLight(this.entities[lamp.entity_id]) : {} }] : [];
      }),
      mode: this.mode,
      air,
    };
  }
  undo() {
    const old = this.before;
    if (!old) return;
    this.before = null;
    this.toast = null;
    this.modeRun += 1;
    this.airWish = null;
    old.lamps.forEach(({ lamp, state, exact }) => this.change(lamp, () => state, exact));
    this.mode = old.mode;
    // A hand-set fan speed ("fan") cannot be asked for again.
    if (old.air && ["auto", "silent", "favorite"].includes(old.air)) this.setAir(old.air, true);
    this.emit();
  }

  private change(lamp: HomeLamp, edit: (s: LampState) => LampState, exact?: Lights) {
    const old = this.state(lamp);
    if (this.frozen || !old) return;
    const state = edit(old);
    if (JSON.stringify(state) === JSON.stringify(old) && !(exact && Object.keys(exact).length)) return;
    if (!exact) this.mode = null;
    this.wishes.set(lamp.entity_id, { state, until: Date.now() + 16_000 });
    this.queued.set(lamp.entity_id, { state, exact });
    void this.work(lamp);
    this.emit();
  }
  /** One command at a time per lamp, always the newest: a drag never builds up a backlog. */
  private async work(lamp: HomeLamp) {
    const id = lamp.entity_id;
    if (this.sending.has(id)) return;
    this.sending.add(id);
    await this.modeTask;
    for (let next = this.queued.get(id); next; next = this.queued.get(id)) {
      this.queued.delete(id);
      const mine = this.era.get(id);
      const ok = await this.push(lamp, next).then(() => true, () => false);
      if (this.era.get(id) === mine) {
        const wish = this.wishes.get(id);
        if (ok && wish) wish.until = Date.now() + 16_000;
        else if (!ok && !this.queued.has(id)) {
          this.wishes.delete(id);
          this.mode = null;
          this.say(`${lamp.name} lamp didn’t respond`);
        }
      }
      await pause(150);
    }
    this.sending.delete(id);
    this.settle();
    this.emit();
  }
  private async push(lamp: HomeLamp, { state, exact }: Send) {
    const path = `/api/entities/${encodeURIComponent(lamp.entity_id)}`;
    if (!lamp.dims || !state.on) return check(await apiPost(`${path}/action`, { action: state.on ? "turn_on" : "turn_off" }));
    const was = exact ? state.colour : (this.accepted.get(lamp.entity_id) ?? this.reported(lamp)?.colour);
    const body = lampBody(state, lamp, this.entities[lamp.entity_id], was, this.colours);
    // Putting a lamp back leaves the accent lamp alone.
    check(await apiPost(`${path}/light`, exact ? { ...body, ...exact, keep_corner: true } : body));
    this.accepted.set(lamp.entity_id, state.colour);
  }

  /** One request; HomeBot sets the lamps. The screen shows the result at once. */
  run(m: Mode) {
    if (this.frozen) return;
    const air = m.purifier && this.purifier?.state === "on" ? this.airMode : null;
    this.remember(air);
    const ticket = ++this.modeRun;
    const wanted: HomeLamp[] = [];
    for (const want of m.lamps) {
      const lamp = this.lamps.find((l) => l.entity_id === want.entity_id);
      if (!lamp) continue;
      // Nothing queued for this lamp may arrive after the mode.
      this.era.set(lamp.entity_id, (this.era.get(lamp.entity_id) ?? 0) + 1);
      this.queued.delete(lamp.entity_id);
      const now = this.state(lamp);
      if (!now) continue;
      wanted.push(lamp);
      this.wishes.set(lamp.entity_id, { state: modeState(want, lamp, now, this.entities[lamp.entity_id], this.colours), until: Date.now() + 45_000 });
    }
    this.mode = m.id;
    if (air) this.airWish = m.purifier;
    this.say(`${m.name} is on`, true);
    const previous = this.modeTask;
    this.modeTask = (async () => {
      await previous;
      while (wanted.some((l) => this.sending.has(l.entity_id) && !this.queued.has(l.entity_id))) await pause(50);
      const untouched = wanted.filter((l) => !this.queued.has(l.entity_id));
      try {
        const r = await runMode(m.id);
        const named = (l: HomeLamp) => {
          const names = [this.entities[l.entity_id]?.friendly_name, l.entity_id.split(".")[1].replace(/_/g, " ")].map((n) => n?.toLowerCase());
          return r.failed.some((f) => names.includes(f.toLowerCase()));
        };
        if (ticket !== this.modeRun) return;
        // Not on, and no name we know: show every lamp as it really is.
        const unsure = r.status === "failed" || (!r.active && r.failed.length === 0);
        for (const l of untouched) {
          const wish = this.wishes.get(l.entity_id);
          if (unsure || named(l)) this.wishes.delete(l.entity_id);
          else if (wish) {
            wish.until = Date.now() + 16_000;
            this.accepted.set(l.entity_id, wish.state.colour);
          }
        }
        if (!r.active) this.mode = null;
        if (r.status === "failed") this.say(`${m.name} didn’t respond`);
        else if (r.failed.length > 0) this.say(`${m.name} is on, but ${listed(r.failed)} didn’t respond`, true);
      } catch {
        if (ticket !== this.modeRun) return;
        untouched.forEach((l) => this.wishes.delete(l.entity_id));
        this.mode = null;
        this.airWish = null;
        this.say(`${m.name} didn’t respond`);
      } finally {
        this.settle();
        this.emit();
        setTimeout(() => { if (ticket === this.modeRun) { this.airWish = null; this.emit(); } }, 6000);
      }
    })();
  }

  // --- Air ---
  private airWish: string | null = null;
  get purifier(): EntityInfo | undefined {
    return this.known?.purifier ? this.entities[this.known.purifier] : undefined;
  }
  /** "auto", "silent" or "favorite"; HomeBot calls a hand-set speed "fan". */
  get airMode(): string | null {
    const said = this.purifier?.attributes?.mode;
    return this.airWish ?? (typeof said === "string" ? said.toLowerCase() : null);
  }
  air(what: "pm25" | "temperature" | "humidity" | "filter_life_remaining") {
    return isAvailable(this.purifier) ? this.number(this.known?.purifier, what) : null;
  }
  get filterSpent() {
    const left = this.air("filter_life_remaining");
    return left !== null && left <= 5;
  }
  get filterText() {
    const left = this.air("filter_life_remaining");
    return left === null ? "No reading" : this.filterSpent ? "Replace" : `${Math.round(left)}% left`;
  }
  setAir(mode: string, evenIfShown = false) {
    const id = this.known?.purifier;
    if (this.frozen || !id || (!evenIfShown && mode === this.airMode)) return;
    this.airWish = mode;
    this.emit();
    this.climate(id, { mode }).finally(() =>
      setTimeout(() => { if (this.airWish === mode) { this.airWish = null; this.emit(); } }, 6000));
  }
  airOnWish: boolean | null = null;
  get airOn() {
    return this.airOnWish ?? this.purifier?.state === "on";
  }
  switchAir(on: boolean) {
    const id = this.known?.purifier;
    if (this.frozen || !id) return;
    this.airOnWish = on;
    this.emit();
    this.climate(id, { state: on ? "on" : "off" }).finally(() => setTimeout(() => { this.airOnWish = null; this.emit(); }, 5000));
  }
  private async climate(id: string, body: Lights) {
    await this.modeTask;
    try {
      check(await apiPost(`/api/entities/${encodeURIComponent(id)}/climate`, body));
    } catch {
      this.airWish = null;
      this.airOnWish = null;
      this.say("The purifier didn’t respond");
    }
  }

  // --- Other readings ---
  watts(id: string): number | null {
    return isAvailable(this.entities[id]) ? this.number(id, "power") : null;
  }
  get totalWatts(): number | null {
    const all = (this.known?.plugs ?? []).map((p) => this.watts(p.entity_id)).filter((w) => w !== null);
    return all.length ? all.reduce((a, b) => a + b, 0) : null;
  }
  get doorText() {
    const d = this.known?.sensors.door ? this.entities[this.known.sensors.door] : undefined;
    return isAvailable(d) ? (d.state === "on" ? "Open" : "Closed") : "No reading";
  }
  get clients(): number | null {
    const e = this.entities["sensor.deco_connected_clients"];
    const n = isAvailable(e) ? Number(e.state) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  reading(id: string | undefined): number | null {
    const e = id ? this.entities[id] : undefined;
    const n = isAvailable(e) && String(e.state).trim() ? Number(e.state) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  get roomSensorText(): string {
    const id = this.known?.sensors.temperature;
    const v = this.reading(id);
    return v !== null ? `${Math.round(v)}°` : id && this.entities[id] ? "Offline, check battery" : "No reading";
  }
  /** How warm it is inside: the purifier knows best, a thermometer will do in a home without one. */
  get inside(): number | null {
    const v = this.known?.purifier ? this.air("temperature") : this.reading(this.known?.sensors.temperature);
    return v === null ? null : Math.round(v);
  }
  /** The filter is known from its live reading too, so it shows at once and goes as soon as the counter is reset. */
  get needs(): Need[] {
    const heard = this.needsHeard.find((n) => n.id === "filter");
    const filter = heard ?? { id: "filter", title: "Replace the purifier filter", detail: "It’s used up. Reset the counter after." };
    return [...(this.filterSpent ? [filter] : []), ...this.needsHeard.filter((n) => n.id !== "filter")];
  }

  // --- Welcome me back ---
  expecting = false;
  arrived = 0;
  expect(on: boolean) {
    this.expecting = on;
    this.emit();
  }
  private noticeDoor(next: Record<string, EntityInfo>) {
    const id = this.known?.sensors.door;
    if (!this.expecting || !id || next[id]?.state !== "on" || this.entities[id]?.state !== "off") return;
    this.expecting = false;
    this.arrived = Date.now();
    const hour = new Date().getHours();
    const bright = this.modes.find((m) => m.id === "bright");
    if ((hour >= 17 || hour < 6) && this.lampsOn === 0 && bright) this.run(bright);
  }
  /** Whoever lives here, as HomeBot names them. */
  get person(): string | null {
    const names = Object.values(this.entities).filter((e) => e.entity_id.startsWith("person.") && e.entity_id !== "person.owner").map((e) => e.friendly_name).filter(Boolean).sort();
    const first = names[0]?.split(" ")[0];
    return first ? first[0].toUpperCase() + first.slice(1) : null;
  }

  // --- Ask and messages ---
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  say(text: string, undo = false) {
    this.toast = { id: Date.now() + Math.random(), text, undo };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toast = null; this.emit(); }, undo ? 6000 : 4000);
    this.emit();
  }
  async ask(text: string) {
    const message = text.trim();
    if (!message || this.asking || this.frozen) return;
    this.asking = true;
    this.answer = null;
    this.emit();
    try {
      this.answer = (await apiPost<{ response?: string }>("/api/chat", { message, session_id: "web" }, 120_000)).response || "HomeBot had nothing to say.";
    } catch (e) {
      this.answer = wordsOf(e) ?? "HomeBot didn’t answer. Try again in a moment.";
    }
    this.asking = false;
    this.emit();
  }
  clearAnswer() {
    this.answer = null;
    this.emit();
  }

  // --- Music ---
  playerSeen = new Map<string, number>();
  hold: MusicHold | null = null;
  musicStarting: string | null = null;
  moodBusy = false;
  comingUp: Song[] = [];
  setComingUp(songs: Song[]) {
    this.comingUp = songs;
    this.emit();
  }
  get player() {
    return readPlayer(this.entities, this.playerSeen, this.hold);
  }
  private holdMusic(edit: Partial<MusicHold>) {
    const hold = { ...this.hold, ...edit, ...(edit.position !== undefined ? { positionAt: Date.now() } : {}) } as MusicHold;
    this.hold = hold;
    this.emit();
    setTimeout(() => { if (this.hold === hold) { this.hold = null; this.emit(); } }, 3500);
  }
  private async music(action: string, params: Lights = {}, failed = "The speaker didn’t accept that") {
    if (this.frozen) return;
    try {
      check(await apiPost(`/api/entities/${this.player?.id ?? SPOTIFY}/action`, { action, params }));
    } catch (e) {
      this.hold = null;
      this.say(wordsOf(e) ?? failed);
    }
  }
  playPause() {
    const p = this.player;
    if (p) this.holdMusic({ playing: !p.playing, position: p.positionAt(Date.now()) });
    void this.music(p?.playing ? "pause" : "play");
  }
  skip(forward: boolean) {
    this.holdMusic({ position: 0 });
    void this.music(forward ? "next" : "previous");
  }
  seek(seconds: number) {
    this.holdMusic({ position: seconds });
    void this.music("seek", { position: Math.round(seconds) });
  }
  shuffleOnOff() {
    const on = !this.player?.shuffle;
    this.holdMusic({ shuffle: on });
    void this.music("shuffle", { state: on });
  }
  cycleRepeat() {
    const next = { off: "context", context: "track" }[this.player?.repeating ?? "off"] ?? "off";
    this.holdMusic({ repeating: next });
    void this.music("repeat", { state: next });
  }
  private nextVolume: number | null = null;
  private volumeBusy = false;
  async setVolume(v: number) {
    if (this.frozen) return;
    this.holdMusic({ volume: v });
    this.nextVolume = v;
    if (this.volumeBusy) return;
    this.volumeBusy = true;
    while (this.nextVolume !== null) {
      const now: number = this.nextVolume;
      this.nextVolume = null;
      // HomeBot reads a plain 0 as "not given", so silence is sent as a hair above it.
      await this.music("volume_set", { volume_level: now === 0 ? 0.001 : Math.min(1, now / 100 + 0.001) }, "The volume didn’t change");
      await pause(300);
    }
    this.volumeBusy = false;
  }
  async playOn(device: { id: string; name: string }) {
    this.holdMusic({ speaker: device.name });
    try {
      check(await apiPost("/api/spotify/transfer", { device_id: device.id, device_name: device.name, play: this.player?.playing === true }));
    } catch {
      this.hold = null;
      this.say(`${device.name} didn’t answer`);
    }
  }
  /** Plays from one record to the end of its crate, then from the front. */
  playSongs(songs: Song[], from?: Song) {
    if (songs.length === 0) return;
    const i = from ? Math.max(0, songs.findIndex((s) => s.uri === from.uri)) : 0;
    const order = [...songs.slice(i), ...songs.slice(0, i)].slice(0, 50);
    void this.start(order[0].title, true, { uris: order.map((s) => s.uri) });
  }
  playWhole(t: { uri: string; name: string }) {
    void this.start(t.name, false, { context_uri: t.uri });
  }
  private async start(name: string, isSong: boolean, what: Lights) {
    if (this.frozen || this.musicStarting) return;
    this.musicStarting = name;
    this.emit();
    const tell = async (action: string, params: Lights) => check(await apiPost(`/api/entities/${SPOTIFY}/action`, { action, params }));
    // Spotify would start a shuffled list anywhere, not at the record that was tapped.
    if (isSong && this.player?.id === SPOTIFY && this.player.shuffle) await tell("shuffle", { state: false }).catch(() => {});
    await tell("play", what).catch((e) => this.say(wordsOf(e) ?? `${name} didn’t start. Pick a speaker, then try again.`));
    this.musicStarting = null;
    this.emit();
  }
  async askMood(text: string) {
    const t = text.trim();
    if (t.length < 2 || this.frozen || this.moodBusy) return;
    this.moodBusy = true;
    this.emit();
    try {
      const r = await apiPost<{ line: string; songs: Song[] }>("/api/music/mood", { text: t.slice(0, 200) }, 45_000);
      this.comingUp = r.songs.slice(1);
      this.say(r.line || `${r.songs.length} songs for that`);
    } catch (e) {
      this.say(wordsOf(e) ?? "I couldn’t find songs for that");
    }
    this.moodBusy = false;
    this.emit();
  }

  // --- Printer ---
  printerBusy: string | null = null;
  get printer() {
    return readPrinter(this.entities["sensor.printer_status"]);
  }
  get chamberLight() {
    return this.entities["switch.printer_chamber_light"]?.state === "on";
  }
  get printerText() {
    const p = this.printer;
    return p.printing ? (p.paused ? "Paused" : `${p.percent}% printed`) : p.offline ? "Offline" : "Ready";
  }
  /** `label` shows on the page until the printer reports the change. */
  async print(action: string, params: Lights, label: string, entity = "sensor.printer_status") {
    if (this.frozen || this.printerBusy) return;
    const before = JSON.stringify([this.printer.state, this.printer.speed, this.chamberLight]);
    this.printerBusy = label;
    this.emit();
    try {
      check(await apiPost(`/api/entities/${entity}/action`, { action, params }));
      for (let i = 0; i < 40 && before === JSON.stringify([this.printer.state, this.printer.speed, this.chamberLight]); i++) await pause(250);
    } catch {
      this.say("The printer didn’t respond");
    }
    this.printerBusy = null;
    this.emit();
  }

  // --- Monitor ---
  private monitorHold: MonitorHold | null = null;
  private monitorQueue: { kind: string; action: string; params: Lights }[] = [];
  private monitorBusy = false;
  get monitor() {
    return readMonitor(this.entities[MONITOR], this.monitorHold);
  }
  get monitorText() {
    const m = this.monitor;
    return !m ? "No answer" : !m.on ? "Off" : m.source || "On";
  }
  /** One command at a time, and only the newest of each kind: the monitor needs a second or two for each. */
  async setMonitor(change: MonitorHold) {
    if (this.frozen || !this.monitor) return;
    this.monitorHold = { ...this.monitorHold, ...change };
    this.emit();
    for (const [kind, value] of Object.entries(change)) {
      const action = kind === "on" ? (value ? "turn_on" : "turn_off") : kind === "muted" ? "set_mute" : `set_${kind}`;
      this.monitorQueue = [...this.monitorQueue.filter((q) => q.kind !== kind), { kind, action, params: kind === "on" ? {} : { [kind]: value } }];
    }
    if (this.monitorBusy) return;
    this.monitorBusy = true;
    for (let next = this.monitorQueue.shift(); next; next = this.monitorQueue.shift()) {
      try {
        check(await apiPost(`/api/entities/${MONITOR}/action`, { action: next.action, params: next.params }));
      } catch {
        if (this.monitorQueue.length === 0) this.monitorHold = null;
        this.say("The monitor didn’t respond");
      }
    }
    this.monitorBusy = false;
    const hold = this.monitorHold;
    setTimeout(() => { if (hold && this.monitorHold === hold) { this.monitorHold = null; this.emit(); } }, 6000);
  }

  // --- Routines and timers ---
  private routinesTurn = 0;
  loadRoutines = async () => {
    const mine = this.routinesTurn;
    const got = await getRoutines().catch(() => null);
    if (mine !== this.routinesTurn) return; // a tap since then knows better
    if (got) this.routines = got;
    this.routinesMissing = !got && !this.routines;
    this.emit();
  };
  /** Shows the change at once, then what HomeBot answers. One that fails goes back. */
  async changeRoutines(failed: string, show: (r: RoutinesPage) => RoutinesPage, send: () => Promise<RoutinesPage>): Promise<unknown> {
    const before = this.routines;
    if (!before) return null;
    const mine = ++this.routinesTurn;
    this.routines = show(before);
    this.emit();
    try {
      const got = await send();
      if (mine === this.routinesTurn) this.routines = got;
      this.emit();
      return null;
    } catch (e) {
      if (mine === this.routinesTurn) this.routines = before;
      if (failed) this.say(failed);
      this.emit();
      void this.loadRoutines();
      return e;
    }
  }
}

export const store = new HomeStore();

/** The home, live. Every reading and every action hangs off what this returns. */
export function useStore(): HomeStore {
  useSyncExternalStore(store.subscribe, store.snapshot, () => 0);
  return store;
}

/** Feeds the live readings into the store. Called once, by the shell. */
export function followReadings(): () => void {
  const live = getEntityStore();
  store.heard = live.heardAt;
  const take = () => {
    const now = live.getSnapshot();
    store.setReadings(now.entitiesMap, now.isConnected, !now.isConnected && now.error !== null);
  };
  const stop = live.subscribe(take);
  take();
  const rest = pollWhileShown(store.load, 5 * 60_000, { now: false });
  return () => {
    stop();
    rest();
  };
}
