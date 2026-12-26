"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Food, Plate } from "@/components/kitchen/Art";
import { Btn, Choices, Facts, GLASS, Heading, Line, Pills, pillsOf, RecipeLink } from "@/components/kitchen/Parts";
import { RoundButton } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { cookMinutes, short, sourceLine, steamLine, type Recipe } from "@/lib/kitchen";
import { useKitchen } from "@/lib/kitchen-store";
import { cn } from "@/lib/utils";

const KINDS = [["all", "All"], ["chicken", "Chicken"], ["fish", "Fish"], ["veg", "No meat"], ["pan", "Pan"], ["quick", "20 minutes"]] as const;
type Kind = (typeof KINDS)[number][0];

export function Recipes() {
  const k = useKitchen();
  const [kind, setKind] = useState<Kind>("all");
  const fits = (r: Recipe) => kind === "all" || r.kind === kind || (kind === "pan" && (!r.cooker || !!r.pan)) || (kind === "quick" && r.minutes <= 20);
  return (
    <div className="flex flex-col gap-3.5">
      <Choices label="Kind of dish" value={kind} onChange={(v) => setKind(v)} options={KINDS.map(([value, label]) => ({ value, label }))} />
      <div className="grid grid-cols-2 gap-3 min-[700px]:grid-cols-3 min-[1000px]:grid-cols-4">
        {k.book!.recipes.filter(fits).map((r) => (
          <RecipeLink key={r.id} r={r} pan={kind === "pan" && !!r.pan} className="card flex min-w-0 flex-col items-center !p-3.5 text-center">
            <Plate recipe={r} size={122} />
            <span className="line-clamp-2 min-h-[42px] pt-2 text-[16px] font-bold leading-[1.25]">{r.title}</span>
            <span className="flex items-center gap-1.5 pt-2 text-[13px] font-medium text-ink-muted"><Icon name={r.cooker ? "oven" : "pan"} size={16} />{short(r)}</span>
          </RecipeLink>
        ))}
      </div>
    </div>
  );
}

export function RecipeView({ r, pan }: { r: Recipe; pan: boolean }) {
  const k = useKitchen(), s = k.state!, router = useRouter();
  const steps = pan ? r.pan! : r.steps, line = steamLine(r.cooker), from = sourceLine(r, pan), own = cookMinutes(r, s.mine);
  const need = (
    <section className="card min-w-0">
      <Heading right={<b>For {r.serves}</b>}>You need</Heading>
      <ul className="pt-2">
        {r.ingredients.map((x, i) => <li key={i}>{i > 0 && <Line />}<span className="flex min-h-[60px] items-center gap-3 text-[15px] font-semibold"><Food item={x.item} size={42} />{x.text}</span></li>)}
        {r.spices.length > 0 && <li><Line /><span className="flex items-start gap-3 pt-3 text-[14px] text-ink-muted"><Food item="spice" size={42} />{r.spices.join(", ")}</span></li>}
      </ul>
    </section>
  );
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <Link href={k.tab} className="press mr-auto inline-flex min-h-12 items-center gap-1.5 rounded-full bg-[var(--hb-solid)] pl-4 pr-5 text-[16px] font-bold"><Icon name="back" size={18} />Back</Link>
        <Btn icon="play" onClick={() => void k.start(r, pan)}>Start cooking</Btn>
        {r.meal === "dinner" && s.week[0]?.recipe !== r.id && <Btn icon="calendar" look="plain" onClick={async () => { if (await k.plan(s.week[0], r)) router.push("/kitchen"); }}>Make it tonight’s dinner</Btn>}
      </div>
      <div className="grid items-start gap-3.5 min-[1000px]:grid-cols-[300px_minmax(0,1fr)]">
        <div className="hidden min-[1000px]:block">{need}</div>
        <div className="flex min-w-0 flex-col gap-3.5">
          <section className="card-lights flex min-w-0 flex-col gap-3.5 !p-5">
            <div className="flex items-center gap-4 min-[700px]:gap-5">
              <Plate recipe={r} size={160} className="w-[104px] shrink-0 min-[700px]:w-[160px]" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <h2 className="text-balance text-[23px] font-bold leading-[1.15] tracking-[-0.5px] min-[700px]:text-[28px]">{r.title}</h2>
                <Facts r={r} small />
                <p className="text-[14px] font-medium text-ink-muted">Estimates for one plate, with {Math.round(r.satfat * 10) / 10} g saturated fat.</p>
                {r.pan && <Segmented className="w-full max-w-[220px]" label="How to cook it" value={pan ? "pan" : "combi"} onChange={(v) => router.replace(`/kitchen/recipe/${r.id}${v === "pan" ? "/pan" : ""}`)} options={[{ value: "combi", label: "Combi" }, { value: "pan", label: "Pan" }]} />}
              </div>
            </div>
            <Pills of={pillsOf(r, s.mine, pan)} />
            {!pan && line && <p className="text-[14px] font-medium text-ink-muted">{line}</p>}
            {!pan && own !== null && <Minutes r={r} now={own} own={r.cooker!.minutes!} />}
          </section>
          <div className="min-[1000px]:hidden">{need}</div>
          <section className="card min-w-0">
            <Heading>Steps</Heading>
            <ol className="grid gap-x-[22px] gap-y-4 py-3.5 min-[700px]:grid-cols-2">
              {steps.map((x, i) => (
                <li key={i} className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-track text-[14px] font-bold">{i + 1}</span>
                  <span><b className="block text-[16px]">{x.title}</b><span className="text-[14px] text-ink-muted">{x.kind === "set" ? `${x.points.join(". ")}.` : x.kind === "cook" ? [x.minutes == null ? null : `${own ?? x.minutes} minutes.`, ...x.points.map((t) => `${t}.`)].filter(Boolean).join(" ") : x.text}</span></span>
                </li>
              ))}
            </ol>
            <p className={cn("flex items-start gap-2 text-[14px] font-semibold", from.sure ? "text-ok" : "text-warn")}><Icon name={from.sure ? "check" : "book"} size={18} />{from.text}</p>
          </section>
        </div>
      </div>
    </div>
  );
}

/** The time that works in this kitchen. */
function Minutes({ r, now, own }: { r: Recipe; now: number; own: number }) {
  const k = useKitchen(), says = r.cooker!.range?.replace("-", " to ") ?? own;
  const to = (n: number) => void k.keep(r, n === own ? null : n);
  return (
    <div className={cn("flex items-center gap-1 rounded-[18px] py-1.5 pl-3.5 pr-1.5", GLASS)}>
      <p className="min-w-0 flex-1"><b className="block text-[15px]">{now === own ? `The recipe says ${says} minutes` : `Your time: ${now} minutes`}</b><span className="block text-[13px] text-ink-muted">{now === own ? "Change it if your cooker needs more or less" : `The recipe says ${says}`}</span></p>
      <RoundButton icon="minus" label="One minute less" disabled={now <= 3} onClick={() => to(now - 1)} />
      <span aria-live="polite" className="w-9 text-center text-[22px] font-bold tabular-nums">{now}</span>
      <RoundButton icon="plus" label="One minute more" onClick={() => to(now + 1)} />
    </div>
  );
}
