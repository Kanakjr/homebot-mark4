"use client";

import { useEffect, useState } from "react";
import { getUiConfig } from "@/lib/api";
import type { UiConfig } from "@/lib/types";

const EMPTY: UiConfig = { cinema_url: "", traces_url: "" };

// Fetched once per page load and shared by every component that needs it.
let cached: UiConfig | null = null;
let inflight: Promise<UiConfig> | null = null;

function loadUiConfig(): Promise<UiConfig> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = getUiConfig()
      .then((cfg) => (cached = { ...EMPTY, ...cfg }))
      .catch(() => EMPTY)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Public URLs configured on the backend (.env). Empty strings until loaded or when unset. */
export function useUiConfig(): UiConfig {
  const [cfg, setCfg] = useState<UiConfig>(cached ?? EMPTY);
  useEffect(() => {
    let alive = true;
    loadUiConfig().then((c) => alive && setCfg(c));
    return () => {
      alive = false;
    };
  }, []);
  return cfg;
}
