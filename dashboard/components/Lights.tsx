"use client";

import { useEffect, useRef } from "react";
import { BigSwitch, DimSlider, Pearl, Title, useDark } from "@/components/kit";
import { Icon, LampIcon, type IconName } from "@/components/ui";
import type { HomeLamp } from "@/lib/home";
import { lookOf, soften } from "@/lib/lamps";
import { useStore } from "@/lib/store";
import type { ColourChoice, Mode } from "@/lib/types";
import { cn } from "@/lib/utils";

const BUTTON = "var(--hb-button)";

export function LightsCard({ href, large, className }: { href?: string; large?: boolean; className?: string }) {
  const home = useStore();
  const painted = home.paintable;
  return (
    <section className={cn("card-lights flex min-h-0 min-w-0 flex-col", className)}>
      <div className="flex items-center justify-between">
        <Title href={href}>Lights</Title>
        <button type="button" onClick={() => home.allOffOrOn()} className="press min-h-11 rounded-full px-4 text-[15px] font-semibold" style={{ background: BUTTON }}>
          {home.lampsOn > 0 ? "All off" : "All on"}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-evenly gap-1.5 py-1">
        {home.lamps.map((l) => (
          <LampRow key={l.entity_id} lamp={l} large={large} />
        ))}
      </div>
      {painted.length > 0 && (
        <>
          <p className="pb-[5px] text-[14px] text-ink-muted">
            {painted.length === 1 ? `${painted[0].name} colour` : `Colour for ${painted.length === 2 ? "both" : "the"} dimmable lamps`}
          </p>
          <ColourRow lamps={painted} />
        </>
      )}
    </section>
  );
}

function LampRow({ lamp, large }: { lamp: HomeLamp; large?: boolean }) {
  const home = useStore();
  const dark = useDark();
  const s = home.state(lamp);
  const on = s?.on === true;
  const glow = soften(home.swatch(lamp), 0.22);
  const text = !s ? "No answer" : !on ? "Off" : lamp.dims ? `${s.percent}%` : "On";
  return (
    <div className={cn("flex min-w-0 items-center gap-[13px]", !s && "pointer-events-none opacity-55")}>
      <button type="button" onClick={() => home.toggle(lamp)} aria-pressed={on} aria-label={`${lamp.name} lamp, ${text}`} className="press flex min-w-0 shrink-0 items-center gap-[13px] text-left">
        <span
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[15px] transition-colors duration-200"
          style={{
            background: !on ? BUTTON : dark ? glow : "#fff",
            color: on ? (dark ? "#3a1b00" : "#a84a0c") : dark ? "var(--hb-muted)" : "#8a5a3a",
            boxShadow: on && dark ? `0 0 20px ${home.swatch(lamp).startsWith("#") ? `${home.swatch(lamp)}66` : "transparent"}` : "none",
          }}
        >
          <LampIcon role={lamp.role} size={24} />
        </span>
        <span className={cn("min-w-0", large ? "w-[84px] sm:w-[130px]" : "w-[84px]")}>
          <span className="block truncate text-[17px] font-semibold leading-tight">{lamp.name}</span>
          <span className="block text-[15px] leading-snug tabular-nums text-ink-muted">{text}</span>
        </span>
      </button>
      {lamp.dims ? (
        <DimSlider
          value={on ? s.percent : 0}
          onChange={(v) => home.dim(lamp, v)}
          label={`${lamp.name} brightness`}
          fill={dark ? glow : "#fff"}
          track={dark ? undefined : "rgba(255,255,255,.4)"}
          thumb={dark ? "#fff" : "#d96c2c"}
        />
      ) : (
        <span className="ml-auto">
          <BigSwitch on={on} onChange={() => home.toggle(lamp)} label={`${lamp.name} lamp`} tint="var(--hb-lamp)" off={BUTTON} />
        </span>
      )}
    </div>
  );
}

/** The colour choices: one row that scrolls sideways where they do not fit, or a grid in one lamp's own card. */
export function ColourRow({ lamps, grid }: { lamps: HomeLamp[]; grid?: boolean }) {
  const home = useStore();
  const row = useRef<HTMLDivElement>(null);
  const inUse = new Set(lamps.map((l) => home.state(l)).filter((s) => s?.on).map((s) => s!.colour));
  const chosen = home.colours.find((c) => inUse.has(c.id))?.id;
  // The one in use, second from the left, so the one before it shows too.
  useEffect(() => {
    const cell = row.current?.querySelector<HTMLElement>(`[data-colour="${chosen}"]`);
    if (cell && row.current && !grid) row.current.scrollTo({ left: cell.offsetLeft - row.current.offsetLeft - cell.offsetWidth - 6, behavior: "smooth" });
  }, [chosen, grid]);
  return (
    <div ref={row} className={grid ? "grid grid-cols-5 gap-1 max-[420px]:grid-cols-4" : "scrollbar-hide -mr-[18px] flex shrink-0 gap-1.5 overflow-x-auto pr-[18px]"}>
      {home.colours.map((c) => (
        <Choice key={c.id} choice={c} lamps={lamps} on={inUse.has(c.id)} grid={grid} />
      ))}
    </div>
  );
}

function Choice({ choice, lamps, on, grid }: { choice: ColourChoice; lamps: HomeLamp[]; on: boolean; grid?: boolean }) {
  const home = useStore();
  // One lamp's own colour; over more, the first one's melts into the last one's.
  const looks = lamps.map((l) => lookOf(choice, l)?.swatch).filter((s) => s !== undefined);
  return (
    <button
      type="button"
      data-colour={choice.id}
      aria-pressed={on}
      aria-label={`${choice.name} light`}
      onClick={() => home.paint(lamps, choice)}
      className={cn("press flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-[14px] text-[14px]", grid ? "min-w-0" : "min-w-[72px] flex-1", on && "font-bold")}
      style={{ background: on ? (grid ? "var(--hb-track)" : "var(--hb-button)") : undefined }}
    >
      <Pearl from={looks[0] ?? "#c9ccd6"} to={looks[looks.length - 1] ?? "#c9ccd6"} />
      {choice.name}
    </button>
  );
}

const SYMBOLS: Record<string, IconName> = { "sun.max": "sun", book: "book", flame: "flame", "play.rectangle": "playbox", moon: "moon" };

export function ModeButton({ mode, detailed }: { mode: Mode; detailed?: boolean }) {
  const home = useStore();
  const on = home.mode === mode.id;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => home.run(mode)}
      className={cn(
        "press flex min-w-0 flex-1 flex-col items-start justify-center gap-1.5 rounded-[18px] px-3 text-left",
        detailed ? "min-h-[104px] min-w-[136px]" : "h-[70px] max-[699px]:h-14 max-[699px]:px-2",
        on ? "bg-grad-selection text-white" : detailed ? "bg-grad-card shadow-soft" : "bg-chip",
      )}
    >
      <Icon name={SYMBOLS[mode.symbol] ?? "star"} size={22} />
      <span className={cn("w-full truncate text-[15px] font-semibold leading-tight", !detailed && "max-[699px]:text-[11px]")}>{mode.name}</span>
      {detailed && <span className="line-clamp-2 min-h-[36px] text-[14px] leading-[18px] opacity-85">{mode.detail}</span>}
    </button>
  );
}

const SPOT: Record<string, [string, string]> = { bedside_light: ["30%", "22%"], main_light: ["50.5%", "10%"], accent_light: ["82%", "24%"] };
const LAYER: Record<string, string> = { bedside_light: "bed", main_light: "table", accent_light: "corner" };
const TAG = "absolute flex h-11 -translate-x-1/2 -translate-y-1/2 items-center whitespace-nowrap rounded-full bg-chip px-[13px] shadow-[0_4px_16px_rgba(0,0,0,0.12)]";

/** The room: a drawing by day and by night, with each lamp's own light and colour on top. */
export function RoomPicture({ className }: { className?: string }) {
  const home = useStore();
  const dark = useDark();
  return (
    <section aria-label={home.known?.room ?? "Room"} className={cn("relative isolate min-w-0 overflow-hidden rounded-card @container", className)}>
      <div aria-hidden="true" className="absolute inset-0 isolate bg-cover bg-center" style={{ backgroundImage: `url(/room/${dark ? "night" : "day"}.jpg)` }}>
        {home.lamps.map((l) => {
          const s = home.state(l);
          return (
            <div
              key={l.entity_id}
              className="absolute inset-0 bg-cover bg-center transition-opacity duration-300"
              style={{
                backgroundImage: `url(/room/${LAYER[l.role] ?? "corner"}.jpg)`,
                backgroundColor: home.swatch(l),
                backgroundBlendMode: "multiply",
                mixBlendMode: "screen",
                opacity: s?.on ? Math.pow(s.percent / 100, 0.7) * (dark ? 1 : 0.45) : 0,
              }}
            />
          );
        })}
      </div>
      <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, transparent 50%, var(--hb-fade))" }} />
      {home.lamps.map((l) => {
        const s = home.state(l);
        const [left, top] = SPOT[l.role] ?? SPOT.accent_light;
        return (
          <button key={l.entity_id} type="button" disabled={!s} aria-label={`${l.name} lamp`} aria-pressed={s?.on === true} onClick={() => home.toggle(l)} className={cn(TAG, "gap-2 text-[15px] active:opacity-80 max-[699px]:h-9 max-[699px]:px-2.5 max-[699px]:text-[13px]")} style={{ left, top }}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: s?.on ? soften(home.swatch(l), 0.22) : "rgb(var(--hb-muted-rgb) / .6)" }} />
            {l.name}
            <b className="tabular-nums">{!s ? "No answer" : !s.on ? "Off" : l.dims ? `${s.percent}%` : "On"}</b>
          </button>
        );
      })}
      {home.has("printer") && (
        <div className={cn(TAG, "gap-[7px] text-[13px] max-[699px]:hidden")} style={{ left: "72%", top: "52%" }}>
          <span className="font-medium">Printer</span>
          <span className="text-ink-muted">{home.printerText}</span>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex gap-2 p-3 max-[699px]:gap-1.5 max-[699px]:p-2">
        {home.modes.map((m) => (
          <ModeButton key={m.id} mode={m} />
        ))}
      </div>
    </section>
  );
}
