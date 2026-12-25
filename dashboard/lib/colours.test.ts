import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceForLamp, choiceForRoom, failedMessage, lampAnswered, lampParams, parseColours, shownLight } from "./colours.ts";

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

test("each lamp marks every choice it was set to", () => {
  for (const choice of colours) {
    for (const want of choice.lamps) {
      let attributes: Record<string, unknown> = { rgb_color: want.rgb, color_temp: null };
      if (want.kelvin) {
        // the bedside lamp stops at 2500 K
        const kelvin = want.entity_id === BED ? Math.max(2500, want.kelvin) : want.kelvin;
        attributes = { rgb_color: null, color_temp: kelvin };
      }
      assert.equal(choiceForLamp(lamp(attributes), colours, want.entity_id), choice.id, `${choice.id} ${want.entity_id}`);
    }
  }
});

test("a dimmed colour is scaled up before it is compared", () => {
  assert.equal(choiceForLamp(lamp({ rgb_color: [0, 44, 128], color_temp: 0 }), colours, TABLE), "ocean");
});

test("a colour further than 24 from every choice marks nothing", () => {
  assert.equal(choiceForLamp(lamp({ rgb_color: [0, 111, 255] }), colours, TABLE), "ocean");
  assert.equal(choiceForLamp(lamp({ rgb_color: [0, 112, 255] }), colours, TABLE), null);
});

test("a colour is judged against that lamp's colour of the pair", () => {
  assert.equal(choiceForLamp(lamp({ rgb_color: [24, 225, 255] }), colours, BED), "ocean");
  assert.equal(choiceForLamp(lamp({ rgb_color: [24, 225, 255] }), colours, TABLE), null);
});

test("a reported white wins over a colour", () => {
  const both = lamp({ color_temp: 4100, rgb_color: [0, 87, 255] });
  assert.equal(choiceForLamp(both, colours, TABLE), "white");
  assert.deepEqual(shownLight({ ...both, color_temp_kelvin: 6000 }), { kelvin: 6000 });
});

test("off, unavailable or silent lamps mark nothing", () => {
  assert.equal(choiceForLamp(lamp({ color_temp: 2700 }, "off"), colours, TABLE), null);
  assert.equal(choiceForLamp(lamp({ color_temp: 2700 }, "unavailable"), colours, TABLE), null);
  assert.equal(choiceForLamp(undefined, colours, TABLE), null);
  for (const attributes of [{}, { rgb_color: null }, { rgb_color: [0, 0, 0], color_temp: 0 }, { rgb_color: [1] }]) {
    assert.equal(choiceForLamp(lamp(attributes), colours, TABLE), null);
  }
});

test("the room marks a choice only when every lamp that is on shows it", () => {
  const ocean = { [TABLE]: lamp({ rgb_color: [0, 87, 255] }), [BED]: lamp({ rgb_color: [24, 225, 255] }) };
  assert.equal(choiceForRoom(ocean, colours), "ocean");
  assert.equal(choiceForRoom({ ...ocean, [BED]: lamp({ color_temp: 2700 }) }, colours), null);
  assert.equal(choiceForRoom({ ...ocean, [BED]: lamp({}) }, colours), null);
  assert.equal(choiceForRoom({ ...ocean, [BED]: lamp({ color_temp: 2700 }, "off") }, colours), "ocean");
  assert.equal(choiceForRoom({ [TABLE]: lamp({}, "off"), [BED]: lamp({}, "off") }, colours), null);
  assert.equal(choiceForRoom({}, colours), null);
});

test("never sends a brightness", () => {
  for (const want of colours.flatMap((c) => c.lamps)) {
    assert.deepEqual(Object.keys(lampParams(want)), [want.rgb ? "rgb_color" : "color_temp_kelvin"]);
  }
});

test("names the lamps that did not answer", () => {
  assert.equal(failedMessage([]), null);
  assert.equal(failedMessage(["Bedside lamp"]), "Bedside lamp did not answer");
  assert.equal(failedMessage(["Table lamp", "Bedside lamp"]), "Table lamp and Bedside lamp did not answer");
  assert.equal(lampAnswered({ success: true, result: { success: false } }), false);
  assert.equal(lampAnswered({ success: true, result: { is_on: true } }), true);
});
