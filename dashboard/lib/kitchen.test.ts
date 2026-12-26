import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bench, cookerPicture, cookWord, countdown, dayOf, ideas, levelItem, parseBook, parseKitchen, settingCooker, sourceLine, steamLine, type Cooking } from "./kitchen.ts";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const book = parseBook(read("../../config/kitchen.json"));
const art = read("../components/kitchen/art.json") as Record<string, string[]>;
const recipe = (id: string) => book.recipes.find((r) => r.id === id)!;
const tandoori = recipe("tandoori-chicken-turmeric-rice");
const at = (step: number, left: number | null = null): Cooking => ({ recipe: tandoori.id, pan: false, step, left, added: 0, steps: tandoori.steps });
const stepOf = (kind: string) => tandoori.steps.findIndex((s) => s.kind === kind);

test("everything that can be shown has a picture", () => {
  const missing = new Set<string>();
  const need = (name: string) => { if (!art[name]?.length) missing.add(name); };
  const level = (n: 1 | 2, what: string) => { if (what) { need(`level${n}/${what}`); if (n === 1) need(`level1/${what}/done`); } };
  for (const r of book.recipes) {
    need(`dish/${r.id}`);
    r.ingredients.forEach((i) => need(`item/${i.item}`));
    if (r.cooker) { level(1, r.cooker.level1); level(2, r.cooker.level2); }
    if (r.pan || !r.cooker) need(`pan/${r.id}`);
    for (const s of [...r.steps, ...(r.pan ?? [])]) { bench(r, s).forEach((i) => need(`item/${i}`)); if (s.pan === "base") need(`pan/${r.id}/base`); }
  }
  for (const f of book.fish) need(`fish/${f.id}`);
  for (const s of book.settings) { need(`item/${s.item}`); const c = settingCooker(s); if (c.level1) need(`level1/${c.level1}`); if (c.level2) need(`level2/${c.level2}`); }
  assert.deepEqual([...missing], []);
});

test("every shape of the drawings can be read", () => {
  for (const [name, shapes] of Object.entries(art)) for (const s of shapes) assert.ok(s.split("|").length >= 7 && /^[Mm]/.test(s.split("|")[6]), name);
});

test("a day is that day here, not in London", () => {
  const d = dayOf("2027-01-01");
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2027, 0, 1, 0]);
});

test("the countdown rounds up and stops at zero", () => {
  assert.deepEqual([countdown(680), countdown(59.2), countdown(0), countdown(-4)], ["11:20", "1:00", "0:00", "0:00"]);
});

test("the sidebar says steam, the minutes, or ready", () => {
  assert.equal(cookWord(null, null), null);
  assert.equal(cookWord(at(stepOf("steam")), null), "Steam");
  assert.equal(cookWord(at(stepOf("cook"), 61), 61), "2 min");
  assert.equal(cookWord(at(stepOf("cook"), 0), 0), "Ready");
  assert.equal(cookWord(at(0), null), "On");
});

test("ideas are of the other kinds, plus a quick one, and not already planned", () => {
  const week = [tandoori.id, "surmai-lemon-rice"].map((r, i) => ({ date: `2027-01-0${i + 1}`, recipe: r }));
  for (let day = 0; day < 30; day++) {
    const got = ideas(book, week, day);
    assert.equal(got.length, 3);
    assert.deepEqual(got.slice(0, 2).map((r) => r.kind), ["fish", "veg"]);
    assert.ok(got[2].minutes <= 20 && !got.some((r) => week.some((d) => d.recipe === r.id)) && new Set(got).size === 3);
  }
});

test("the picture follows the step", () => {
  assert.equal(cookerPicture(tandoori, at(0)).show, "bench");
  assert.deepEqual(cookerPicture(tandoori, at(stepOf("steam"))), { show: "combi", level1: true, level2: true, labels: false });
  assert.equal(cookerPicture(tandoori, at(tandoori.steps.length - 1)).show, "plate");
  assert.equal(levelItem("turmeric rice", tandoori), "rice");
});

test("steam comes before the countdown, and an untested pan version says so", () => {
  assert.match(steamLine(tandoori.cooker)!, /steams for 5 to 10 minutes first, then the countdown starts/);
  assert.equal(steamLine(null), null);
  assert.equal(sourceLine(tandoori, true).sure, false);
});

test("an answer without a kitchen is an error, not an empty page", () => {
  assert.throws(() => parseKitchen({ detail: "Not Found" }));
  assert.throws(() => parseBook(null));
  assert.equal(parseKitchen({ week: [], groceries: [], mine: null, cook: null }).cook, null);
});
