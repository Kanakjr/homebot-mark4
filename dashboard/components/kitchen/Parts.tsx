"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Icon, Segmented, type IconName } from "@/components/ui";
import { openAssistant } from "@/lib/assistant";
import { capital, cookMinutes, type Recipe } from "@/lib/kitchen";
import { cn } from "@/lib/utils";

/** The see-through patches on a warm card. */
export const GLASS = "bg-[var(--hb-button)]";

const LOOKS = { main: "bg-[#371700] text-white dark:bg-[#FFC04D] dark:text-[#2B1700]", quiet: "bg-track", plain: "bg-[var(--hb-solid)]", glass: GLASS } as const;
export function Btn({ icon, look = "main", tall, full, className, children, ...rest }: { icon: IconName; look?: keyof typeof LOOKS; tall?: boolean; full?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cn("press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-bold disabled:opacity-45", tall ? "h-[60px] px-6 text-[18px] min-[700px]:h-[68px] min-[700px]:px-8 min-[700px]:text-[19px]" : "min-h-12 px-5 text-[16px]", full && "w-full", LOOKS[look], className)} {...rest}>
      <Icon name={icon} size={tall ? 21 : 19} />
      {children}
    </button>
  );
}

export const Fact = ({ n, unit, small }: { n: ReactNode; unit: string; small?: boolean }) => (
  <span className="flex items-baseline gap-[5px] whitespace-nowrap"><b className={cn("tracking-[-0.4px]", small ? "text-[22px]" : "text-[26px]")}>{n}</b><span className="text-[14px] font-medium text-ink-muted">{unit}</span></span>
);
export const Facts = ({ r, small }: { r: Recipe; small?: boolean }) => (
  <p className="flex flex-wrap gap-x-5"><Fact small={small} n={r.minutes} unit="min" /><Fact small={small} n={Math.floor(r.protein)} unit="g protein" /><Fact small={small} n={r.kcal} unit="kcal" /></p>
);

type PillText = [IconName, string, string];
export function pillsOf(r: Recipe, mine: Record<string, number>, pan?: boolean): PillText[] {
  if (pan) return [["pan", "Non-stick", "Pan"], ["flame", "Medium-high", "Heat"], ["thermometer", "74\u00a0°C inside", "Chicken"], ["drop", "Own pot", "Rice"]];
  const c = r.cooker;
  if (!c) return [["pan", "Pan", "On the hob"], ["flame", capital(r.heat ?? "medium"), "Heat"], ["clock", `${r.minutes} min`, "In all"], ["people", String(r.serves), "Serves"]];
  const m = cookMinutes(r, mine);
  return [["switches", c.up ? "Up" : "Down", "Switch"], ["thermometer", c.temp === null ? "Automatic" : `${c.temp}\u00a0°C`, c.function], ["clock", m === null ? "Automatic" : `${m} min`, "Cook"], ["drop", c.water ? `${c.water} ml` : "None", "Water"]];
}
export const Pills = ({ of }: { of: PillText[] }) => (
  <div className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-4">
    {of.map(([icon, value, label]) => (
      <div key={label} className={cn("min-w-0 rounded-[18px] px-3 py-2.5", GLASS)}>
        <Icon name={icon} size={19} />
        <p className="truncate pt-1 text-[17px] font-bold leading-tight">{value}</p>
        <p className="truncate text-[13px] font-medium text-ink-muted">{label}</p>
      </div>
    ))}
  </div>
);

/** What can be asked here. Tapping it opens the assistant. */
export const AskByVoice = ({ says, hint, className }: { says: string; hint: string; className?: string }) => (
  <button type="button" onClick={openAssistant} className={cn("card press flex w-full min-w-0 items-center gap-3.5 !p-[11px] text-left", className)}>
    <span className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,#3f6bff,#9a5cff)] text-white"><Icon name="waveform" size={22} /></span>
    <span className="min-w-0"><span className="block text-[16px] font-semibold">{says}</span><span className="line-clamp-2 text-[14px] text-ink-muted">{hint}</span></span>
  </button>
);

export const RecipeLink = ({ r, pan, className, children, ...rest }: { r: Recipe; pan?: boolean } & Omit<React.ComponentProps<typeof Link>, "href">) => (
  <Link href={`/kitchen/recipe/${r.id}${pan ? "/pan" : ""}`} className={cn("press", className)} {...rest}>{children}</Link>
);
/** Choices in a row. Where they do not fit they scroll sideways, and the chosen one is brought into view. */
export function Choices<T extends string>({ className, ...rest }: React.ComponentProps<typeof Segmented<T>>) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = box.current?.firstElementChild, on = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (row && on) row.scrollLeft += on.getBoundingClientRect().left + on.offsetWidth / 2 - (row.getBoundingClientRect().left + row.clientWidth / 2);
  }, [rest.value]);
  return <div ref={box} className={cn("min-w-0", className)}><Segmented className="scrollbar-hide overflow-x-auto max-[699px]:[&>*]:!flex-none max-[699px]:[&>*]:!px-3.5" {...rest} /></div>;
}
export const Line = () => <div className="h-px bg-track" />;
export const Heading = ({ children, right }: { children: ReactNode; right?: ReactNode }) => <div className="flex items-center justify-between gap-3"><h2 className="card-title">{children}</h2>{right && <span className="text-[14px] font-medium text-ink-muted">{right}</span>}</div>;
