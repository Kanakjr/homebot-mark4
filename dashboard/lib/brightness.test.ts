import { test } from "node:test";
import assert from "node:assert/strict";
import { brightnessValue, percentOf } from "./brightness.ts";

const lamp = (brightness: unknown, model?: string) => ({
  entity_id: "light.a",
  friendly_name: "A",
  state: "on",
  attributes: model ? { brightness, model } : { brightness },
});
const wiz = (brightness: unknown) => lamp(brightness, "WiZ ESP01");

test("a WiZ lamp counts 0-255", () => {
  assert.equal(percentOf(wiz(128)), 50);
  assert.equal(percentOf(wiz(255)), 100);
  assert.equal(brightnessValue(wiz(0), 50), 128);
  assert.equal(brightnessValue(wiz(0), 100), 255);
});

test("any other lamp counts 1-100", () => {
  assert.equal(percentOf(lamp(87)), 87);
  assert.equal(percentOf(lamp(50, "L530")), 50);
  assert.equal(brightnessValue(lamp(87, "L530"), 50), 50);
});

test("an unknown lamp counts 1-100", () => {
  assert.equal(brightnessValue(undefined, 80), 80);
});

test("percent stays within 1 and 100", () => {
  assert.equal(percentOf(wiz(0)), 1);
  assert.equal(percentOf(lamp(200)), 100);
  assert.equal(brightnessValue(lamp(5), 0), 1);
  assert.equal(brightnessValue(wiz(5), 0), 3);
  assert.equal(brightnessValue(wiz(5), 140), 255);
});

test("a lamp that says nothing counts as full", () => {
  assert.equal(percentOf(lamp(null)), 100);
  assert.equal(percentOf(undefined), 100);
});

test("reads brightness from the entity itself first", () => {
  assert.equal(percentOf({ ...lamp(10), brightness: 70 }), 70);
});
