import { test } from "node:test";
import assert from "node:assert/strict";
import { homeCheckView, type HomeCheckReport } from "./home-check.ts";

const finding = (id: string, level: number) => ({ id, level, title: id, meaning: "", step: "" });
const ok = (findings: ReturnType<typeof finding>[]): HomeCheckReport => ({ state: "ok", checked: "now", findings });

test("problems come first and only four show until expanded", () => {
  const report = ok([finding("a", 1), finding("b", 2), finding("c", 1), finding("d", 1), finding("e", 2)]);
  const short = homeCheckView(report, false);
  assert.ok(short.kind === "list");
  assert.deepEqual(short.findings.map((f) => f.id), ["b", "e", "a", "c"]);
  assert.equal(short.hidden, 1);
  const long = homeCheckView(report, true);
  assert.ok(long.kind === "list" && long.findings.length === 5 && long.hidden === 0);
});

test("one calm line when all is well", () => {
  assert.deepEqual(homeCheckView(ok([]), false), {
    kind: "calm",
    text: "All good: nothing needs attention (checked now).",
  });
});

test("a failed request or check never reads as all well", () => {
  for (const report of [null, { state: "failed", message: "Could not check.", findings: [] } as HomeCheckReport]) {
    const view = homeCheckView(report, false);
    assert.ok(view.kind === "calm" && view.text.startsWith("Could not check"));
  }
});
