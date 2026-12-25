"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getColours, setLightState } from "@/lib/api";
import { failedMessage, lampAnswered, lampParams } from "@/lib/colours";
import type { ColourChoice } from "@/lib/types";

const EVERY_LAMP = "all";

/**
 * The colour list and the taps on it, shared by every place that shows them. One tap runs at a time,
 * wherever it was made, so two colours cannot end up mixed across the lamps.
 */
export function useLampColours(refresh: () => Promise<void>, nameOf: (lampId: string) => string) {
  // undefined while the first answer is on its way, null when it could not be fetched
  const [choices, setChoices] = useState<ColourChoice[] | null | undefined>(undefined);
  const [running, setRunning] = useState<{ id: string; where: string } | null>(null);
  const [message, setMessage] = useState<{ where: string; text: string } | null>(null);
  const busy = useRef(false);

  const load = useCallback(() => {
    setChoices((old) => old || undefined);
    getColours()
      .then(setChoices)
      .catch(() => setChoices((old) => old || null));
  }, []);

  useEffect(() => {
    load();
    const lookedAtAgain = () => {
      setMessage(null); // what was said about an earlier tap may no longer be true
      load();
    };
    window.addEventListener("focus", lookedAtAgain);
    return () => window.removeEventListener("focus", lookedAtAgain);
  }, [load]);

  /** `where` is one lamp's entity id, or EVERY_LAMP for all of them. */
  const pick = useCallback(
    async (choice: ColourChoice, where: string) => {
      if (busy.current) return;
      busy.current = true;
      setRunning({ id: choice.id, where });
      setMessage(null);
      try {
        const lamps = choice.lamps.filter((l) => where === EVERY_LAMP || l.entity_id === where);
        const replies = await Promise.allSettled(
          lamps.map((l) => setLightState(l.entity_id, lampParams(l), AbortSignal.timeout(20_000))),
        );
        const failed = lamps.filter((_, i) => {
          const reply = replies[i];
          return reply.status === "rejected" || !lampAnswered(reply.value);
        });
        const line = failedMessage(failed.map((l) => nameOf(l.entity_id)));
        setMessage(line ? { where, text: line } : null);
        // Keep the tapped tile marked until the lamps have been read again, or the old mark flashes back.
        await new Promise((done) => setTimeout(done, 700));
        await Promise.race([refresh(), new Promise((done) => setTimeout(done, 5000))]);
      } finally {
        busy.current = false;
        setRunning(null);
      }
    },
    [refresh, nameOf],
  );

  return { choices, running, message, pick, retry: load };
}
