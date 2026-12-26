// Run with: npm test   (node's built-in test runner; no extra dependencies)
import test from "node:test";
import assert from "node:assert/strict";
import {
  backoffDelay,
  createEntityStore,
  groupByDomain,
  SOCKET_OPEN,
  sameEntity,
  type EntityStoreDeps,
  type SocketLike,
} from "./entity-store.ts";
import type { EntitiesResponse, EntityInfo } from "./types.ts";

// ---- test doubles ---------------------------------------------------------

class FakeClock {
  t = 0;
  private id = 0;
  private timers = new Map<number, { at: number; fn: () => void; every?: number }>();
  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.id;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimeout = (h: unknown) => void this.timers.delete(h as number);
  setInterval = (fn: () => void, ms: number) => {
    const id = ++this.id;
    this.timers.set(id, { at: this.t + ms, fn, every: ms });
    return id;
  };
  clearInterval = (h: unknown) => void this.timers.delete(h as number);
  /** Advance time, firing due timers in order. */
  async advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void; every?: number }] | null = null;
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      const [id, tm] = next;
      this.t = tm.at;
      if (tm.every) tm.at += tm.every;
      else this.timers.delete(id);
      tm.fn();
      await flush();
    }
    this.t = end;
    await flush();
  }
  pending() {
    return this.timers.size;
  }
}

const flush = () => new Promise<void>((r) => setImmediate(r));

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  sent: string[] = [];
  closed = false;
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({});
  }
  // helpers
  open() {
    this.readyState = SOCKET_OPEN;
    this.onopen?.({});
  }
  push(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

const ent = (id: string, state = "on"): EntityInfo => ({ entity_id: id, state, friendly_name: id });

function rig(overrides: Partial<EntityStoreDeps> = {}, entities: EntityInfo[] = [ent("light.a")]) {
  const clock = new FakeClock();
  const sockets: FakeSocket[] = [];
  const calls = { fetchEntities: 0, fetchTicket: 0, rest: [] as string[] };
  let wake: (() => void) | null = null;
  const deps: EntityStoreDeps = {
    fetchEntities: async () => {
      calls.fetchEntities += 1;
      return groupByDomain(entities) as EntitiesResponse;
    },
    fetchTicket: async () => {
      calls.fetchTicket += 1;
      return "ticket";
    },
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    callServiceRest: async (id, svc) => void calls.rest.push(`${id}:${svc}`),
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    random: () => 0.5, // jitter factor exactly 1.0
    onWake: (cb) => {
      wake = cb;
      return () => {
        wake = null;
      };
    },
    ...overrides,
  };
  const store = createEntityStore(deps);
  return { store, clock, sockets, calls, fireWake: () => wake?.() };
}

// ---- tests ----------------------------------------------------------------

test("backoff doubles, caps, and jitters within +/-25%", () => {
  const mid = () => 0.5;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((a) => backoffDelay(a, 1000, 30000, mid)), [
    1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
  ]);
  assert.equal(backoffDelay(0, 1000, 30000, () => 0), 750);
  assert.equal(backoffDelay(0, 1000, 30000, () => 1), 1250);
});

test("many subscribers share exactly one connection", async () => {
  const { store, sockets, calls } = rig();
  const unsubs = [store.subscribe(() => {}), store.subscribe(() => {}), store.subscribe(() => {})];
  await flush();
  assert.equal(sockets.length, 1);
  assert.equal(calls.fetchTicket, 1);
  assert.equal(store._debug().consumers, 3);
  unsubs.forEach((u) => u());
});

test("init snapshot hydrates entities, grouped data and clears loading", async () => {
  // REST never answers here, so only the WebSocket snapshot can clear `loading`.
  const { store, sockets } = rig({ fetchEntities: () => new Promise<EntitiesResponse>(() => {}) });
  store.subscribe(() => {});
  await flush();
  assert.equal(store.getSnapshot().loading, true);
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [ent("light.a"), ent("sensor.t", "21"), ent("light.b")] });
  const s = store.getSnapshot();
  assert.equal(s.loading, false);
  assert.equal(s.isConnected, true);
  assert.equal(s.entities.length, 3);
  assert.equal(s.entitiesMap["sensor.t"].state, "21");
  assert.equal(s.data?.total, 3);
  assert.equal(s.data?.domains["light"].count, 2);
});

test("a burst of state_changed events becomes a single update", async () => {
  const { store, sockets, clock } = rig();
  let notifications = 0;
  store.subscribe(() => void notifications++);
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [ent("light.a", "off")] });
  const before = notifications;
  for (let i = 0; i < 20; i++) sockets[0].push({ type: "state_changed", entity: ent("light.a", String(i)), event: { n: i } });
  sockets[0].push({ type: "state_changed", entity: ent("sensor.new", "1"), event: { n: 99 } });
  assert.equal(notifications, before, "nothing notified until the batch window ends");
  await clock.advance(100);
  assert.equal(notifications, before + 1, "exactly one notification for 21 events");
  const s = store.getSnapshot();
  assert.equal(s.entitiesMap["light.a"].state, "19", "last write wins");
  assert.equal(s.entities.length, 2, "new entity appended");
  assert.deepEqual(s.lastEvent, { n: 99 });
});

test("reconnects with growing backoff and resets after a successful open", async () => {
  const { store, sockets, clock } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].drop();
  assert.equal(store.getSnapshot().isConnected, false);
  assert.equal(sockets.length, 1);
  await clock.advance(999);
  assert.equal(sockets.length, 1, "first retry waits 1s");
  await clock.advance(1);
  assert.equal(sockets.length, 2);
  sockets[1].drop(); // fails again before opening
  await clock.advance(1999);
  assert.equal(sockets.length, 2, "second retry waits 2s");
  await clock.advance(1);
  assert.equal(sockets.length, 3);
  sockets[2].open();
  sockets[2].push({ type: "init", entities: [] });
  assert.equal(store._debug().attempt, 0, "the first word after connecting resets the backoff");
  sockets[2].drop();
  await clock.advance(1000);
  assert.equal(sockets.length, 4, "back to a 1s first retry");
});

test("polls REST while disconnected and stops once reconnected", async () => {
  const { store, sockets, clock, calls } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  const afterInitial = calls.fetchEntities;
  assert.equal(store._debug().restPolling, false);
  sockets[0].drop();
  assert.equal(store._debug().restPolling, true);
  await clock.advance(15_000);
  assert.ok(calls.fetchEntities > afterInitial, "REST fallback ran while down");
  await clock.advance(1000);
  const s2 = sockets[sockets.length - 1];
  s2.open();
  assert.equal(store._debug().restPolling, false, "push resumes, polling stops");
});

test("watchdog drops a silent connection and reconnects", async () => {
  const { store, sockets, clock } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [ent("light.a")] });
  await clock.advance(30_000);
  assert.ok(sockets[0].sent.some((m) => m.includes('"ping"')), "pings while healthy");
  assert.equal(sockets[0].closed, false);
  await clock.advance(20_000); // > 45s of silence
  assert.equal(sockets[0].closed, true, "stale connection dropped");
  await clock.advance(1000);
  assert.equal(sockets.length, 2, "and reconnected");
});

test("messages keep the watchdog satisfied", async () => {
  const { store, sockets, clock } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  for (let i = 0; i < 10; i++) {
    await clock.advance(20_000);
    sockets[0].push({ type: "pong" });
  }
  assert.equal(sockets[0].closed, false);
});

test("closes after the last subscriber leaves (with grace), keeps the socket across a quick re-subscribe", async () => {
  const { store, sockets, clock } = rig();
  const u1 = store.subscribe(() => {});
  await flush();
  sockets[0].open();
  u1();
  await clock.advance(2000);
  assert.equal(sockets[0].closed, false, "still open during the grace period");
  const u2 = store.subscribe(() => {}); // route change: new page mounts
  await clock.advance(10_000);
  assert.equal(sockets[0].closed, false, "re-subscribing cancelled the teardown");
  assert.equal(sockets.length, 1, "and did not open a second socket");
  u2();
  await clock.advance(5000);
  assert.equal(sockets[0].closed, true, "closed once nobody is listening");
  assert.equal(store._debug().hasSocket, false);
  assert.equal(clock.pending(), 0, "no timers leak after teardown");
});

test("ticket failure falls back to REST and keeps retrying", async () => {
  let fail = true;
  const { store, sockets, clock, calls } = rig({
    fetchTicket: async () => {
      if (fail) throw new Error("401");
      return "ticket";
    },
  });
  store.subscribe(() => {});
  await flush();
  assert.equal(sockets.length, 0);
  assert.ok(calls.fetchEntities >= 1, "REST used so the UI is not empty");
  assert.equal(store.getSnapshot().entities.length, 1);
  fail = false;
  await clock.advance(1000);
  assert.equal(sockets.length, 1, "retried and connected once tickets work");
});

test("callService uses the socket when open, REST otherwise", async () => {
  const { store, sockets, calls } = rig();
  store.subscribe(() => {});
  await flush();
  assert.equal(await store.callService("light.a", "toggle"), true);
  assert.deepEqual(calls.rest, ["light.a:toggle"], "no socket yet: REST");
  sockets[0].open();
  assert.equal(await store.callService("light.a", "turn_on", { brightness: 5 }), true);
  assert.equal(calls.rest.length, 1, "socket used, no extra REST call");
  assert.deepEqual(JSON.parse(sockets[0].sent[0]), {
    type: "call_service",
    entity_id: "light.a",
    service: "turn_on",
    data: { brightness: 5 },
  });
});

test("wake (tab visible / back online) reconnects immediately, skipping the backoff", async () => {
  const { store, sockets, clock, fireWake } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].drop();
  sockets[1] ?? (await clock.advance(1000));
  sockets[sockets.length - 1].drop();
  sockets[sockets.length - 1].drop();
  const n = sockets.length;
  fireWake();
  await flush();
  assert.equal(sockets.length, n + 1, "connected right away instead of waiting out the backoff");
  assert.equal(store._debug().attempt, 0);
});

test("events from a replaced socket are ignored", async () => {
  const { store, sockets, clock } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [ent("light.a", "on")] });
  sockets[0].drop();
  await clock.advance(1000);
  sockets[1].open();
  sockets[1].push({ type: "init", entities: [ent("light.a", "fresh")] });
  sockets[0].push({ type: "state_changed", entity: ent("light.a", "STALE") });
  await clock.advance(200);
  assert.equal(store.getSnapshot().entitiesMap["light.a"].state, "fresh");
});

test("malformed messages are ignored", async () => {
  const { store, sockets } = rig({}, []); // REST returns no entities
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].onmessage?.({ data: "not json {" });
  sockets[0].push({ type: "mystery" });
  sockets[0].push({ type: "init", entities: "nope" });
  assert.equal(store.getSnapshot().entities.length, 0);
  assert.equal(store.getSnapshot().isConnected, true);
});

const read = (id: string, state: string, at: string, attributes: Record<string, unknown> = {}): EntityInfo => ({ ...ent(id, state), attributes, last_updated: at });

test("a reading is the same when only the time it was read differs", () => {
  assert.equal(sameEntity(read("a.b", "1", "t1", { c: [1, { d: 2 }] }), read("a.b", "1", "t2", { c: [1, { d: 2 }] })), true);
  assert.equal(sameEntity(read("a.b", "1", "t1", { c: [1, { d: 2 }] }), read("a.b", "1", "t2", { c: [1, { d: 3 }] })), false);
  assert.equal(sameEntity(read("a.b", "1", "t1"), read("a.b", "0", "t1")), false);
  assert.equal(sameEntity(read("a.b", "1", "t1", { x: 1 }), read("a.b", "1", "t1")), false);
});

test("events and snapshots that change nothing tell nobody, but still count as heard", async () => {
  const { store, sockets, clock } = rig({ fetchEntities: () => new Promise<EntitiesResponse>(() => {}) });
  let told = 0;
  store.subscribe(() => void told++);
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [read("light.a", "on", "t0"), read("sensor.t", "21", "t0")] });
  const before = told, snap = store.getSnapshot();
  await clock.advance(5000);
  for (let i = 1; i <= 20; i++) sockets[0].push({ type: "state_changed", entity: read("light.a", "on", `t${i}`), event: {} });
  sockets[0].push({ type: "init", entities: [read("light.a", "on", "t9"), read("sensor.t", "21", "t9")] });
  await clock.advance(200);
  assert.equal(told, before);
  assert.equal(store.getSnapshot(), snap);
  assert.equal(store.heardAt()?.getTime(), 5000);
  sockets[0].push({ type: "state_changed", entity: read("sensor.t", "22", "t30"), event: {} });
  await clock.advance(100);
  assert.equal(told, before + 1);
  assert.equal(store.getSnapshot().entitiesMap["light.a"], snap.entitiesMap["light.a"], "the unchanged one is the same object");
});

test("there and back within one batch ends where it began", async () => {
  const { store, sockets, clock } = rig({ fetchEntities: () => new Promise<EntitiesResponse>(() => {}) });
  let told = 0;
  store.subscribe(() => void told++);
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [ent("light.a", "off")] });
  const before = told;
  sockets[0].push({ type: "state_changed", entity: ent("light.a", "on") });
  sockets[0].push({ type: "state_changed", entity: ent("light.a", "off") });
  await clock.advance(100);
  assert.equal(told, before);
  assert.equal(store.getSnapshot().entitiesMap["light.a"].state, "off");
});

test("a handshake that hangs is dropped and tried again", async () => {
  const { store, sockets, clock } = rig();
  store.subscribe(() => {});
  await flush();
  await clock.advance(10_000);
  assert.equal(sockets[0].closed, true);
  await clock.advance(1000);
  assert.equal(sockets.length, 2);
});

test("after sleep a socket that does not answer is replaced at once", async () => {
  const { store, sockets, clock, fireWake } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [] });
  fireWake();
  assert.match(sockets[0].sent.at(-1)!, /ping/);
  await clock.advance(4000);
  assert.equal(sockets[0].closed, true);
  assert.equal(sockets.length, 2);
});

test("after sleep a socket that answers is kept", async () => {
  const { store, sockets, clock, fireWake } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  fireWake();
  sockets[0].push({ type: "pong" });
  await clock.advance(5000);
  assert.equal(sockets[0].closed, false);
  assert.equal(sockets.length, 1);
});

test("a server that accepts and hangs up again is asked less and less often", async () => {
  const { store, sockets, clock } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].drop();
  await clock.advance(1000);
  sockets[1].open();
  sockets[1].drop();
  await clock.advance(1999);
  assert.equal(sockets.length, 2);
  await clock.advance(1);
  assert.equal(sockets.length, 3);
});

test("the REST poll rests while the page is hidden", async () => {
  let hidden = true;
  const { store, sockets, clock, calls } = rig({ isHidden: () => hidden });
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].drop();
  const before = calls.fetchEntities;
  for (let i = 1; i < 6; i++) { sockets[i]?.drop(); await clock.advance(15_000); }
  assert.equal(calls.fetchEntities, before);
  hidden = false;
  await clock.advance(15_000);
  assert.ok(calls.fetchEntities > before);
});

test("back after a spell of nothing but pongs, a new snapshot is fetched", async () => {
  const { store, sockets, clock, fireWake } = rig();
  store.subscribe(() => {});
  await flush();
  sockets[0].open();
  sockets[0].push({ type: "init", entities: [] });
  for (let i = 0; i < 4; i++) { await clock.advance(10_000); sockets[0].push({ type: "pong" }); }
  assert.equal(sockets.length, 1, "quiet alone drops nothing while the page is in use");
  fireWake();
  await flush();
  assert.equal(sockets[0].closed, true);
  assert.equal(sockets.length, 2);
});
