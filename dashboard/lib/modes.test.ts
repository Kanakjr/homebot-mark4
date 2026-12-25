import { test } from "node:test";
import assert from "node:assert/strict";
import { parseModes, parseRunResult } from "./modes.ts";

const study = {
  id: "study",
  name: "Study",
  icon: "📖",
  symbol: "book",
  detail: "Table full",
  lamps: [
    { entity_id: "light.table_lamp", on: true, percent: 100, kelvin: 2700 },
    { entity_id: "switch.corner_lamp", on: true },
  ],
  purifier: "silent",
};

test("keeps a good reply as it is", () => {
  assert.deepEqual(parseModes({ active: "study", modes: [study] }), { active: "study", modes: [study] });
});

test("an active mode that is not in the list counts as none", () => {
  for (const active of [null, undefined, "party", 3]) {
    assert.equal(parseModes({ active, modes: [study] }).active, null);
  }
});

test("drops broken modes and lamps, and a missing purifier is null", () => {
  const reply = { modes: [null, { id: "x" }, { id: "bright", name: "Bright", lamps: [{}, { entity_id: "a", on: "yes" }] }] };
  const { modes } = parseModes(reply);
  assert.deepEqual(modes.map((m) => [m.id, m.lamps, m.purifier]), [["bright", [], null]]);
});

test("refuses a reply with no usable modes", () => {
  for (const reply of [null, "<html>", {}, { modes: [{}] }, { detail: "nope" }]) {
    assert.throws(() => parseModes(reply));
  }
});

test("a home without lamps has an empty list", () => {
  assert.deepEqual(parseModes({ active: null, modes: [] }), { active: null, modes: [] });
});

test("reads a run result, and refuses one without a status", () => {
  const reply = { status: "partial", mode: "study", name: "Study", failed: ["Bedside"], active: null };
  assert.deepEqual(parseRunResult(reply), reply);
  assert.throws(() => parseRunResult({ detail: "No such mode" }));
});
