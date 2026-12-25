"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getColours, setLightState } from "@/lib/api";
import { choiceForLamp, choiceForRoom, failedMessage, lampAnswered, lampParams } from "@/lib/colours";
import type { ColourChoice, EntityInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

const EVERY_LAMP = "all";

/**
 * The colour list and the taps on it, shared by the section and the lamp cards. One tap runs at a time,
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

  /** `where` is one lamp's entity id, or EVERY_LAMP for the section. */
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

type LampColours = ReturnType<typeof useLampColours>;

function Unready({ colours, className }: { colours: LampColours; className: string }) {
  if (colours.choices === undefined) return <p className={cn("text-[11px] font-mono", className)}>Loading colours…</p>;
  return (
    <p className={cn("text-[11px] font-mono", className)}>
      Colours are not available right now{" "}
      <button
        type="button"
        onClick={colours.retry}
        className="ml-1 min-h-11 min-w-11 underline font-medium cursor-pointer"
      >
        Try again
      </button>
    </p>
  );
}

/** A shaded ball in one or two colours, softened with cream so that bright colours suit the page. */
function Pearl({ colours, className }: { colours: string[]; className: string }) {
  const from = colours[0];
  const to = colours[colours.length - 1];
  return (
    <span
      aria-hidden="true"
      className={cn("block shrink-0 rounded-full", className)}
      style={{
        background: [
          "radial-gradient(circle at 32% 26%, rgb(255 255 255 / 0.75), rgb(255 255 255 / 0) 42%)",
          "radial-gradient(circle at 40% 36%, rgb(90 30 0 / 0) 32%, rgb(90 30 0 / 0.16) 72%)",
          `linear-gradient(135deg, color-mix(in srgb, ${from} 78%, #fff1dc), color-mix(in srgb, ${to} 70%, #fff1dc))`,
        ].join(", "),
        boxShadow: `0 3px 8px color-mix(in srgb, color-mix(in srgb, ${to} 65%, #7a3200) 38%, transparent)`,
      }}
    />
  );
}

function Check() {
  return (
    <span
      aria-hidden="true"
      className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#F27A24] text-white"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.5} className="h-2.5 w-2.5">
        <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
      </svg>
    </span>
  );
}

const TILE =
  "relative flex min-w-0 flex-col items-center justify-center gap-1.5 border transition-colors cursor-pointer disabled:cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F27A24]";

/** Every colour lamp at once: the whites, then the colours. */
export function ColourSection({
  colours,
  entities,
}: {
  colours: LampColours;
  entities: Record<string, EntityInfo | undefined>;
}) {
  const { choices, running, message, pick } = colours;
  const marked = running?.where === EVERY_LAMP ? running.id : choices ? choiceForRoom(entities, choices) : null;

  if (choices?.length === 0) return null;

  const grid = (kind: ColourChoice["kind"], columns: string) => (
    <div className={cn("grid gap-2.5", columns)}>
      {choices
        ?.filter((c) => c.kind === kind)
        .map((choice) => {
          const isCurrent = marked === choice.id;
          // one lamp's colour melts into the next one's
          const swatches = choice.lamps.map((l) => l.swatch);
          return (
            <button
              key={choice.id}
              type="button"
              onClick={() => pick(choice, EVERY_LAMP)}
              disabled={running !== null}
              aria-pressed={isCurrent}
              aria-busy={running?.where === EVERY_LAMP && running.id === choice.id}
              className={cn(
                TILE,
                "min-h-[76px] rounded-2xl p-2.5 shadow-xs active:scale-[0.98] aria-busy:animate-pulse",
                isCurrent ? "border-[#F27A24] bg-[#F27A24]/10" : "border-border bg-card/80 hover:bg-card",
              )}
            >
              <Pearl colours={swatches} className="h-8 w-8" />
              <span className="max-w-full truncate text-xs font-semibold text-foreground">{choice.name}</span>
              {isCurrent && <Check />}
            </button>
          );
        })}
    </div>
  );

  return (
    <div>
      <h2 className="mb-2 px-1 text-[11px] font-mono tracking-wider text-muted-taupe font-semibold">Colours</h2>
      {choices ? (
        <div className="space-y-2.5">
          {grid("white", "grid-cols-4")}
          {grid("colour", "grid-cols-3 sm:grid-cols-6")}
        </div>
      ) : (
        <Unready colours={colours} className="px-1 text-muted-taupe" />
      )}
      <p
        role="status"
        className={cn("px-1 text-[11px] font-mono text-muted-taupe", message?.where === EVERY_LAMP && "mt-2")}
      >
        {message?.where === EVERY_LAMP ? message.text : null}
      </p>
    </div>
  );
}

/** The same ten choices for one lamp, inside its card. A card that is on is dark tinted, one that is off is not. */
export function ColourRow({
  colours,
  lampId,
  entity,
}: {
  colours: LampColours;
  lampId: string;
  entity: EntityInfo | undefined;
}) {
  const { choices, running, message, pick } = colours;
  const isOn = entity?.state === "on";
  const pending = running && (running.where === lampId || running.where === EVERY_LAMP) ? running.id : null;
  const marked = pending ?? (choices ? choiceForLamp(entity, choices, lampId) : null);
  const quiet = isOn ? "text-white/80" : "text-subtle-taupe";
  if (choices && !choices.some((c) => c.lamps.some((l) => l.entity_id === lampId))) return null; // no colour lamp

  return (
    <div>
      <div className={cn("mb-1 text-[11px]", quiet)}>Colour</div>
      {choices ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(56px,1fr))] gap-1.5">
          {choices.map((choice) => {
            const want = choice.lamps.find((l) => l.entity_id === lampId);
            if (!want) return null;
            const isCurrent = marked === choice.id;
            return (
              <button
                key={choice.id}
                type="button"
                onClick={() => pick(choice, lampId)}
                disabled={running !== null}
                aria-pressed={isCurrent}
                aria-busy={running?.where === lampId && running.id === choice.id}
                className={cn(
                  TILE,
                  "min-h-14 rounded-xl px-0.5 py-1.5 aria-busy:animate-pulse",
                  isOn ? "bg-black/45 text-white" : "bg-elevated text-foreground",
                  isCurrent ? "border-[#F27A24] ring-1 ring-inset ring-[#F27A24]" : isOn ? "border-white/15" : "border-border",
                )}
              >
                <Pearl colours={[want.swatch]} className="h-6 w-6" />
                <span className="max-w-full truncate text-[10px] font-medium">{choice.name}</span>
                {isCurrent && <Check />}
              </button>
            );
          })}
        </div>
      ) : (
        <Unready colours={colours} className={quiet} />
      )}
      <p role="status" className={cn("text-[11px] font-mono", quiet, message?.where === lampId && "mt-2")}>
        {message?.where === lampId ? message.text : null}
      </p>
    </div>
  );
}
