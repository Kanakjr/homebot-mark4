"use client";

import { useEffect, useState } from "react";
import { getHealth } from "@/lib/api";

// Fetched once per page load and shared; a failure is not remembered.
let cached = "";
let inflight: Promise<string> | null = null;

function loadModelName(): Promise<string> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = getHealth()
      .then((health) => (cached = health.model || ""))
      .catch(() => "")
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** The chat model the core says it is using. "" until loaded or when it does not say. */
export function useModelName(): string {
  const [name, setName] = useState(cached);
  useEffect(() => {
    let alive = true;
    loadModelName().then((n) => alive && setName(n));
    return () => {
      alive = false;
    };
  }, []);
  return name;
}
