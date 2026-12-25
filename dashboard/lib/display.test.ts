import assert from "node:assert/strict";
import { test } from "node:test";

import { dayLabeler, readableName, readableWhen, shortNumber } from "./display.ts";

test("days across New Year sort by the full day and show the year", () => {
  const days = ["2027-01-02", "2026-12-31", "2027-01-01", "2026-12-25"];
  const sorted = [...days].sort((a, b) => a.localeCompare(b));
  assert.deepEqual(sorted.map(dayLabeler(days)), ["25 Dec 2026", "31 Dec 2026", "1 Jan 2027", "2 Jan 2027"]);
});

test("within one year the label has no year", () => {
  const label = dayLabeler(["2026-12-01", "2026-12-25"]);
  assert.equal(label("2026-12-25"), "25 Dec");
  assert.equal(label("someday"), "someday");
});

test("the same day of two years stays apart", () => {
  const days = ["2025-12-25", "2026-12-25"];
  assert.equal(new Set(days.map(dayLabeler(days))).size, 2);
});

test("ids read as words", () => {
  assert.equal(readableName("humidity"), "Humidity");
  assert.equal(readableName("total_down"), "Total down");
  assert.equal(readableName("switch.plug_on"), "Plug on");
  assert.equal(readableName("Mesh 2.4 GHz"), "Mesh 2.4 GHz"); // a dot in a name is not a domain
});

test("timestamps are readable, other text is kept", () => {
  assert.match(readableWhen("2026-12-25T04:30:18", "en-GB"), /^25 Dec 2026.*0?4:30$/);
  assert.match(readableWhen("2026-12-25 04:30", "en-GB"), /0?4:30$/);
  assert.equal(readableWhen("2026-12-24", "en-GB"), "24 Dec 2026");
  assert.equal(readableWhen("yesterday evening"), "yesterday evening");
  assert.equal(readableWhen("2026-99-99"), "2026-99-99");
});

test("a hardware address in a name is shortened, and big chart numbers too", () => {
  const address = ["02", "00", "00", "00", "01", "e4"].join("_");
  assert.equal(readableName(`device_tracker.router_${address}`), "Router e4");
  assert.equal(readableName(`router_${address}_home`), "Router e4 home");
  assert.equal(readableName("sensor.desk_power"), "Desk power");
  assert.deepEqual([24000, 90, 1.5, 162858].map(shortNumber), ["24k", "90", "1.5", "162.9k"]);
});
