import assert from "node:assert/strict";
import { test } from "node:test";

import { placed, SAMPLE_ROOMS, stateOf } from "./floorplan.ts";
import type { EntityInfo, FloorplanDevice } from "./types.ts";

const device = (svg_id: string, at: Partial<FloorplanDevice> = {}): FloorplanDevice => ({ svg_id, entity_id: "light.a", type: "light", label: "A", ...at });
const entity = (state: string) => ({ entity_id: "x", state }) as EntityInfo;

test("a device sits on its usual place, or on the one the home gave it", () => {
  assert.deepEqual(placed([device("light_bed")]).map((d) => [d.x, d.y]), [[520, 130]]);
  assert.deepEqual(placed([device("mine", { x: 0, y: 5 })]).map((d) => [d.x, d.y]), [[0, 5]]);
  assert.deepEqual(placed([device("nowhere")]), []);
});

test("sample rooms stay inside the drawing", () => {
  for (const r of SAMPLE_ROOMS) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 1000 && r.y + r.height <= 500, r.name);
});

test("states in words", () => {
  assert.deepEqual(stateOf(undefined, "light"), { isOn: false, text: "Not answering" });
  assert.deepEqual(stateOf(entity("on"), "light"), { isOn: true, text: "on" });
  assert.deepEqual(stateOf(entity("24.63"), "sensor"), { isOn: false, text: "24.6" });
  assert.deepEqual(stateOf(entity("RUNNING"), "sensor"), { isOn: false, text: "RUNNING" });
});
