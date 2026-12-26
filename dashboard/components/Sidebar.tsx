"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { Icon, ThemeControl, type IconName } from "@/components/ui";
import { openAssistant } from "@/lib/assistant";
import { clockText, dateText, useNow } from "@/lib/clock";
import { pageAt, pagesFor } from "@/lib/pages";
import { useKitchen, useSeconds } from "@/lib/kitchen-store";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const round = (v: number | null, unit: string) => (v === null ? null : `${Math.round(v)}${unit}`);

/** What a row says at its right end. */
function useValues(): Record<string, string | null> {
  const home = useStore(), kitchen = useKitchen();
  useSeconds(kitchen.state?.cook?.left != null);
  if (home.frozen || !home.known) return {};
  const findings = home.homeCheck?.state === "ok" ? home.homeCheck.findings.length : null;
  return {
    "/today": home.needs.length ? `${home.needs.length} to do` : null,
    "/kitchen": kitchen.word,
    "/lights": `${home.lampsOn} on`,
    "/routines": home.routines?.paused ? "Paused" : null,
    "/air": round(home.air("temperature"), "°"),
    "/power": round(home.totalWatts, " W"),
    "/monitor": home.monitorText,
    "/music": home.player?.playing ? "Playing" : null,
    "/printer": home.printer.printing ? `${home.printer.percent}%` : home.printerText,
    "/system": findings ? "Check" : findings === 0 ? "Good" : null,
  };
}

const row = "press flex w-full min-h-[clamp(34px,4.9vh,43px)] items-center gap-3 rounded-[15px] text-left text-[15px] font-medium";

export default function Sidebar({ wide, onToggle, onRest, onLeave, drawer }: { wide: boolean; onToggle: () => void; onRest: () => void; onLeave?: () => void; drawer?: boolean }) {
  const home = useStore();
  const now = useNow();
  const values = useValues();
  const here = pageAt(usePathname())?.path;

  const inside = (icon: IconName, name: string, value?: string | null, on?: boolean) => (
    <>
      <span className={cn("flex w-6 justify-center", on && "text-tint")}>
        <Icon name={icon} size={21} />
      </span>
      {wide && <span className="whitespace-nowrap">{name}</span>}
      {wide && value && <span className="ml-auto truncate font-normal tabular-nums text-ink-muted">{value}</span>}
      {!wide && <span className="sr-only">{value ? `${name}, ${value}` : name}</span>}
    </>
  );
  const shape = cn(row, wide ? "px-[13px]" : "justify-center");
  const collapse = (
    <button type="button" onClick={onToggle} aria-label={drawer ? "Close the menu" : wide ? "Make the sidebar smaller" : "Make the sidebar larger"} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
      <Icon name={drawer ? "close" : "sidebar"} size={22} />
    </button>
  );

  return (
    <nav aria-label="Pages" className={cn("scrollbar-hide flex h-full shrink-0 flex-col overflow-y-auto px-4 py-5", wide ? "w-[222px]" : "w-[90px] items-center", drawer && "w-[280px]")}>
      {wide ? (
        <div className="pb-3.5 pl-2">
          <div className="flex items-center justify-between">
            <span className="text-[44px] font-bold leading-[52px] tracking-[-1px]">{now && clockText(now)}</span>
            {collapse}
          </div>
          <p className="truncate text-[14px] font-semibold">{now && dateText(now)}&nbsp;</p>
          <p className="text-[14px] text-ink-muted">{home.summary}</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1 pb-3.5">
          {collapse}
          <span className="text-[20px] font-bold">{now && clockText(now)}</span>
        </div>
      )}

      <div className="flex w-full flex-col gap-px">
        {pagesFor(home.known).map((p) => {
          const on = p.path === here;
          return (
            <Link key={p.path} href={p.path} onClick={onLeave} title={wide ? undefined : p.name} aria-current={on ? "page" : undefined} className={cn(shape, on && "bg-nav shadow-[0_5px_20px_rgba(50,80,150,0.10)] dark:shadow-none")}>
              {inside(p.icon, p.name, values[p.path], on)}
            </Link>
          );
        })}
      </div>

      <div className="min-h-3 flex-1" />
      <button type="button" className={cn(shape, "disabled:opacity-40")} disabled={home.frozen} title={wide ? undefined : "Talk"} onClick={() => { onLeave?.(); openAssistant(); }}>
        {inside("waveform", "Talk")}
      </button>
      <button type="button" className={shape} title={wide ? undefined : "Rest screen"} onClick={() => { onLeave?.(); onRest(); }}>
        {inside("clock", "Rest screen")}
      </button>
      {wide ? <ThemeControl className="mt-1.5 shrink-0" /> : <ThemeCycle className={shape} />}
    </nav>
  );
}

function ThemeCycle({ className }: { className: string }) {
  const { theme, setTheme } = useTheme();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const now = ready ? (theme ?? "system") : "system";
  const next = { light: "dark", dark: "system" }[now] ?? "light";
  const label = `Appearance: ${now === "system" ? "auto" : now}`;
  return (
    <button type="button" className={className} aria-label={label} title={label} onClick={() => setTheme(next)}>
      <Icon name={now === "light" ? "sun" : now === "dark" ? "moon" : "contrast"} size={21} />
    </button>
  );
}
