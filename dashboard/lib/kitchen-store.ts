"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { apiGet, apiPost, wordsOf } from "./api";
import { cookWord, parseBook, parseKitchen, stepNow, type Grocery, type KitchenBook, type KitchenState, type PlannedDay, type Recipe } from "./kitchen";
import { pollWhileShown } from "./poll";
import { store } from "./store";

type Send = Record<string, unknown>;

/** The kitchen as HomeBot has it. The same behaviour as the app's KitchenStore. */
class KitchenStore {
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

  book: KitchenBook | null = null;
  state: KitchenState | null = null;
  problem: string | null = null;
  /** The cook screen is showing. */
  following = false;
  /** The longer time of this cook was kept, so it is not offered again on top of itself. */
  kept = false;
  /** Where Back leads from a recipe. */
  tab = "/kitchen";
  private seen = 0; // when `state` came, so a countdown runs on between answers
  private turn = 0;
  private sending = 0; // a refresh must not undo what is still on its way

  recipe = (id: string | null | undefined): Recipe | null => this.book?.recipes.find((r) => r.id === id) ?? null;
  get tonight() { return this.recipe(this.state?.week[0]?.recipe); }
  get cooking() { return this.recipe(this.state?.cook?.recipe); }
  get toBuy() { return this.state?.groceries.filter((g) => !g.have) ?? []; }
  left(): number | null {
    const l = this.state?.cook?.left;
    return l == null ? null : Math.max(0, l - (performance.now() - this.seen) / 1000);
  }
  get word() { return cookWord(this.state?.cook ?? null, this.left()); }

  load = async () => {
    const mine = this.turn;
    try {
      if (!this.book) this.book = parseBook(await apiGet("/api/kitchen/book"));
      const got = parseKitchen(await apiGet("/api/kitchen"));
      if (mine === this.turn && this.sending === 0) this.take(got);
    } catch (e) {
      if (this.state) return;
      this.problem = /^API 404/.test(e instanceof Error ? e.message : "") ? "HomeBot needs its update before it can show the kitchen." : "HomeBot did not send the kitchen. Trying again shortly.";
      this.emit();
    }
  };
  private take(s: KitchenState) {
    this.state = s;
    this.seen = performance.now();
    this.problem = null;
    if (!s.cook) this.following = this.kept = false;
    this.emit();
  }
  /** Shows the change at once where that is safe, then what HomeBot answers. After a failure: what HomeBot really has. */
  private async send(failed: string, path: string, bodies: Send[], show?: (s: KitchenState) => KitchenState): Promise<boolean> {
    if (store.frozen) return false;
    const mine = ++this.turn;
    this.sending += 1;
    if (show && this.state) { this.state = show(this.state); this.emit(); }
    let got: KitchenState | null = null, no: unknown;
    try {
      for (const body of bodies) got = parseKitchen(await apiPost(`/api/kitchen/${path}`, body));
    } catch (e) {
      got = null;
      no = e;
    }
    this.sending -= 1;
    if (got) {
      if (mine === this.turn) this.take(got);
      return true;
    }
    store.say(wordsOf(no) ?? failed);
    await this.load();
    return false;
  }

  async start(r: Recipe, pan: boolean) {
    ready();
    if (await this.send("The recipe did not start", "cook", [{ action: "start", recipe: r.id, pan }])) { this.kept = false; this.follow(true); }
  }
  follow(on: boolean) { if (on) ready(); this.following = on && !!this.state?.cook; this.emit(); }
  cook(action: "next" | "back" | "timer" | "more" | "finish" | "stop", minutes?: number) {
    ready();
    return this.send("That did not reach HomeBot", "cook", [{ action, ...(minutes ? { minutes } : {}) }]);
  }
  plan = (day: PlannedDay, recipe: Recipe | null) => this.send("The dinner was not changed", "day", [{ date: day.date, recipe: recipe?.id ?? null }]);
  /** Two dinners change places. */
  swap(a: PlannedDay, b: PlannedDay) {
    if (a.date === b.date) return;
    const other = (d: PlannedDay) => (d.date === a.date ? { ...d, recipe: b.recipe } : d.date === b.date ? { ...d, recipe: a.recipe } : d);
    return this.send("The dinners were not swapped", "day", [{ date: a.date, recipe: b.recipe }, { date: b.date, recipe: a.recipe }], (s) => ({ ...s, week: s.week.map(other) }));
  }
  have = (g: Grocery, have: boolean) =>
    this.send("The list was not changed", "have", [{ item: g.item, have }], (s) => ({ ...s, groceries: s.groceries.map((x) => (x.item === g.item ? { ...x, have } : x)) }));
  async keep(r: Recipe, minutes: number | null, now = false) {
    if (!(await this.send("The time was not kept", "minutes", [{ recipe: r.id, minutes }]))) return;
    if (now) this.kept = true;
    store.say(minutes ? `${minutes} minutes next time` : "Back to the recipe’s own time");
    this.emit();
  }

  // --- Sound ---
  private rung = new Set<string>();
  /** Rings once when a countdown ends, and once when something has to go in. */
  listen() {
    const c = this.state?.cook, left = this.left();
    if (!c) return this.rung.clear();
    if (left === null) return;
    const key = `${c.recipe}${c.step}+${c.added}`, at = stepNow(c).at;
    const once = (k: string, notes: number[]) => { if (!this.rung.has(k)) { this.rung.add(k); ring(notes); } };
    if (at && left <= at.left * 60 && left > at.left * 60 - 20) once(`${key}at`, [660, 880]);
    if (left <= 0) once(key, [880, 660, 880, 660]);
  }
}

let audio: AudioContext | null = null;
/** Browsers only allow sound after a press, so the first press in the kitchen opens it. */
function ready() {
  try { audio ??= new AudioContext(); void audio.resume(); } catch { /* no sound here */ }
}
function ring(notes: number[]) {
  if (!audio || audio.state !== "running") return;
  notes.forEach((f, i) => {
    const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + i * 0.28;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    o.connect(g).connect(audio!.destination);
    o.start(t);
    o.stop(t + 0.27);
  });
}

export const kitchen = new KitchenStore();
export function useKitchen(): KitchenStore {
  useSyncExternalStore(kitchen.subscribe, kitchen.snapshot, () => 0);
  return kitchen;
}

/** Draws again every second while something counts down. */
export function useSeconds(on: boolean) {
  const [, tick] = useState(0);
  // Only draws; the bell below runs on a hidden page too.
  useEffect(() => (on ? pollWhileShown(() => tick((n) => n + 1), 1000, { now: false }) : undefined), [on]);
}

/** Keeps the kitchen up to date: often while cooking or on its page, now and then for the sidebar. Called once, by the shell. */
export function followKitchen(): () => void {
  let timer: ReturnType<typeof setTimeout>, last = 0;
  const again = async () => {
    const wait = kitchen.state?.cook ? 4_000 : location.pathname.startsWith("/kitchen") ? 20_000 : 120_000;
    if (document.visibilityState === "visible" && Date.now() - last >= wait) { last = Date.now(); await kitchen.load(); }
    timer = setTimeout(again, 2_000);
  };
  void again();
  const bell = setInterval(() => kitchen.listen(), 1000);
  const seen = () => { if (document.visibilityState === "visible") { last = Date.now(); void kitchen.load(); } };
  document.addEventListener("visibilitychange", seen);
  return () => { clearTimeout(timer); clearInterval(bell); document.removeEventListener("visibilitychange", seen); };
}
