"use client";

import type { EntityInfo } from "@/lib/types";
import { useEntityStore } from "@/lib/entity-store-client";

export interface StateBusHook {
  entities: EntityInfo[];
  entitiesMap: Record<string, EntityInfo>;
  isConnected: boolean;
  isConnecting: boolean;
  lastEvent: unknown | null;
  callService: (entityId: string, service?: string, data?: Record<string, unknown>) => Promise<boolean>;
  refresh: () => Promise<void>;
}

/**
 * Live entity state. Backed by the shared app-wide store (`lib/entity-store.ts`):
 * every caller reads the same single WebSocket connection, so using this hook in
 * many components costs nothing extra.
 */
export function useStateBus(): StateBusHook {
  const { entities, entitiesMap, isConnected, isConnecting, lastEvent, callService, refresh } = useEntityStore();
  return { entities, entitiesMap, isConnected, isConnecting, lastEvent, callService, refresh };
}
