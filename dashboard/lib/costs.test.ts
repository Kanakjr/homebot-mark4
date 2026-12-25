import { test } from "node:test";
import assert from "node:assert/strict";
import { COST_PARTS, costColour, costName, dollars } from "./costs.ts";

test("every part has its own colour, and an unknown one is Other", () => {
  assert.equal(new Set(COST_PARTS.map(costColour)).size, COST_PARTS.length);
  assert.equal(costName("something new"), "Other");
});

test("small amounts are not shown as nothing", () => {
  assert.deepEqual([0, 0.001, 0.9].map(dollars), ["$0.00", "<$0.01", "$0.90"]);
});
