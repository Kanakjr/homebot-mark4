import { test } from "node:test";
import assert from "node:assert/strict";
import { costName, parseCosts } from "./costs.ts";

test("reads costs, biggest first, and leaves out what cost nothing", () => {
  const r = parseCosts({ currency: "USD", estimate: true, total: 0.9, today: 0.2, features: [{ id: "chat", usd: 0.1 }, { id: "ipad_talk", usd: 0.8 }, { id: "x", usd: 0 }, null] });
  assert.deepEqual(r.features.map((f) => f.id), ["ipad_talk", "chat"]);
  assert.equal(r.today, 0.2);
});

test("refuses something that is not a cost report", () => {
  assert.throws(() => parseCosts({ detail: "Not Found" }));
  assert.throws(() => parseCosts(null));
  assert.equal(costName("something new"), "Other");
});
