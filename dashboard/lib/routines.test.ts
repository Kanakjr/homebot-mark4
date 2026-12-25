import { test } from "node:test";
import assert from "node:assert/strict";
import { lastRun, parseRoutines, refusal } from "./routines.ts";

const routine = { id: "a", name: "A", icon: "", when: "", detail: "", on: true, next_run: null, last_run: null, last_result: null };

test("reads the page and drops what is broken", () => {
  const page = parseRoutines({ paused: true, routines: [routine, { id: "" }, null], timers: [{ id: "t", name: "Lights off", time: "23:10" }, 3] });
  assert.equal(page.paused, true);
  assert.deepEqual(page.routines, [routine]);
  assert.deepEqual(page.timers, [{ id: "t", name: "Lights off", time: "23:10" }]);
});

test("an answer without routines is an error, not an empty page", () => {
  assert.throws(() => parseRoutines({ detail: "Not Found" }));
  assert.throws(() => parseRoutines(null));
});

test("says when it last ran", () => {
  const now = new Date(2026, 11, 25, 12, 0);
  const ran = (d: Date) => lastRun({ ...routine, last_run: d.toISOString(), last_result: "Done" }, now);
  assert.equal(lastRun(routine, now), "Has not run yet");
  assert.equal(ran(new Date(2026, 11, 25, 5, 30)), "Today 05:30: Done");
  assert.equal(ran(new Date(2026, 11, 24, 23, 59)), "Yesterday 23:59: Done");
  assert.equal(ran(new Date(2026, 11, 20, 5, 30)), "20 Dec 05:30: Done");
});

test("says why HomeBot refused", () => {
  assert.equal(refusal(new Error('API 400: {"detail":"nothing is printing right now."}')), "Nothing is printing right now.");
  for (const e of [new Error("API 500: oops"), new Error("API 400: <html>"), new Error('API 400: {"detail":3}'), "x"]) assert.equal(refusal(e), null);
});
