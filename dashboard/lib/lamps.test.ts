import { test } from "node:test";
import assert from "node:assert/strict";
import { exactLight, lampBody, lampState, lampWords, looksLike, modeState, quietsAccent, soften, swatch } from "./lamps.ts";
import type { HomeLamp } from "./home.ts";
import type { ColourChoice, EntityInfo } from "./types.ts";

const A: HomeLamp = { role: "bedside_light", entity_id: "light.a", name: "A", dims: true };
const B: HomeLamp = { role: "main_light", entity_id: "light.b", name: "B", dims: true };
const P: HomeLamp = { role: "accent_light", entity_id: "switch.p", name: "P", dims: false };
const choices: ColourChoice[] = [
  { id: "candle", name: "Candle", kind: "white", lamps: [{ entity_id: "light.a", kelvin: 2200, swatch: "#FF9434" }, { entity_id: "light.b", kelvin: 2200, swatch: "#FF9434" }] },
  { id: "warm", name: "Warm", kind: "white", lamps: [{ entity_id: "light.a", kelvin: 2700, swatch: "#FFB760" }, { entity_id: "light.b", kelvin: 2700, swatch: "#FFB760" }] },
  { id: "white", name: "White", kind: "white", lamps: [{ entity_id: "light.a", kelvin: 4000, swatch: "#FFDCAE" }] },
  { id: "rose", name: "Rose", kind: "colour", lamps: [{ entity_id: "light.a", rgb: [255, 122, 176], swatch: "#FF7AB0" }] },
];
const e = (id: string, state: string, attributes = {}): EntityInfo => ({ entity_id: id, state, friendly_name: id, attributes });

test("reads a white, a named colour, a colour of no name and a lamp that does not answer", () => {
  assert.deepEqual(lampState(A, e("light.a", "on", { brightness: 40, color_temp_kelvin: 2750 }), choices), { on: true, percent: 40, colour: "warm" });
  assert.equal(lampState(A, e("light.a", "on", { rgb_color: [250, 120, 170] }), choices)?.colour, "rose");
  assert.deepEqual(lampState(A, e("light.a", "on", { rgb_color: [0, 255, 0] }), choices)?.colour, [0, 255, 0]);
  assert.equal(lampState(A, e("light.a", "unavailable"), choices), null);
  assert.equal(lampState(P, e("switch.p", "on"), choices)?.percent, 100);
});

test("dimming never sends a colour again; a new colour is sent once, inside the lamp's range", () => {
  const lamp = e("light.a", "on", { brightness: 40, min_color_temp_kelvin: 2500, max_color_temp_kelvin: 6500 });
  assert.deepEqual(lampBody({ on: true, percent: 60, colour: "warm" }, A, lamp, "warm", choices), { state: "on", brightness: 60 });
  assert.equal(lampBody({ on: true, percent: 60, colour: "candle" }, A, lamp, "warm", choices).color_temp_kelvin, 2500);
  assert.deepEqual(lampBody({ on: true, percent: 60, colour: "rose" }, A, lamp, "warm", choices).rgb_color, [255, 122, 176]);
  assert.deepEqual(lampBody({ on: true, percent: 60, colour: [1, 2, 3] }, A, lamp, "warm", choices), { state: "on", brightness: 60 });
});

test("a wish is met by a report a shade off, not by another lamp state", () => {
  const wish = { on: true, percent: 50, colour: [200, 10, 10] as [number, number, number] };
  assert.ok(looksLike({ on: true, percent: 51, colour: [210, 14, 6] }, wish, B));
  assert.ok(!looksLike({ on: false, percent: 50, colour: [200, 10, 10] }, wish, B));
  assert.ok(!looksLike({ on: true, percent: 80, colour: [200, 10, 10] }, wish, B));
  assert.ok(looksLike({ on: false, percent: 3, colour: null }, { ...wish, on: false }, B));
});

test("modes, accents and swatches", () => {
  const now = { on: false, percent: 20, colour: "white" };
  assert.deepEqual(modeState({ entity_id: "light.a", on: true, percent: 100, kelvin: 2700 }, A, now, undefined, choices), { on: true, percent: 100, colour: "warm" });
  assert.deepEqual(modeState({ entity_id: "switch.p", on: true }, P, now, undefined, choices), { ...now, on: true });
  assert.deepEqual(choices.map(quietsAccent), [true, true, false, true]);
  assert.equal(swatch("rose", A, choices), "#FF7AB0");
  assert.equal(swatch("warm", P, choices), "#FFB760");
  assert.equal(swatch([1, 2, 3], A, choices), "rgb(1 2 3)");
  assert.equal(soften("#000000", 0.5, "#FFFFFF"), "rgb(128 128 128)");
  assert.deepEqual(exactLight(e("light.a", "on", { color_temp_kelvin: 3300 })), { color_temp_kelvin: 3300 });
});

test("words", () => {
  assert.deepEqual([lampWords(0, 0), lampWords(1, 1), lampWords(0, 3), lampWords(1, 3), lampWords(2, 2), lampWords(2, 3), lampWords(3, 3)],
    [null, "Lamp on", "All lamps off", "One lamp on", "Both lamps on", "Two lamps on", "All three lamps on"]);
});
