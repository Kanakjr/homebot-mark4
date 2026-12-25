import { test } from "node:test";
import assert from "node:assert/strict";
import { withModel } from "./model-name.ts";

test("names the model when there is one", () => {
  assert.equal(withModel("Assistant", "Gemini (x)"), "Assistant · Gemini (x)");
});

test("leaves the text alone when the name is missing or blank", () => {
  for (const missing of [undefined, null, "", "  ", 7]) assert.equal(withModel("Assistant", missing), "Assistant");
});
