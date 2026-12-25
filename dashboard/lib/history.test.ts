import assert from "node:assert/strict";
import { test } from "node:test";
import { compareEnergy, dayEvents, gapLine, peakText, spell, type AirReport, type DayReport, type EnergyReport } from "./history.ts";

test("lengths read like speech", () => {
  assert.deepEqual([0.2, 59, 61, 3600, 7500].map(spell), ["1 sec", "59 sec", "1 min", "1 h", "2 h 5 min"]);
});

test("a day's events are newest first, and an open door says so", () => {
  const d = { start: 0, end: 1000, until: 500, lamps: [[0, 100]], door: [[450, 500]], music: [[200, 320]] } as unknown as DayReport;
  assert.deepEqual(dayEvents(d).map((e) => e.text), ["Door opened, still open", "Music, 2 min", "Lamps off"]);
});

test("energy is compared only with a period that was recorded", () => {
  const r = (units: number, previous_units: number | null) => ({ range: "week", units, previous_units }) as EnergyReport;
  assert.equal(compareEnergy(r(5, null)), null);
  assert.equal(compareEnergy(r(5, 0.01)), null);
  assert.equal(compareEnergy(r(5, 5.1))?.text, "About the same as before");
  assert.deepEqual(compareEnergy(r(5, 10)), { text: "50% less than the week before", less: true });
});

test("the peak hour is a time of day", () => {
  const r = (peak_hour: number | null) => ({ metric: "dust", peak_hour }) as AirReport;
  assert.equal(peakText(r(null)), null);
  assert.equal(peakText(r(0)), "Dustiest around midnight");
  assert.equal(peakText(r(17)), "Dustiest around 5 in the evening");
});

test("a line breaks at a gap and stays inside its box", () => {
  const d = gapLine([0, 5, null, 20], 0, 10);
  assert.equal(d.match(/M/g)?.length, 2);
  assert.ok(d.includes("M1000.0 0.0h1"));
});
