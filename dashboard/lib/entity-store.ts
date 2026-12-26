/**
 * Shared real-time entity store.
 *
 * One WebSocket for the whole app, however many components read entity state.
 * Replaces per-component `useStateBus` sockets and per-page REST polling:
 *
 *  - The connection is reference-counted: it opens when the first component
 *    subscribes and closes shortly after the last one leaves (a short grace
 *    period survives route changes, where one page unmounts as the next mounts).
 *  - A dropped connection reconnects with exponential backoff + jitter, and
 *    while it is down the store polls REST so the UI never goes stale.
 *  - A watchdog drops connections that stop delivering messages (silent
 *    network loss never fires `onclose`), which then triggers reconnect. A
 *    handshake that hangs is dropped too, and after sleep the socket is asked
 *    to answer at once.
 *  - Bursts of `state_changed` events are batched into one update.
 *  - Most events repeat what is already known; those change nothing and tell
 *    nobody.
 *
 * Everything environment-specific (fetching, sockets, timers, clock) is
 * injected, so this module is pure and unit-testable without a browser.
 */

import type { EntitiesResponse, EntityInfo } from "./types";

export interface SocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface EntityStoreDeps {
  fetchEntities: () => Promise<EntitiesResponse>;
  /** Short-lived WebSocket credential from the dashboard server. */
  fetchTicket: () => Promise<string>;
  createSocket: (ticket: string) => SocketLike;
  callServiceRest: (entityId: string, service: string) => Promise<void>;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  random?: () => number;
  /** Subscribe to tab-visible / network-online events; returns an unsubscribe. */
  onWake?: (cb: () => void) => () => void;
  /** Whether nobody can see the page: the REST poll rests then. */
  isHidden?: () => boolean;
  log?: (msg: string, err?: unknown) => void;
}

export interface EntityStoreOptions {
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  restPollWhileDownMs?: number;
  pingEveryMs?: number;
  staleAfterMs?: number;
  batchMs?: number;
  releaseGraceMs?: number;
  openTimeoutMs?: number;
  probeMs?: number;
  quietAfterSleepMs?: number;
}

export interface EntityStoreSnapshot {
  entities: EntityInfo[];
  entitiesMap: Record<string, EntityInfo>;
  /** The same entities grouped by domain (the shape the REST API returns). */
  data: EntitiesResponse | null;
  isConnected: boolean;
  isConnecting: boolean;
  /** True until the first data (WebSocket snapshot or REST) arrives. */
  loading: boolean;
  /** Latest REST error; cleared whenever data arrives. */
  error: string | null;
  lastEvent: unknown | null;
}

export const SOCKET_OPEN = 1;

export const EMPTY_SNAPSHOT: EntityStoreSnapshot = {
  entities: [],
  entitiesMap: {},
  data: null,
  isConnected: false,
  isConnecting: false,
  loading: true,
  error: null,
  lastEvent: null,
};

export function groupByDomain(entities: EntityInfo[]): EntitiesResponse {
  const domains: EntitiesResponse["domains"] = {};
  for (const e of entities) {
    const domain = e.entity_id.includes(".") ? e.entity_id.split(".")[0] : "sensor";
    (domains[domain] ??= { count: 0, entities: [] }).entities.push(e);
    domains[domain].count += 1;
  }
  return { total: entities.length, domains };
}

/** Whether two readings say the same. When it was read does not count: that changes with every event. */
export function sameEntity(a: EntityInfo, b: EntityInfo): boolean {
  return a === b || same(a, b, "last_updated");
}

function same(a: unknown, b: unknown, skip?: string): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  return keys.every((k) => k === skip || (k in y && same(x[k], y[k])));
}

export function backoffDelay(attempt: number, base: number, max: number, random: () => number): number {
  const exp = Math.min(max, base * 2 ** attempt);
  return Math.round(exp * (0.75 + random() * 0.5)); // +/-25% jitter so tabs don't reconnect in lockstep
}

export function createEntityStore(deps: EntityStoreDeps, opts: EntityStoreOptions = {}) {
  const o = {
    baseBackoffMs: 1000,
    maxBackoffMs: 10_000, // LAN backend: be quick to notice it is back
    restPollWhileDownMs: 15_000,
    pingEveryMs: 15_000,
    staleAfterMs: 45_000,
    batchMs: 100,
    releaseGraceMs: 5_000,
    openTimeoutMs: 10_000,
    probeMs: 4_000,
    quietAfterSleepMs: 30_000,
    ...opts,
  };
  const now = deps.now ?? Date.now;
  const setT = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const setI = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearI = deps.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  const random = deps.random ?? Math.random;
  const log = deps.log ?? (() => {});

  let snap: EntityStoreSnapshot = EMPTY_SNAPSHOT;
  const listeners = new Set<() => void>();

  let consumers = 0;
  let ws: SocketLike | null = null;
  let connecting = false;
  let attempt = 0;
  let lastMessageAt = 0;
  let reconnectTimer: unknown = null;
  let restPoll: unknown = null;
  let watchdog: unknown = null;
  let releaseTimer: unknown = null;
  let batchTimer: unknown = null;
  let unwake: (() => void) | null = null;
  let generation = 0; // bumps on disconnect so stale async work is ignored
  const buffered = new Map<string, EntityInfo>();
  let bufferedEvent: unknown | null = null;
  let lastPingAt = 0;
  let heardAt: number | null = null; // the last time HomeBot was heard from, changed or not
  let newsAt = 0; // the last snapshot or event; a pong is not news
  let opening: unknown = null;
  let probe: unknown = null;

  function emit(next: Partial<EntityStoreSnapshot>) {
    snap = { ...snap, ...next };
    for (const l of [...listeners]) l();
  }

  function setEntities(incoming: EntityInfo[]) {
    heardAt = now();
    // An unchanged reading stays the same object, so nothing downstream takes it for news.
    const list = incoming.map((e) => {
      const old = snap.entitiesMap[e.entity_id];
      return old && sameEntity(old, e) ? old : e;
    });
    const nothingNew = !snap.loading && snap.error === null && list.length === snap.entities.length && list.every((e, i) => e === snap.entities[i]);
    if (nothingNew) return;
    const map: Record<string, EntityInfo> = {};
    for (const e of list) map[e.entity_id] = e;
    emit({ entities: list, entitiesMap: map, data: groupByDomain(list), loading: false, error: null });
  }

  function applyBuffered() {
    batchTimer = null;
    if (buffered.size === 0) return;
    const map = { ...snap.entitiesMap };
    const order = snap.entities.map((e) => e.entity_id);
    let changed = false;
    for (const [id, ent] of buffered) {
      if (!(id in map)) order.push(id);
      else if (sameEntity(map[id], ent)) continue;
      map[id] = ent;
      changed = true;
    }
    buffered.clear();
    const event = bufferedEvent;
    bufferedEvent = null;
    if (!changed && !snap.loading && snap.error === null) return;
    const list = order.map((id) => map[id]);
    emit({
      entities: list,
      entitiesMap: map,
      data: groupByDomain(list),
      loading: false,
      error: null,
      lastEvent: event ?? snap.lastEvent,
    });
  }

  function queueUpdate(ent: EntityInfo, event: unknown) {
    buffered.set(ent.entity_id, ent);
    bufferedEvent = event ?? bufferedEvent;
    if (batchTimer === null) batchTimer = setT(applyBuffered, o.batchMs);
  }

  async function refresh(): Promise<void> {
    const gen = generation;
    try {
      const res = await deps.fetchEntities();
      if (gen !== generation && consumers === 0) return;
      const flat: EntityInfo[] = [];
      for (const group of Object.values(res.domains)) flat.push(...(group?.entities ?? []));
      setEntities(flat);
    } catch (err) {
      log("[entity-store] REST refresh failed", err);
      emit({ error: (err as Error).message, loading: snap.entities.length === 0 ? snap.loading : false });
    }
  }

  function startRestPollWhileDown() {
    if (restPoll !== null) return;
    restPoll = setI(() => {
      if (!deps.isHidden?.()) void refresh();
    }, o.restPollWhileDownMs);
  }
  function stopRestPoll() {
    if (restPoll !== null) clearI(restPoll);
    restPoll = null;
  }

  function stopWatchdog() {
    if (watchdog !== null) clearI(watchdog);
    watchdog = null;
  }

  function startWatchdog() {
    stopWatchdog();
    watchdog = setI(() => {
      if (!ws || ws.readyState !== SOCKET_OPEN) return;
      const t = now();
      // Only a ping that went unanswered counts: a hidden page's timers can be a minute late.
      if (t - lastMessageAt > o.staleAfterMs && lastPingAt > lastMessageAt) {
        log("[entity-store] no messages for a while; dropping connection");
        drop();
        return;
      }
      if (t - lastPingAt >= o.pingEveryMs) {
        lastPingAt = t;
        try {
          ws.send(JSON.stringify({ type: "ping" }));
        } catch {
          /* closed under us; onclose will follow */
        }
      }
    }, Math.min(o.pingEveryMs, 5000));
  }

  function scheduleReconnect() {
    if (reconnectTimer !== null || consumers === 0) return;
    const delay = backoffDelay(attempt, o.baseBackoffMs, o.maxBackoffMs, random);
    attempt += 1;
    reconnectTimer = setT(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  }

  function stopOpening() {
    if (opening !== null) clearT(opening);
    opening = null;
  }
  function stopProbe() {
    if (probe !== null) clearT(probe);
    probe = null;
  }

  /** Lets go of a socket without waiting for it to agree: a dead one can take minutes to say it closed. */
  function detach() {
    const sock = ws;
    ws = null;
    if (!sock) return;
    sock.onclose = null;
    sock.onmessage = null;
    sock.onopen = null;
    sock.onerror = null;
    try {
      sock.close();
    } catch {
      /* already closed */
    }
  }
  function drop() {
    detach();
    handleDown();
  }

  function handleDown() {
    ws = null;
    stopOpening();
    stopProbe();
    stopWatchdog();
    emit({ isConnected: false, isConnecting: false });
    if (consumers > 0) {
      startRestPollWhileDown();
      scheduleReconnect();
    }
  }

  async function connect(): Promise<void> {
    if (consumers === 0 || connecting) return;
    if (ws && ws.readyState <= SOCKET_OPEN) return;
    const gen = generation;
    connecting = true;
    emit({ isConnecting: true });

    let ticket: string;
    try {
      ticket = await deps.fetchTicket();
      if (!ticket) throw new Error("empty ticket");
    } catch (err) {
      connecting = false;
      log("[entity-store] could not get a WebSocket ticket", err);
      if (gen !== generation) return;
      emit({ isConnected: false, isConnecting: false });
      startRestPollWhileDown();
      void refresh();
      scheduleReconnect();
      return;
    }
    connecting = false;
    if (gen !== generation || consumers === 0) return;

    let sock: SocketLike;
    try {
      sock = deps.createSocket(ticket);
    } catch (err) {
      log("[entity-store] could not open WebSocket", err);
      emit({ isConnecting: false });
      startRestPollWhileDown();
      scheduleReconnect();
      return;
    }
    ws = sock;
    newsAt = now();
    lastMessageAt = now();
    lastPingAt = now();

    opening = setT(() => {
      opening = null;
      if (ws === sock && sock.readyState !== SOCKET_OPEN) drop();
    }, o.openTimeoutMs);

    sock.onopen = () => {
      if (ws !== sock) return;
      stopOpening();
      lastMessageAt = now();
      stopRestPoll();
      emit({ isConnected: true, isConnecting: false });
      startWatchdog();
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      lastMessageAt = now();
      heardAt = lastMessageAt;
      attempt = 0; // the backoff starts over once something arrives, not merely on connecting
      stopProbe();
      let msg: { type?: string; entities?: EntityInfo[]; entity?: EntityInfo; event?: unknown };
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === "init" || msg.type === "state_changed") newsAt = lastMessageAt;
      if (msg.type === "init" && Array.isArray(msg.entities)) {
        buffered.clear();
        bufferedEvent = null;
        setEntities(msg.entities);
      } else if (msg.type === "state_changed" && msg.entity) {
        queueUpdate(msg.entity, msg.event ?? null);
      }
    };
    sock.onerror = () => {
      /* onclose always follows; reconnect is handled there */
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      handleDown();
    };
  }

  function wake() {
    // Tab became visible or the network came back: don't wait out a long backoff.
    if (consumers === 0) return;
    if (ws && ws.readyState === SOCKET_OPEN) {
      // HomeBot stops sending events to a page that fell too far behind, yet still answers its pings.
      // After a quiet spell only a new connection, with its snapshot, is sure to be current.
      if (now() - newsAt > o.quietAfterSleepMs) {
        drop();
        wake();
        return;
      }
      // It may have died while the machine slept: it has a few seconds to answer.
      if (probe !== null) return;
      lastPingAt = now();
      try {
        ws.send(JSON.stringify({ type: "ping" }));
      } catch {
        /* closed under us; the probe below drops it */
      }
      probe = setT(() => {
        probe = null;
        drop();
        wake();
      }, o.probeMs);
      return;
    }
    attempt = 0;
    if (reconnectTimer !== null) {
      clearT(reconnectTimer);
      reconnectTimer = null;
    }
    void refresh();
    void connect();
  }

  function acquire() {
    consumers += 1;
    if (releaseTimer !== null) {
      clearT(releaseTimer);
      releaseTimer = null;
    }
    if (consumers === 1) {
      if (deps.onWake && !unwake) unwake = deps.onWake(wake);
      if (snap.entities.length === 0) void refresh(); // paint quickly while the socket connects
      void connect();
    }
  }

  function teardown() {
    generation += 1;
    if (reconnectTimer !== null) clearT(reconnectTimer);
    reconnectTimer = null;
    if (batchTimer !== null) clearT(batchTimer);
    batchTimer = null;
    buffered.clear();
    stopRestPoll();
    stopWatchdog();
    stopOpening();
    stopProbe();
    if (unwake) unwake();
    unwake = null;
    connecting = false;
    attempt = 0;
    detach();
    emit({ isConnected: false, isConnecting: false });
  }

  function release() {
    consumers = Math.max(0, consumers - 1);
    if (consumers === 0 && releaseTimer === null) {
      releaseTimer = setT(() => {
        releaseTimer = null;
        if (consumers === 0) teardown();
      }, o.releaseGraceMs);
    }
  }

  return {
    /** useSyncExternalStore-compatible: registers a listener and holds the connection open. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      acquire();
      return () => {
        listeners.delete(listener);
        release();
      };
    },
    getSnapshot: (): EntityStoreSnapshot => snap,
    heardAt: (): Date | null => (heardAt === null ? null : new Date(heardAt)),
    refresh,
    async callService(entityId: string, service = "toggle", data: Record<string, unknown> = {}): Promise<boolean> {
      if (ws && ws.readyState === SOCKET_OPEN) {
        try {
          ws.send(JSON.stringify({ type: "call_service", entity_id: entityId, service, data }));
          return true;
        } catch {
          /* fall through to REST */
        }
      }
      try {
        await deps.callServiceRest(entityId, service);
        return true;
      } catch {
        return false;
      }
    },
    /** Test/inspection helpers. */
    _debug: () => ({ consumers, hasSocket: ws !== null, attempt, restPolling: restPoll !== null }),
  };
}

export type EntityStore = ReturnType<typeof createEntityStore>;
