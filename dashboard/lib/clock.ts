"use client";

import { useEffect, useState } from "react";

/** The time, new every minute. Null in the first render, which the server draws too. */
export function useNow(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer); // or every return to the page would start one more clock
      if (document.visibilityState === "hidden") return;
      setNow(new Date());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 20);
    };
    setNow(new Date());
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

/** "4:01", without AM or PM where the clock has twelve hours. */
export const clockText = (d: Date): string =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
    .formatToParts(d)
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();
export const dateText = (d: Date): string => d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
/** "4 PM" */
export const hourText = (d: Date): string => d.toLocaleTimeString(undefined, { hour: "numeric" });
