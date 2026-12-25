import assert from "node:assert/strict";
import { test } from "node:test";

import { money } from "./money.ts";

test("shows the currency of the home", () => {
  assert.equal(money(11.25, "INR"), "₹11.25");
  assert.equal(money(3.6, "EUR"), "€3.60");
  assert.equal(money(1234.5, "USD", 0), "$1,235");
  assert.equal(money(0, "GBP"), "£0.00");
});

test("no price, no amount", () => {
  assert.equal(money(null, null), null);
  assert.equal(money(5, null), null);
  assert.equal(money(undefined, "EUR"), null);
});
