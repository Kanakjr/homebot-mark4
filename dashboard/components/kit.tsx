"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui";
import { soften } from "@/lib/lamps";
import { cn } from "@/lib/utils";

/** True on the server and in the first browser render, then what the screen says. */
export function useMedia(query: string, first: boolean): boolean {
  return useSyncExternalStore(
    (tell) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", tell);
      return () => m.removeEventListener("change", tell);
    },
    () => window.matchMedia(query).matches,
    () => first,
  );
}
/** The app's rule for its side-by-side pages: a landscape window with room for them. */
export const useWide = () => useMedia("(min-width: 951px) and (min-aspect-ratio: 1/1)", true);
export const useDark = () =>
  useSyncExternalStore(
    (tell) => {
      const o = new MutationObserver(tell);
      o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      return () => o.disconnect();
    },
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );

export const PageTitle = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <h1 className="page-title">{children}</h1>
    {right}
  </div>
);

/** A card's heading. With `href` it opens a page. */
export function Title({ children, href }: { children: ReactNode; href?: string }) {
  if (!href) return <h2 className="card-title flex min-h-11 items-center">{children}</h2>;
  return (
    <h2 className="card-title">
      <Link href={href} className="press inline-flex min-h-11 items-center gap-[7px]">
        {children}
        <Icon name="chevron" size={15} className="opacity-70" />
      </Link>
    </h2>
  );
}

/** Follows the pointer exactly; a drag that starts up or down scrolls the page instead. */
export function DimSlider({
  value,
  onChange,
  label,
  fill = "var(--hb-fill)",
  track = "var(--hb-track)",
  thumb = "var(--hb-handle)",
  onDone,
  disabled,
  className,
}: {
  value: number;
  onChange: (percent: number) => void;
  /** Spoken name, for example "Bedside brightness". */
  label: string;
  fill?: string;
  track?: string;
  thumb?: string;
  onDone?: (percent: number) => void;
  disabled?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const shown = held ?? value;
  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 100);
  };
  const move = (e: PointerEvent) => {
    const v = at(e);
    if (v !== held) {
      setHeld(v);
      onChange(v);
    }
  };
  const end = () => {
    if (held !== null) onDone?.(held);
    setHeld(null);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 20, PageDown: -20, Home: -100, End: 100 }[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    const v = Math.min(100, Math.max(0, value + step));
    onChange(v);
    onDone?.(v);
  };
  const width = shown > 0 ? `max(22px, ${shown}%)` : "0px";
  return (
    <div
      ref={box}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={shown}
      aria-disabled={disabled}
      onKeyDown={key}
      onPointerDown={(e) => {
        if (disabled) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => held !== null && move(e)}
      onPointerUp={end}
      onPointerCancel={end}
      className={cn("relative h-11 min-w-0 flex-1 cursor-pointer touch-pan-y select-none overflow-hidden rounded-[14px]", disabled && "cursor-not-allowed opacity-50", className)}
      style={{ background: track }}
    >
      <div className="absolute inset-y-0 left-0" style={{ width, background: fill }} />
      <div className="absolute top-3 h-5 w-1 rounded-full" style={{ left: shown > 0 ? `calc(${width} - 13px)` : 7, background: thumb }} />
    </div>
  );
}

export function BigSwitch({ on, onChange, label, tint = "var(--hb-accent)", off = "var(--hb-track)", disabled }: { on: boolean; onChange: () => void; label: string; tint?: string; off?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="relative h-11 w-[76px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-45"
      style={{ background: on ? tint : off }}
    >
      <span className={cn("absolute left-1 top-1 h-9 w-9 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.15)] transition-transform duration-200", on && "translate-x-8")} />
    </button>
  );
}

/** A shaded ball in one or two colours, softened with cream so that bright colours sit well on the cards. */
export function Pearl({ from, to = from, size = 30 }: { from: string; to?: string; size?: number }) {
  const style: CSSProperties = {
    width: size,
    height: size,
    background: [
      `radial-gradient(circle ${size * 0.42}px at 32% 26%, rgba(255,255,255,.75), rgba(255,255,255,0))`,
      `radial-gradient(circle at 40% 36%, transparent ${size * 0.32}px, rgba(90,30,0,.16) ${size * 0.72}px)`,
      `linear-gradient(135deg, ${soften(from, 0.22)}, ${soften(to, 0.3)})`,
    ].join(","),
    boxShadow: `0 ${size * 0.09}px ${size * 0.24}px ${soften(to, 0.35, "#7A3200").replace(")", " / .38)")}`,
  };
  return <span aria-hidden="true" className="block shrink-0 rounded-full" style={style} />;
}

/** Rounded choices in a row, such as Tonight's moods. */
export function Picks<T extends string>({ options, value, onChange, label, small }: { options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; small?: boolean }) {
  return (
    <div role="group" aria-label={label} className="scrollbar-hide flex gap-2 overflow-x-auto">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn("press shrink-0 rounded-full px-4 text-[15px] font-semibold", small ? "h-10" : "h-11", o.value === value ? "bg-grad-selection text-white" : "bg-track")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function StatusRow({ icon, name, value, warn, children }: { icon: IconName; name: string; value: ReactNode; warn?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-h-[52px] min-w-0 items-center gap-[13px]">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-track text-tint">
        <Icon name={icon} size={19} />
      </span>
      <span className="shrink-0 text-[15px] font-semibold">{name}</span>
      <span className={cn("ml-auto min-w-0 truncate text-right text-[15px] tabular-nums", warn ? "font-semibold text-warn" : "text-ink-muted")}>{value}</span>
      {children}
    </div>
  );
}

export function RoundButton({ icon, label, onClick, disabled, size = 44, className, on }: { icon: IconName; label: string; onClick: () => void; disabled?: boolean; size?: number; className?: string; on?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on} onClick={onClick} disabled={disabled} className={cn("press flex shrink-0 items-center justify-center rounded-full disabled:opacity-40", className)} style={{ width: size, height: size }}>
      <Icon name={icon} size={Math.round(size * 0.45)} />
    </button>
  );
}

export const Spinner = ({ className }: { className?: string }) => (
  <span role="status" aria-label="Loading" className={cn("inline-block h-6 w-6 animate-spin rounded-full border-[3px] border-current border-t-transparent opacity-60", className)} />
);

/** Says what is going on where a card has nothing to show yet. */
export function Quiet({ failed, children, retry }: { failed?: boolean; children?: ReactNode; retry?: () => void }) {
  return (
    <div className="flex h-full min-h-24 flex-col items-center justify-center gap-3 text-center text-[15px] text-ink-muted">
      {!failed && !children ? <Spinner /> : <p>{children ?? "This didn’t load."}</p>}
      {failed && retry && (
        <button type="button" onClick={retry} className="btn press">
          Try again
        </button>
      )}
    </div>
  );
}
