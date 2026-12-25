import { test } from "node:test";
import assert from "node:assert/strict";
import { knownState, numericState } from "./readings.ts";

test("numericState never invents a value", () => {
  assert.equal(numericState(undefined), null);
  for (const state of ["", " ", "unavailable", "unknown", "--", "12abc"]) {
    assert.equal(numericState({ state }), null, state);
  }
  assert.equal(numericState({ state: "0" }), 0);
  assert.equal(numericState({ state: "26.5" }), 26.5);
});

test("knownState returns only listed states", () => {
  assert.equal(knownState({ state: "unavailable" }, ["on", "off"]), null);
  assert.equal(knownState(undefined, ["on", "off"]), null);
  assert.equal(knownState({ state: "OFF" }, ["on", "off"]), "off");
});
