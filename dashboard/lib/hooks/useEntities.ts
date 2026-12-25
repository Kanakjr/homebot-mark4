"use client";

import { useEntityStore } from "@/lib/entity-store-client";

/**
 * Entities grouped by domain. Backed by the shared live store: updates are
 * pushed over one WebSocket, so there is no per-page polling any more.
 * The argument is accepted for backwards compatibility and ignored.
 */
export function useEntities(_pollIntervalMs?: number) {
  const { data, error, loading, refresh } = useEntityStore();
  return { data, error, loading, refresh };
}
