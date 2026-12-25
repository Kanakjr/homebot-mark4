import test from "node:test";
import assert from "node:assert/strict";
import { classifyMicError, pickRecorderMime, stripForSpeech } from "./voice.ts";

test("prefers webm/opus, falls back to mp4 for Safari, undefined when nothing is supported", () => {
  assert.equal(pickRecorderMime(() => true), "audio/webm;codecs=opus");
  assert.equal(pickRecorderMime((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(pickRecorderMime(() => false), undefined);
  assert.equal(pickRecorderMime(() => { throw new Error("boom"); }), undefined);
});

test("microphone errors map to actionable messages", () => {
  const e = (name: string) => classifyMicError({ name });
  assert.equal(e("NotAllowedError").problem, "denied");
  assert.match(e("NotAllowedError").message, /blocked/i);
  assert.equal(e("NotFoundError").problem, "no-device");
  assert.equal(e("NotReadableError").problem, "busy");
  assert.equal(e("Weird").problem, "unknown");
  assert.equal(classifyMicError(null).problem, "unknown");
});

test("an insecure origin is reported as such regardless of the underlying error", () => {
  const r = classifyMicError({ name: "NotAllowedError" }, false);
  assert.equal(r.problem, "insecure");
  assert.match(r.message, /https/);
});

test("stripForSpeech removes markdown, code, links, urls and emoji", () => {
  const md = "## Status\n\nHere's **the plan** 🎉:\n\n- turn on the [lamp](https://x.example/a)\n- see https://foo.example/bar\n\n```js\nconsole.log(1)\n```\n\nUse `get_time` now.";
  const out = stripForSpeech(md);
  assert.equal(out, "Status Here's the plan : turn on the lamp see Use get time now.");
  assert.ok(!/[*#`\[\]]|https?:/.test(out));
});

test("long replies are cut at a sentence boundary", () => {
  const sentence = "This is a fairly ordinary sentence about the weather. ";
  const out = stripForSpeech(sentence.repeat(30), 200);
  assert.ok(out.length <= 200);
  assert.ok(out.endsWith("."), `ended with ${JSON.stringify(out.slice(-10))}`);
});

test("a long reply with no sentence ends is cut at a word with an ellipsis", () => {
  const out = stripForSpeech("word ".repeat(300), 100);
  assert.ok(out.length <= 101 && out.endsWith("…"));
});

test("empty and whitespace input", () => {
  assert.equal(stripForSpeech(""), "");
  assert.equal(stripForSpeech("   \n  "), "");
});
