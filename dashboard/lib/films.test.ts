import assert from "node:assert/strict";
import { test } from "node:test";
import { filmClock, filmDay, nextPart, outText, partAfter, skippable, type Card, type Part, type Playing } from "./films.ts";

const part = (season: number, episode: number, watched = false, out = true): Part => ({ season, episode, watched, out });
const card = (episodes: Part[], more: Partial<Card> = {}): Card => ({ saved: false, resume: false, episodes, ...more });

test("a series goes on where it was left", () => {
  const all = [part(0, 1), part(1, 1, true), part(1, 2, true), part(2, 1), part(2, 2, false, false)];
  assert.deepEqual(nextPart(card(all)), part(2, 1));
  assert.deepEqual(nextPart(card(all, { season: 1, episode: 2 })), part(1, 2, true));
  assert.deepEqual(nextPart(card([part(1, 1), part(1, 2)])), part(1, 1));
  assert.deepEqual(nextPart(card([part(1, 1, true)])), part(1, 1, true));
  assert.equal(nextPart(card([part(1, 1, false, false)])), null);
  assert.deepEqual(partAfter(card(all), 1, 2), part(2, 1));
  assert.equal(partAfter(card(all), 2, 2), null);
});

test("only an intro, a recap or the credits can be skipped", () => {
  const p = { segments: [{ type: "intro", start: 10, end: 60 }, { type: "postcredits", start: 100, end: 160 }] } as Playing;
  assert.deepEqual(skippable(p, 20), { name: "Skip intro", to: 60 });
  assert.equal(skippable(p, 59), null);
  assert.equal(skippable(p, 120), null);
});

test("days and times read like speech", () => {
  const now = new Date(2026, 5, 10, 22);
  assert.equal(filmDay(new Date(2026, 5, 11, 1).toISOString(), now), "Tomorrow");
  assert.equal(outText(new Date(2026, 5, 10, 23).toISOString(), now), "out today");
  assert.equal(outText(null, now), "not out yet");
  assert.deepEqual([65, 3725].map(filmClock), ["1:05", "1:02:05"]);
});
