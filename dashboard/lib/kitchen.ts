/** The kitchen (GET /api/kitchen and /api/kitchen/book). The rules live in core/kitchen.py; what is drawn from them is the same as in the app. */

export interface CookStep {
  kind: string;
  title: string;
  text: string;
  points: string[];
  minutes?: number | null;
  at?: { left: number; text: string } | null;
  /** What the pan looks like by now. */
  pan?: "bench" | "base" | "full" | null;
}
export interface Cooker {
  up: boolean;
  function: string;
  temp: number | null;
  minutes: number | null;
  range?: string | null;
  steam?: string | null;
  water?: number | null;
  level1: string;
  level2: string;
  source: string;
  note?: string | null;
}
export interface Recipe {
  id: string;
  title: string;
  meal: string;
  kind: string;
  serves: number;
  minutes: number;
  kcal: number;
  protein: number;
  satfat: number;
  cooker: Cooker | null;
  heat?: string | null;
  ingredients: { item: string; text: string; grams: number }[];
  spices: string[];
  steps: CookStep[];
  pan?: CookStep[] | null;
  done: string;
}
export interface FishFact { id: string; name: string; english: string; omega3: number; protein: number; verdict: string }
export interface CookerSetting { item: string; name: string; function: string; temp: number | null; minutes: string; water: string; source: string }
export interface KitchenBook { recipes: Recipe[]; fish: FishFact[]; settings: CookerSetting[] }

export interface PlannedDay { date: string; recipe: string }
export interface Grocery { item: string; name: string; shop: string; amount: string; days: string[]; staple: boolean; have: boolean }
export interface Cooking { recipe: string; pan: boolean; step: number; left: number | null; added: number; steps: CookStep[] }
export interface KitchenState { week: PlannedDay[]; groceries: Grocery[]; mine: Record<string, number>; cook: Cooking | null }

export function parseBook(value: unknown): KitchenBook {
  const b = value as KitchenBook | null;
  if (!b || !Array.isArray(b.recipes) || !Array.isArray(b.fish) || !Array.isArray(b.settings)) throw new Error("HomeBot sent no recipes");
  return b;
}
export function parseKitchen(value: unknown): KitchenState {
  const s = value as KitchenState | null;
  if (!s || !Array.isArray(s.week) || !Array.isArray(s.groceries)) throw new Error("HomeBot sent no kitchen");
  return { week: s.week, groceries: s.groceries, mine: s.mine ?? {}, cook: s.cook && s.cook.steps?.length ? s.cook : null };
}

/** The day as a local date. `new Date("2027-01-01")` would be midnight in London. */
export function dayOf(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export const weekday = (date: string, style: "long" | "short" | "narrow" = "long") => dayOf(date).toLocaleDateString(undefined, { weekday: style });
export const andList = (names: string[]) => new Intl.ListFormat(undefined, { type: "conjunction" }).format(names);

/** "11:20" */
export function countdown(seconds: number): string {
  const n = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const range = (s: string) => s.replace("-", " to ");
export const cookMinutes = (r: Recipe, mine: Record<string, number>) => (r.cooker?.minutes == null ? null : (mine[r.id] ?? r.cooker.minutes));
export const steamLine = (c: Cooker | null) =>
  c?.up ? `${c.function} steams for ${c.steam ? range(c.steam) : "a few"} minutes first${c.minutes == null ? "" : ", then the countdown starts"}. Keep the door shut.` : null;
export const short = (r: Recipe) => `${r.minutes} min, ${Math.floor(r.protein)} g protein`;
export const stepNow = (c: Cooking) => c.steps[Math.min(Math.max(0, c.step), c.steps.length - 1)];

/** "Steam", "12 min" or "On", for the sidebar. */
export function cookWord(c: Cooking | null, left: number | null): string | null {
  if (!c) return null;
  if (stepNow(c).kind === "steam") return "Steam";
  return left === null ? "On" : left > 0 ? `${Math.ceil(left / 60)} min` : "Ready";
}

/** One of each other kind, and something quick. The same ones all day. */
export function ideas(book: KitchenBook, week: PlannedDay[], day: number): Recipe[] {
  const now = book.recipes.find((r) => r.id === week[0]?.recipe);
  if (!now) return [];
  const planned = new Set(week.map((d) => d.recipe));
  const one = (test: (r: Recipe) => boolean): Recipe[] => {
    const all = book.recipes.filter((r) => r.id !== now.id && test(r));
    const fresh = all.filter((r) => !planned.has(r.id));
    const from = fresh.length ? fresh : all;
    return from.length ? [from[day % from.length]] : [];
  };
  const kinds = ["fish", "chicken", "veg"].filter((k) => k !== now.kind).flatMap((k) => one((r) => r.kind === k && r.meal === "dinner"));
  return [...kinds, ...one((r) => r.minutes <= 20 && !kinds.includes(r))];
}

/** The ingredient that gives a level of the cooker its name. */
export function levelItem(what: string, r: Recipe): string {
  if (what.includes("rice")) return "rice";
  const words = what.split(" ");
  return (r.ingredients.find((i) => words.some((w) => i.text.toLowerCase().includes(w))) ?? r.ingredients[0])?.item ?? "rice";
}

const DULL = ["small", "large", "thick", "clean", "piece", "pieces", "tbsp", "about", "half"];
/** What a step puts on the worktop: at most four things. */
export function bench(r: Recipe, s: CookStep): string[] {
  const text = s.text.toLowerCase();
  const names = r.ingredients
    .filter((i) => i.item.split("-").some((w) => text.includes(w)) || i.text.toLowerCase().split(/[^\p{L}]+/u).some((w) => w.length > 3 && !DULL.includes(w) && text.includes(w)))
    .map((i) => i.item);
  const show = [...new Set(names.length ? names : r.ingredients.slice(0, 1).map((i) => i.item))].slice(0, 3);
  if (/spice|chilli|turmeric|masala/.test(text)) show.push("spice");
  if (text.includes("coriander") && !show.includes("coriander")) show.push("coriander");
  return show.slice(0, 4);
}

/** Which picture belongs to a step with the cooker. */
export function cookerPicture(r: Recipe, c: Cooking): { show: "plate" } | { show: "bench" } | { show: "combi"; level1: boolean; level2: boolean; labels: boolean } {
  const s = stepNow(c);
  const set = Math.max(0, c.steps.findIndex((x) => x.kind === "set"));
  if (s.kind === "do" && c.step > set) return { show: "plate" };
  if (s.kind === "do" && !/Level|Combi Pan|Tray/.test(s.text)) return { show: "bench" };
  const done = c.steps.slice(0, c.step + 1).map((x) => x.text).join(" ");
  return { show: "combi", level1: c.step >= set || /Level 1|Combi Pan/.test(done), level2: c.step >= set || /Level 2|Bake Tray/.test(done), labels: c.step <= set };
}

export const usesSwitchUp = (s: CookerSetting) => s.function !== "Air Fry";
/** The drawing for a row of the settings table: crisp things on the tray over water, one-pot meals over rice. */
export function settingCooker(s: CookerSetting): Cooker {
  const up = usesSwitchUp(s);
  const food = ({ thigh: "chicken", breast: "lemon chicken", drumsticks: "chicken", rice: "chicken", surmai: "surmai", salmon: "surmai", prawns: "prawns", broccoli: "broccoli" } as Record<string, string>)[s.item] ?? "";
  const one = !up || s.item === "whole-chicken";
  const bottom = one ? `crisper ${({ "whole-chicken": "roast", surmai: "surmai", bangda: "bangda" } as Record<string, string>)[s.item] ?? "chicken"}` : s.function === "Combi Crisp" ? "water" : "rice";
  return { up, function: s.function, temp: s.temp, minutes: null, level1: s.item === "prawns" ? "" : bottom, level2: (one && s.item !== "prawns") || s.function === "Rice/Pasta" ? "" : food, source: s.source };
}

/** Where a setting or a pan version comes from, and whether it can be trusted. */
export function sourceLine(r: Recipe, pan: boolean): { text: string; sure: boolean } {
  if (pan) return { text: "Pan version not tested yet, so go by 74 °C and not by the clock", sure: false };
  const c = r.cooker;
  if (!c) return { text: `Done when: ${r.done.charAt(0).toLowerCase()}${r.done.slice(1)}`, sure: true };
  const note = c.note ? `. ${c.note}` : "";
  if (c.source === "Ninja chart") return { text: `Setting from Ninja’s own chart${note}`, sure: true };
  return { text: `${c.source === "community" ? "Other cooks’ timing" : "Worked out from Ninja’s settings"}, so check early${note}`, sure: false };
}

/** What can be said at a step. The first is shown large. */
export function asks(s: CookStep, left: number | null): string[] {
  if (left !== null) return ["How long left?", "add 3 minutes", "next"];
  if (s.kind === "steam") return ["It’s counting now", "next", "why is there no timer yet"];
  if (s.kind === "set") return ["I’ve started it", "read me the setting again"];
  return s.minutes == null ? ["Next", "go back", "what do I do now"] : ["Start the timer", "next", "go back"];
}
