import assert from "node:assert/strict";
import { test } from "node:test";
import { coverColours, whiteContrast } from "./cover-colours.ts";

const cover = (r: number, g: number, b: number) => Array.from({ length: 576 }, () => [r, g, b, 255]).flat();
const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

test("white words stay readable on any cover", () => {
  for (const c of [cover(255, 240, 0), cover(0, 255, 255), cover(255, 0, 0), cover(250, 250, 250), cover(20, 40, 200)])
    for (const dark of [true, false]) for (const stop of coverColours(c, dark)) assert.ok(whiteContrast(parse(stop)) >= 3.5, `${stop}`);
});

test("a black and white cover gives greys, a red one gives red", () => {
  assert.equal(coverColours(cover(128, 128, 128), false)[0], "#6c7a96");
  const [r, g, b] = parse(coverColours(cover(220, 20, 20), false)[0]);
  assert.ok(r > g * 1.5 && r > b * 1.5);
});
