// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { FRAME_TIMEOUT, frameWait, retryWait, startStills, type Timers } from "./camera.ts";

function clock() {
  let t = 0, id = 0;
  const waiting = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    now: () => t,
    set: (fn, ms) => (waiting.set(++id, { at: t + ms, fn }), id),
    clear: (h) => void waiting.delete(h as number),
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const next = [...waiting].filter(([, w]) => w.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      waiting.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    t = end;
  };
  return { timers, advance, waiting };
}

/** Pictures that answer after `takes` ms, or never when it is null. */
function rig(takes: number | null, ok = true) {
  const c = clock();
  const seen = { asked: 0, open: 0, most: 0, cancelled: 0 };
  const loop = startStills({
    every: 500,
    timers: c.timers,
    told: () => {},
    load: (done) => {
      seen.asked++;
      seen.most = Math.max(seen.most, ++seen.open);
      if (takes !== null) c.timers.set(() => { seen.open--; done(ok); }, takes);
      return { cancel: () => { seen.open--; seen.cancelled++; } };
    },
  });
  return { ...c, seen, loop };
}

test("live video is retried with growing waits, up to a minute", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(retryWait), [6000, 12000, 24000, 48000, 60000, 60000]);
});

test("stills slow down when the page is left alone, and when nothing arrives", () => {
  assert.equal(frameWait(500, 0, 0), 500);
  assert.equal(frameWait(500, 0, 5 * 60_000), 2000);
  assert.equal(frameWait(500, 0, 15 * 60_000), 5000);
  assert.equal(frameWait(30_000, 0, 60 * 60_000), 30_000);
  assert.equal(frameWait(500, 3, 0), 5000);
  assert.equal(frameWait(500, 31, 0), 30_000);
});

test("a visible camera gets two pictures a second", () => {
  const r = rig(10);
  r.advance(10_000);
  assert.equal(r.seen.asked, 20);
});

test("never two pictures at once, however slow they are", () => {
  const r = rig(3000);
  r.advance(30_000);
  assert.equal(r.seen.most, 1);
  assert.equal(r.seen.asked, 9);
});

test("a picture that never answers is given up and the loop goes on", () => {
  const r = rig(null);
  r.advance(FRAME_TIMEOUT + 500);
  assert.equal(r.seen.cancelled, 1);
  assert.equal(r.seen.asked, 2);
  assert.equal(r.seen.most, 1);
});

test("an untouched page asks far less over a night, and a touch brings the pace back", () => {
  const r = rig(10);
  r.advance(8 * 3600_000);
  assert.ok(r.seen.asked < 6500, `asked ${r.seen.asked}; twice a second would be 56 000`);
  const before = r.seen.asked;
  r.loop.touch();
  assert.equal(r.seen.asked, before + 1, "asks at once");
  r.advance(10_000);
  assert.ok(r.seen.asked - before >= 19);
});

test("stop leaves nothing running", () => {
  const r = rig(null);
  r.loop.stop();
  assert.equal(r.waiting.size, 0);
  assert.equal(r.seen.cancelled, 1);
});
