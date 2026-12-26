"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getHome } from "@/lib/api";
import type { HomeLayout } from "@/lib/home";
import { thisPage } from "@/lib/poll";

const RETRY = 5_000;
const AGAIN = 5 * 60_000;

// One copy for the whole page. `home` is null until a good answer came, and a later failure never empties it:
// "could not ask" must not look like "this home has nothing".
interface State {
  home: HomeLayout | null;
  failed: boolean;
}

const START: State = { home: null, failed: false };
let state = START;
let asking = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

async function load() {
  if (asking) return;
  asking = true;
  if (timer) clearTimeout(timer);
  timer = null;
  let next: State;
  try {
    const home = await getHome();
    const same = JSON.stringify(home) === JSON.stringify(state.home);
    next = same ? (state.failed ? { ...state, failed: false } : state) : { home, failed: false };
  } catch {
    next = state.failed ? state : { ...state, failed: true };
  }
  asking = false;
  if (next !== state) {
    state = next;
    listeners.forEach((tell) => tell());
  }
  if (listeners.size > 0 && !thisPage.hidden()) timer = setTimeout(load, state.failed ? RETRY : AGAIN);
}

/** Nothing is asked while the page is hidden; it asks again the moment it is shown. */
function seen() {
  if (!thisPage.hidden()) return void load();
  if (timer) clearTimeout(timer);
  timer = null;
}
let unwatch: (() => void) | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener("focus", load);
    unwatch = thisPage.onChange(seen);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("focus", load);
    unwatch?.();
    if (timer) clearTimeout(timer);
    timer = null;
  };
}

/** What this home has. `home` is null while it is not known yet; `failed` says that the last try did not work. */
export function useHome(): State {
  const now = useSyncExternalStore(subscribe, () => state, () => START);
  useEffect(() => {
    if (!state.home && !timer) load();
  }, []);
  return now;
}
