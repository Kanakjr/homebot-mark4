import { test } from "node:test";
import assert from "node:assert/strict";
import { parseColours, shownLight } from "./colours.ts";

const TABLE = "light.table_lamp";
const BED = "light.bedside";

const white = (id: string, kelvin: number) => ({
  id,
  name: id,
  kind: "white",
  lamps: [TABLE, BED].map((entity_id) => ({ entity_id, kelvin, swatch: "#fff" })),
});
const pair = (id: string, table: number[], bed: number[]) => ({
  id,
  name: id,
  kind: "colour",
  lamps: [
    { entity_id: TABLE, rgb: table, swatch: "#000" },
    { entity_id: BED, rgb: bed, swatch: "#111" },
  ],
});
// The same values as core/colours.py
const reply = {
  colours: [
    white("candle", 2200),
    white("warm", 2700),
    white("white", 4000),
    white("daylight", 6500),
    pair("ember", [255, 25, 0], [255, 106, 16]),
    pair("sunset", [255, 106, 0], [255, 46, 122]),
    pair("rose", [255, 0, 92], [255, 122, 176]),
    pair("violet", [122, 0, 255], [74, 92, 255]),
    pair("ocean", [0, 87, 255], [24, 225, 255]),
    pair("forest", [0, 255, 100], [25, 255, 223]),
  ],
};
const colours = parseColours(reply);

const lamp = (attributes: Record<string, unknown>, state = "on") => ({
  entity_id: "x",
  friendly_name: "x",
  state,
  attributes,
});

test("keeps a good reply as it is", () => {
  assert.deepEqual(colours, reply.colours);
});

test("refuses a reply with no usable colours", () => {
  const broken = { id: "a", name: "A", kind: "white", lamps: [{ entity_id: TABLE, swatch: "#fff" }] };
  for (const bad of [null, "<html>", {}, { colours: [null, broken] }, { detail: "nope" }]) {
    assert.throws(() => parseColours(bad));
  }
});

test("a home without colour lamps has an empty list", () => {
  assert.deepEqual(parseColours({ colours: [] }), []);
});

test("a reported white wins over a colour", () => {
  const both = lamp({ color_temp: 4100, rgb_color: [0, 87, 255] });
  assert.equal(shownLight(lamp({ rgb_color: [0, 0, 0], color_temp: 0 })), null);
  assert.deepEqual(shownLight(lamp({ rgb_color: [0, 44, 128], color_temp: 0 })), { rgb: [0, 88, 255] });
  assert.deepEqual(shownLight({ ...both, color_temp_kelvin: 6000 }), { kelvin: 6000 });
});
