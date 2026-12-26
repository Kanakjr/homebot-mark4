"use client";

import { useEffect, useState, type RefObject } from "react";

/** Whether this element can be seen: the page is shown and the element is scrolled into it. */
export function useLooking(box: RefObject<Element | null>): boolean {
  // Taken as seen until the browser says otherwise, so nothing waits to start.
  const [onScreen, setOnScreen] = useState(true);
  const [shown, setShown] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const look = () => setShown(document.visibilityState !== "hidden");
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  useEffect(() => {
    if (!box.current || !("IntersectionObserver" in window)) return;
    const watch = new IntersectionObserver((seen) => setOnScreen(seen[seen.length - 1].isIntersecting));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [box]);
  return shown && onScreen;
}

/** True at once, false only after `ms` of being false. */
export function useLingering(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(on);
  useEffect(() => {
    if (on) return setHeld(true);
    const t = setTimeout(() => setHeld(false), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on || held;
}
