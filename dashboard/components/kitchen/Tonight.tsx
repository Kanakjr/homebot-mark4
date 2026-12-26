"use client";

import Link from "next/link";
import { Combi, Food, Pan, Plate } from "@/components/kitchen/Art";
import { Btn, Facts, GLASS, Heading, Pills, pillsOf, RecipeLink } from "@/components/kitchen/Parts";
import { Icon, type IconName } from "@/components/ui";
import { capital, cookMinutes, countdown, ideas, levelItem, short, steamLine, stepNow, weekday, type Recipe } from "@/lib/kitchen";
import { useKitchen, useSeconds } from "@/lib/kitchen-store";
import { cn } from "@/lib/utils";

export function Tonight() {
  const k = useKitchen(), s = k.state!, r = k.tonight;
  return (
    <div className="flex flex-col gap-3.5">
      {k.cooking && <OnTheStove r={k.cooking} />}
      {r && <Hero r={r} />}
      <div className="grid items-start gap-3.5 min-[1000px]:grid-cols-3">
        <section className="card min-w-0">
          <Heading>Or one of these</Heading>
          <div className="flex flex-col gap-2 pt-2">
            {ideas(k.book!, s.week, Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000)).map((x) => (
              <RecipeLink key={x.id} r={x} className="flex min-h-[58px] items-center gap-3">
                <Plate recipe={x} size={54} />
                <span className="min-w-0"><span className="line-clamp-2 text-[15px] font-bold leading-snug">{x.title}</span><span className="block text-[14px] text-ink-muted">{short(x)}</span></span>
              </RecipeLink>
            ))}
          </div>
        </section>
        <section className="card min-w-0">
          <Heading>The next days</Heading>
          <div className="grid grid-cols-4 gap-x-1 gap-y-[9px] pt-3">
            {s.week.map((d) => {
              const x = k.recipe(d.recipe);
              return x && <RecipeLink key={d.date} r={x} aria-label={`${weekday(d.date)}, ${x.title}`} className="flex flex-col items-center gap-1 text-[13px] font-semibold text-ink-muted"><Plate recipe={x} size={54} />{weekday(d.date, "short")}</RecipeLink>;
            })}
            <Link href="/kitchen/week" className="press flex flex-col items-center gap-1 text-[13px] font-semibold text-tint"><span className="flex h-[54px] w-[54px] items-center justify-center rounded-full bg-track"><Icon name="chevron" size={22} /></span>Plan</Link>
          </div>
        </section>
        {r && <Here r={r} />}
      </div>
    </div>
  );
}

function OnTheStove({ r }: { r: Recipe }) {
  const k = useKitchen(), c = k.state!.cook!, left = k.left();
  useSeconds(left !== null);
  return (
    <button type="button" onClick={() => k.follow(true)} className="card press flex w-full items-center gap-3.5 text-left">
      <Icon name="flame" size={26} className="text-warn" />
      <span className="min-w-0 flex-1"><span className="block text-[17px] font-bold">{r.title}</span><span className="block text-[14px] text-ink-muted">Step {c.step + 1} of {c.steps.length}: {stepNow(c).title}</span></span>
      {left !== null && <span className="text-[26px] font-bold tabular-nums">{countdown(left)}</span>}
      <Icon name="chevron" size={18} className="text-ink-muted" />
    </button>
  );
}

function Hero({ r }: { r: Recipe }) {
  const k = useKitchen(), s = k.state!, c = r.cooker, line = steamLine(c), m = cookMinutes(r, s.mine);
  return (
    <section className="card-lights min-w-0 !p-[18px] min-[700px]:!p-[22px]">
      <div className="flex flex-col gap-4 min-[1000px]:flex-row min-[1000px]:items-center min-[1000px]:gap-5">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-ink-muted">{r.serves === 1 ? "Tonight, one plate" : `Tonight, ${r.serves} plates: dinner and tomorrow’s lunch`}</p>
          <h2 className="text-balance pt-1.5 text-[27px] font-bold leading-[1.15] tracking-[-0.6px] min-[700px]:text-[32px]">{r.title}</h2>
          <div className="pt-2.5"><Facts r={r} /></div>
          <div className="pt-3"><Pills of={pillsOf(r, s.mine)} /></div>
          {line && <p className="pt-2.5 text-[14px] font-medium text-ink-muted">{line}</p>}
          <div className="flex flex-wrap gap-2.5 pt-3.5">
            <Btn icon="play" onClick={() => void k.start(r, false)}>Start cooking</Btn>
            <Btn icon="refresh" look="glass" onClick={() => void k.plan(s.week[0], null)}>Not this</Btn>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[420px] shrink-0 min-[1000px]:w-[42%]">
          {c ? <Combi className="block w-full" cooker={c} time={m === null ? undefined : countdown(m * 60)} /> : <Pan className="block w-full" recipe={r} />}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2.5 pt-3.5 min-[480px]:grid-cols-2 min-[1000px]:auto-cols-fr min-[1000px]:grid-flow-col min-[1000px]:grid-cols-none">
        {c?.level2 && <Level at="Level 2, top" what={c.level2} r={r} />}
        {c?.level1 && <Level at="Level 1, bottom" what={c.level1.replace("crisper ", "")} r={r} />}
        <More r={r} icon="list" a="Whole recipe" b="Every step" />
        {r.pan && <More r={r} pan icon="pan" a="No cooker?" b="Pan version" />}
      </div>
    </section>
  );
}
const PATCH = cn("flex min-h-[62px] min-w-0 items-center gap-2.5 rounded-[18px] px-3", GLASS);
const Two = ({ a, b }: { a: string; b: string }) => <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-ink-muted">{a}</span><span className="block truncate text-[15px] font-bold">{b}</span></span>;
const Level = ({ at, what, r }: { at: string; what: string; r: Recipe }) => (
  <div className={PATCH}>
    {what === "water" ? <span className="flex w-[38px] justify-center text-[#1b7fb5] dark:text-[#4FB3E8]"><Icon name="drop" size={26} /></span> : <Food item={levelItem(what, r)} size={38} />}
    <Two a={at} b={capital(what)} />
  </div>
);
const More = ({ r, pan, icon, a, b }: { r: Recipe; pan?: boolean; icon: IconName; a: string; b: string }) => (
  <RecipeLink r={r} pan={pan} className={PATCH}><Icon name={icon} size={24} /><Two a={a} b={b} /><Icon name="chevron" size={15} className="text-ink-muted" /></RecipeLink>
);

/** Whether tonight's things are at home. What is missing comes first. */
function Here({ r }: { r: Recipe }) {
  const k = useKitchen();
  const all = k.state!.groceries.filter((g) => r.ingredients.some((i) => i.item === g.item)), missing = all.filter((g) => !g.have);
  return (
    <section className="card min-w-0">
      <Heading>{missing.length ? "Is it all here?" : "It is all here"}</Heading>
      <div className="flex flex-col gap-1.5 pb-3 pt-2">
        {[...missing, ...all.filter((g) => g.have)].slice(0, 3).map((g) => (
          <button key={g.item} type="button" aria-pressed={g.have} aria-label={`${g.name} at home`} onClick={() => void k.have(g, !g.have)} className="press flex min-h-11 items-center gap-[11px] text-left">
            <Food item={g.item} size={36} />
            <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{g.name}</span><span className={cn("block text-[14px]", g.have ? "text-ink-muted" : "text-warn")}>{g.have ? (g.staple ? "In the cupboard" : "At home") : "Not at home"}</span></span>
            <Icon name={g.have ? "check" : "cart"} size={20} className={g.have ? "text-ok" : "text-warn"} />
          </button>
        ))}
      </div>
      <Link href="/kitchen/groceries" className="btn press w-full !font-bold"><Icon name="cart" size={18} />The list</Link>
    </section>
  );
}
