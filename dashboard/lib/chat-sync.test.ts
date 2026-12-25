import test from "node:test";
import assert from "node:assert/strict";
import {
  buildImportPayload,
  importCompleted,
  unreadableSessions,
  mergeHistory,
  messagesFromServer,
  reconcileSessions,
  sameConversation,
  sessionFromThread,
  type ChatSession,
} from "./chat-sync.ts";
import type { ChatMessage, ServerThread } from "./types.ts";

const m = (role: "user" | "assistant", content: string, timestamp: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, timestamp, ...extra });
const sess = (id: number, updatedAt: number, messageCount = 1): ChatSession => ({ id, title: `t${id}`, createdAt: updatedAt, updatedAt, messageCount, preview: "" });

test("server messages are mapped with their timestamps", () => {
  const out = messagesFromServer([{ id: 1, role: "user", content: "hi", created_at: "2026-11-13T10:00:00+00:00" }]);
  assert.deepEqual(out, [{ role: "user", content: "hi", timestamp: Date.parse("2026-11-13T10:00:00+00:00") }]);
  assert.equal(messagesFromServer([{ id: 2, role: "assistant", content: "x", created_at: null }], 42)[0].timestamp, 42);
});

test("thread -> session mapping", () => {
  const t: ServerThread = { id: "1794569000000", kind: "dashboard", title: "", message_count: 3, last_message: "bye", created_at: "2026-11-13T10:00:00Z", updated_at: "2026-11-13T11:00:00Z" };
  const s = sessionFromThread(t);
  assert.equal(s.id, 1794569000000);
  assert.equal(s.title, "New Chat");
  assert.equal(s.messageCount, 3);
  assert.equal(s.updatedAt, Date.parse("2026-11-13T11:00:00Z"));
  assert.equal(s.preview, "bye");
});

test("merge: server only", () => {
  const server = [m("user", "a", 1), m("assistant", "b", 2)];
  assert.deepEqual(mergeHistory([], server), server);
});

test("merge: rich extras the browser holds are kept on the matching server message", () => {
  const local = [m("user", "show cam", 1), m("assistant", "here", 2, { images: ["/snap.jpg"], uiSpec: { root: "r", elements: {} } })];
  const server = [m("user", "show cam", 100), m("assistant", "here", 200)];
  const out = mergeHistory(local, server);
  assert.deepEqual(out[1].images, ["/snap.jpg"]);
  assert.equal(out[1].timestamp, 200, "the server's timestamp wins");
});

test("merge: messages sent from another device (or Telegram) are appended", () => {
  const local = [m("user", "a", 1), m("assistant", "b", 2)];
  const server = [m("user", "a", 1), m("assistant", "b", 2), m("user", "from my phone", 3), m("assistant", "ok", 4)];
  const out = mergeHistory(local, server);
  assert.deepEqual(out.map((x) => x.content), ["a", "b", "from my phone", "ok"]);
});

test("merge: an unsynced local tail newer than the server's last message is kept", () => {
  const local = [m("user", "a", 1), m("assistant", "b", 2), m("user", "sent offline", 50)];
  const server = [m("user", "a", 1), m("assistant", "b", 2)];
  assert.deepEqual(mergeHistory(local, server).map((x) => x.content), ["a", "b", "sent offline"]);
});

test("merge: an old local message the server lacks was removed elsewhere and is dropped", () => {
  const local = [m("user", "deleted on my laptop", 1), m("user", "kept", 5)];
  const server = [m("user", "kept", 5), m("assistant", "reply", 6)];
  assert.deepEqual(mergeHistory(local, server).map((x) => x.content), ["kept", "reply"]);
});

test("merge: repeated identical messages pair up one-to-one, in order", () => {
  const local = [m("user", "ok", 1, { images: ["first"] }), m("assistant", "ok", 2), m("user", "ok", 3, { images: ["third"] })];
  const server = [m("user", "ok", 10), m("assistant", "ok", 20), m("user", "ok", 30)];
  const out = mergeHistory(local, server);
  assert.equal(out.length, 3, "no duplicates created");
  assert.deepEqual(out[0].images, ["first"]);
  assert.deepEqual(out[2].images, ["third"]);
});

test("merge: nothing on the server yet keeps the local conversation", () => {
  const local = [m("user", "offline chat", 1)];
  assert.deepEqual(mergeHistory(local, []), local);
});

test("sameConversation ignores timestamps and extras, notices content changes", () => {
  assert.ok(sameConversation([m("user", "a", 1)], [m("user", "a", 999, { images: ["x"] })]));
  assert.ok(!sameConversation([m("user", "a", 1)], [m("user", "b", 1)]));
  assert.ok(!sameConversation([m("user", "a", 1)], [m("user", "a", 1), m("assistant", "b", 2)]));
});

test("sessions: the server list is authoritative and sorted newest first", () => {
  const out = reconcileSessions([sess(1, 100)], [sess(2, 300), sess(1, 200)], true);
  assert.deepEqual(out.map((s) => s.id), [2, 1]);
  assert.equal(out.find((s) => s.id === 1)!.updatedAt, 200, "server's copy replaces the local one");
});

test("sessions: a brand-new empty local chat survives a sync", () => {
  const out = reconcileSessions([sess(9, 500, 0)], [sess(2, 300)], true);
  assert.deepEqual(out.map((s) => s.id), [9, 2]);
});

test("sessions: after migration, a local chat with messages that the server lacks was deleted elsewhere", () => {
  assert.deepEqual(reconcileSessions([sess(5, 100, 4)], [sess(2, 300)], true).map((s) => s.id), [2]);
});

test("sessions: before migration, local chats with messages are kept (they have not been uploaded yet)", () => {
  assert.deepEqual(reconcileSessions([sess(5, 100, 4)], [sess(2, 300)], false).map((s) => s.id), [2, 5]);
});

test("import payload: only conversations the server lacks, only real messages", () => {
  const store: Record<number, ChatMessage[]> = {
    1: [m("user", "already on server", 1)],
    2: [m("user", "local only", 10), m("assistant", "reply", 20), m("assistant", "  ", 30)],
    3: [],
    900001: [m("user", "assistant overlay chat", 5)],
  };
  const payload = buildImportPayload([sess(1, 1), sess(2, 2), sess(3, 3)], (id) => store[id] ?? [], new Set(["1"]), [900001]);
  assert.deepEqual(payload.map((p) => p.id), ["2", "900001"]);
  assert.deepEqual(payload[0].messages, [
    { role: "user", content: "local only", timestamp: 10 },
    { role: "assistant", content: "reply", timestamp: 20 },
  ]);
});

test("import payload: an id listed twice is only uploaded once", () => {
  const payload = buildImportPayload([sess(900001, 1)], () => [m("user", "x", 1)], new Set(), [900001]);
  assert.equal(payload.length, 1);
});

test("migration counts as complete only when the server accepted every session", () => {
  assert.ok(importCompleted(3, { imported: 2, skipped: 1, rejected: 0 }));
  assert.ok(importCompleted(0, { imported: 0, skipped: 0, rejected: 0 }));
  assert.ok(!importCompleted(3, { imported: 2, skipped: 0, rejected: 1 }), "a rejected session means not done");
  assert.ok(!importCompleted(3, { imported: 1, skipped: 1, rejected: 0 }), "fewer accepted than sent means not done");
});

test("sessions that claim messages but produced nothing to upload are flagged as unreadable", () => {
  const sessions = [sess(1, 1, 3), sess(2, 2, 2), sess(3, 3, 0), sess(4, 4, 5)];
  const payload = [{ id: "2" }]; // only session 2 had readable messages
  const unreadable = unreadableSessions(sessions, payload, new Set(["4"]));
  assert.deepEqual(unreadable.map((s) => s.id), [1], "1 claims 3 messages but sent nothing; 2 was sent; 3 is empty; 4 is already on the server");
});
