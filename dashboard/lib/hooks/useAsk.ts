"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet } from "@/lib/api";

/** Asks HomeBot for something, and again every `every` seconds while the page is looked at. Keeps the last good answer. */
export function useAsk<T>(path: string | null, every = 0, wait = 25_000): { data: T | null; failed: unknown; reload: () => Promise<void> } {
  const [got, setGot] = useState<{ path: string; data: T } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const now = useRef(path);
  now.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const data = await apiGet<T>(path, wait);
      if (now.current !== path) return;
      setGot({ path, data });
      setFailed(null);
    } catch (e) {
      if (now.current === path) setFailed(e ?? true);
    }
  }, [path, wait]);
  useEffect(() => {
    setFailed(null);
    void reload();
    const look = () => document.visibilityState === "visible" && void reload();
    const timer = every ? setInterval(look, every * 1000) : undefined;
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [reload, every]);
  return { data: got && got.path === path ? got.data : null, failed, reload };
}
