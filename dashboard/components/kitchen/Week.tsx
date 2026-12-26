"use client";

import Link from "next/link";
import { useState } from "react";
import { Food, Plate } from "@/components/kitchen/Art";
import { AskByVoice, Heading, RecipeLink } from "@/components/kitchen/Parts";
import { useMedia } from "@/components/kit";
import { Modal, Popover } from "@/components/Popup";
import { Icon, type IconName } from "@/components/ui";
import { andList, dayOf, weekday, type PlannedDay, type Recipe } from "@/lib/kitchen";
import { useKitchen } from "@/lib/kitchen-store";
import { cn } from "@/lib/utils";

type Dinner = { day: PlannedDay; recipe: Recipe };

export function Week() {
  const k = useKitchen();
  const days = k.state!.week.flatMap((day) => { const recipe = k.recipe(day.recipe); return recipe ? [{ day, recipe }] : []; });
  const of = (kind: string) => days.filter((d) => d.recipe.kind === kind);
  const names = (list: Dinner[]) => andList(list.map((d) => weekday(d.day.date)));
  const fish = of("fish"), veg = of("veg"), more = days.filter((d) => d.recipe.serves > 1);
  return (
    <div className="flex flex-col gap-3.5">
      <div className="grid grid-cols-2 gap-[9px] min-[700px]:grid-cols-4 min-[1000px]:grid-cols-7">
        {days.map((d, i) => <DayCard key={d.day.date} at={i} dinner={d} days={days} />)}
      </div>
      <div className="grid gap-3.5 min-[1000px]:grid-cols-3">
        <section className="card min-w-0">
          <Heading right="grams, estimated">Protein a plate</Heading>
          <ul className="flex h-[210px] items-end gap-3 pt-2">
            {days.map((d, i) => (
              <li key={d.day.date} className="flex flex-1 flex-col items-center gap-[5px]">
                <span className="text-[14px] font-semibold">{Math.floor(d.recipe.protein)}</span>
                <span className={cn("w-full rounded-[9px]", i ? "bg-grad-bars" : "bg-grad-now")} style={{ height: Math.max(8, (d.recipe.protein / 60) * 150) }} />
                <span className="text-[13px] font-semibold text-ink-muted"><span aria-hidden="true">{weekday(d.day.date, "narrow")}</span><span className="sr-only">{weekday(d.day.date)}</span></span>
              </li>
            ))}
          </ul>
        </section>
        <section className="card flex min-w-0 flex-col gap-3.5">
          <Heading>What is in it</Heading>
          <Rule icon="fish" tint="text-[#2C70E0] dark:text-[#96b8f0]" a={fish.length === 1 ? "One fish day" : `${fish.length} fish days`} b={fish.length ? names(fish) : "Two a week is the plan"} />
          <Rule icon="leaf" tint="text-[#3C8B4A] dark:text-[#9ec5a5]" a={veg.length === 0 ? "No day without meat" : veg.length === 1 ? "One day without meat" : `${veg.length} days without meat`} b={veg.length ? names(veg) : "One a week is the plan"} />
          <Rule icon="lunch" tint="text-[#C96A1E] dark:text-[#e4b58f]" a="Leftovers for lunch" b={more.length ? `After ${more.length} of 7 dinners` : "None this week"} />
        </section>
        <section className="card flex min-w-0 flex-col gap-4">
          <Heading right={k.toBuy.length === 1 ? "1 item" : `${k.toBuy.length} items`}>Still to buy</Heading>
          <div className="grid min-h-[108px] flex-1 grid-cols-5 content-start justify-items-center gap-y-3">{k.toBuy.slice(0, 10).map((g) => <Food key={g.item} item={g.item} size={48} />)}</div>
          <Link href="/kitchen/groceries" className="btn press w-full !font-bold"><Icon name="cart" size={18} />Check the list</Link>
        </section>
      </div>
      <AskByVoice says="“What are we eating this week?”" hint="You can say: what’s for dinner tonight, how do I make the khichdi, what do I still need to buy" />
    </div>
  );
}

const Rule = ({ icon, tint, a, b }: { icon: IconName; tint: string; a: string; b: string }) => (
  <div className="flex items-center gap-[11px]">
    <span className={cn("flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-track", tint)}><Icon name={icon} size={20} /></span>
    <span className="min-w-0"><span className="block text-[15px] font-semibold">{a}</span><span className="block text-[14px] text-ink-muted">{b}</span></span>
  </div>
);

const DRAG = "text/x-homebot-day";
/** One dinner. Drag it onto another day and the two change places; the dots do the same without dragging. */
function DayCard({ dinner: { day, recipe: r }, days, at }: { dinner: Dinner; days: Dinner[]; at: number }) {
  const k = useKitchen(), first = at === 0;
  const [over, setOver] = useState(false);
  return (
    <div
      className={cn("relative min-w-0 rounded-[26px]", over && "outline outline-[3px] outline-tint")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const from = days.find((d) => d.day.date === e.dataTransfer.getData(DRAG));
        if (from) void k.swap(from.day, day);
      }}
    >
      <RecipeLink
        r={r}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.clearData();
          e.dataTransfer.setData(DRAG, day.date);
          e.dataTransfer.effectAllowed = "move";
          const plate = e.currentTarget.querySelector("svg");
          if (plate) e.dataTransfer.setDragImage(plate, 52, 52);
        }}
        aria-label={`${weekday(day.date)}, ${r.title}, ${r.minutes} minutes, ${r.cooker ? "Combi" : "Pan"}`}
        className={cn("flex h-[312px] flex-col items-center !px-2 !py-2.5 text-center", first ? "card-lights" : "card")}
      >
        <span className="text-[14px] font-semibold text-ink-muted">{weekday(day.date, "short")}</span>
        <span className="pb-2 text-[24px] font-bold leading-[1.2]">{dayOf(day.date).getDate()}</span>
        <Plate recipe={r} size={104} className="h-auto w-[92%] max-w-[104px] shrink-0" />
        <span className="line-clamp-4 min-h-[74px] pt-3 text-[15px] font-bold leading-[1.2]">{r.title}</span>
        <span className="pt-1 text-[14px] font-medium text-ink-muted">{r.minutes} min</span>
        <span className="mt-auto flex items-center gap-1.5 text-[13px] font-semibold text-ink-muted"><Icon name={r.cooker ? "oven" : "pan"} size={16} />{r.cooker ? "Combi" : "Pan"}</span>
      </RecipeLink>
      <Change day={day} r={r} days={days} at={at} />
    </div>
  );
}

function Change({ day, r, days, at }: { day: PlannedDay; r: Recipe; days: Dinner[]; at: number }) {
  const small = useMedia("(max-width: 699px)", false), wide = useMedia("(min-width: 1000px)", true);
  const [open, setOpen] = useState(false);
  const name = weekday(day.date);
  const dots = (press: () => void, on: boolean) => <button type="button" aria-label={`Change ${name}`} aria-expanded={on} onClick={press} className={cn("press flex h-11 w-[38px] items-center justify-center", at === 0 ? "text-lights-muted" : "text-ink-muted")}><Icon name="dots" size={20} /></button>;
  if (small) return <div className="absolute right-0 top-0">{dots(() => setOpen(true), open)}{open && <Modal label={`Change ${name}`} onClose={() => setOpen(false)} className="popover w-full max-w-[420px] p-[18px]"><Choices day={day} r={r} days={days} close={() => setOpen(false)} /></Modal>}</div>;
  return (
    <div className="absolute right-0 top-0">
      <Popover right={wide ? at > 1 : at % 4 > 1} className="!mt-0 max-h-[420px] overflow-y-auto text-left" button={dots}>{(close) => <Choices day={day} r={r} days={days} close={close} />}</Popover>
    </div>
  );
}

function Choices({ day, r, days, close }: { day: PlannedDay; r: Recipe; days: Dinner[]; close: () => void }) {
  const k = useKitchen();
  const [part, setPart] = useState<"swap" | "other" | null>(null);
  const row = "press flex min-h-11 w-full items-center gap-2.5 text-left text-[15px] font-semibold";
  const act = (what: () => unknown) => () => { close(); void what(); };
  if (part === null)
    return (
      <>
        <h3 className="card-title pb-1">{weekday(day.date)}</h3>
        <button type="button" className={row} onClick={act(() => k.plan(day, null))}><Icon name="refresh" size={19} />{({ fish: "Another fish", veg: "Another without meat" } as Record<string, string>)[r.kind] ?? "Another chicken dish"}</button>
        <button type="button" className={row} onClick={() => setPart("swap")}><Icon name="repeat" size={19} />Swap with<Icon name="chevron" size={15} className="ml-auto text-ink-muted" /></button>
        <button type="button" className={row} onClick={() => setPart("other")}><Icon name="list" size={19} />Something else<Icon name="chevron" size={15} className="ml-auto text-ink-muted" /></button>
      </>
    );
  return (
    <>
      <button type="button" autoFocus className={cn(row, "card-title")} onClick={() => setPart(null)}><Icon name="back" size={18} />{part === "swap" ? "Swap with" : "Something else"}</button>
      {part === "swap"
        ? days.filter((d) => d.day.date !== day.date).map((d) => <button key={d.day.date} type="button" className={row} onClick={act(() => k.swap(day, d.day))}><Plate recipe={d.recipe} size={34} /><span className="min-w-0 truncate">{weekday(d.day.date)}: {d.recipe.title}</span></button>)
        : k.book!.recipes.filter((x) => x.meal === "dinner" && x.id !== r.id).map((x) => <button key={x.id} type="button" className={row} onClick={act(() => k.plan(day, x))}><Plate recipe={x} size={34} /><span className="min-w-0 truncate">{x.title}</span></button>)}
    </>
  );
}
