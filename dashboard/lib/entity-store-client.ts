"use client";

import { useCallback, useSyncExternalStore } from "react";
import { getEntities, toggleEntity } from "@/lib/api";
import {
  createEntityStore,
  EMPTY_SNAPSHOT,
  type EntityStore,
  type EntityStoreSnapshot,
  type SocketLike,
} from "./entity-store";

let store: EntityStore | null = null;

/** The app-wide store; created on first use in the browser. */
export function getEntityStore(): EntityStore {
  if (store) return store;
  store = createEntityStore({
    fetchEntities: getEntities,
    fetchTicket: async () => {
      const res = await fetch("/api/ws-ticket", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`ticket request failed: ${res.status}`);
      return ((await res.json()) as { ticket?: string }).ticket ?? "";
    },
    createSocket: (ticket) => {
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const url = `${proto}://${window.location.host}/api/ws/events?ticket=${encodeURIComponent(ticket)}`;
      return new WebSocket(url) as unknown as SocketLike;
    },
    callServiceRest: async (entityId, service) => {
      await toggleEntity(entityId, service as "toggle" | "turn_on" | "turn_off");
    },
    onWake: (cb) => {
      const onVisible = () => {
        if (document.visibilityState === "visible") cb();
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("online", cb);
      return () => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("online", cb);
      };
    },
    isHidden: () => document.visibilityState === "hidden",
    log: (msg, err) => console.warn(msg, err ?? ""),
  });
  return store;
}

/** Live entity state shared by every component (one WebSocket, push updates). */
export function useEntityStore(): EntityStoreSnapshot & {
  refresh: () => Promise<void>;
  callService: (entityId: string, service?: string, data?: Record<string, unknown>) => Promise<boolean>;
} {
  const s = getEntityStore();
  const snap = useSyncExternalStore(s.subscribe, s.getSnapshot, () => EMPTY_SNAPSHOT);
  const refresh = useCallback(() => s.refresh(), [s]);
  const callService = useCallback(
    (entityId: string, service?: string, data?: Record<string, unknown>) => s.callService(entityId, service, data),
    [s],
  );
  return { ...snap, refresh, callService };
}
