// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { pollWhileShown, type Page } from "./poll.ts";

function fakePage(hidden = false) {
  const listeners = new Set<() => void>();
  const page: Page = { hidden: () => hidden, onChange: (t) => (listeners.add(t), () => void listeners.delete(t)) };
  const set = (h: boolean) => { hidden = h; listeners.forEach((t) => t()); };
  return { page, set, listeners };
}

test("runs now, on the beat, not at all while hidden, and at once when shown again", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { page, set } = fakePage();
  let runs = 0;
  const stop = pollWhileShown(() => runs++, 1000, { page });
  assert.equal(runs, 1);
  t.mock.timers.tick(3000);
  assert.equal(runs, 4);
  set(true);
  t.mock.timers.tick(3_600_000);
  assert.equal(runs, 4, "nothing while hidden");
  set(false);
  assert.equal(runs, 5, "at once");
  t.mock.timers.tick(1000);
  assert.equal(runs, 6);
  stop();
});

test("opened hidden, it asks once and then waits to be seen", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { page } = fakePage(true);
  let runs = 0;
  const stop = pollWhileShown(() => runs++, 1000, { page });
  t.mock.timers.tick(5000);
  assert.equal(runs, 1);
  stop();
});

test("stop removes the beat and the listener; now:false skips the first run", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { page, listeners } = fakePage();
  let runs = 0;
  const stop = pollWhileShown(() => runs++, 1000, { page, now: false });
  assert.equal(runs, 0);
  stop();
  t.mock.timers.tick(5000);
  assert.equal(runs, 0);
  assert.equal(listeners.size, 0);
});
