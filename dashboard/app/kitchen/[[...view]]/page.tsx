"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Quiet, useMedia } from "@/components/kit";
import { CookerGuide, FishGuide, Groceries } from "@/components/kitchen/Guide";
import { Choices } from "@/components/kitchen/Parts";
import { RecipeView, Recipes } from "@/components/kitchen/Recipes";
import { Tonight } from "@/components/kitchen/Tonight";
import { Week } from "@/components/kitchen/Week";
import { clockText, useNow } from "@/lib/clock";
import { dayOf } from "@/lib/kitchen";
import { useKitchen } from "@/lib/kitchen-store";

const TABS = [["tonight", "Tonight", "Kitchen"], ["week", "Week", "The week"], ["recipes", "Recipes", "Recipes"], ["groceries", "Groceries", "Groceries"], ["fish", "Fish", "Fish"], ["cooker", "Cooker", "Cooker"]] as const;
type Tab = (typeof TABS)[number][0];

/** What to cook, how to set the cooker, and what to buy. */
export default function KitchenPage() {
  const [at = "tonight", id, way] = (useParams().view as string[] | undefined) ?? [];
  const router = useRouter(), k = useKitchen(), now = useNow();
  const known = TABS.find(([t]) => t === at), ready = !!k.book && !!k.state;
  const open = at === "recipe" ? k.recipe(id) : null;
  const path = at === "tonight" ? "/kitchen" : `/kitchen/${at}`;
  useEffect(() => { void k.load(); }, [k]);
  useEffect(() => { if (known) k.tab = path; }, [k, known, path]);
  useEffect(() => { if (!known && !open && (at !== "recipe" || ready)) router.replace("/kitchen"); }, [known, open, at, ready, router]);

  const eat = (minutes?: number) => (now && minutes ? `Start now and you eat at ${clockText(new Date(now.getTime() + minutes * 60_000))}` : "");
  const touch = useMedia("(pointer: coarse)", false);
  const last = k.state?.week.at(-1);
  const sub: Record<string, string> = {
    recipe: eat(open?.minutes),
    tonight: eat(k.tonight?.minutes),
    week: last ? `Until ${dayOf(last.date).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}. ${touch ? "The dots change a day" : "Drag a plate to move it"}` : "",
    recipes: k.book ? `${k.book.recipes.length} dishes, for the cooker and the pan` : "",
    groceries: "For the next seven days, sorted by shop",
    fish: "What each one gives you, from India’s food tables",
    cooker: "The right setting for anything",
  };
  const tab = (known?.[0] ?? TABS.find(([t]) => k.tab.endsWith(`/${t}`))?.[0] ?? "tonight") as Tab;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-2.5 min-[1000px]:flex-row min-[1000px]:items-center min-[1000px]:justify-between">
        <div className="min-h-[56px] min-w-0"><h1 className="text-[32px] font-bold leading-[1.1] tracking-[-0.5px]">{open ? "Recipe" : (known?.[2] ?? "Kitchen")}</h1><p className="truncate text-[15px] text-ink-muted">{sub[at]}&nbsp;</p></div>
        <Choices className="min-[1000px]:w-[560px] min-[1000px]:shrink-0" label="Part of the kitchen" value={tab} onChange={(t: Tab) => router.push(t === "tonight" ? "/kitchen" : `/kitchen/${t}`)} options={TABS.map(([value, label]) => ({ value, label }))} />
      </div>
      {!ready ? <div className="card"><Quiet>{k.problem ?? undefined}</Quiet></div>
        : open ? <RecipeView key={open.id} r={open} pan={way === "pan" && !!open.pan} />
        : at === "week" ? <Week /> : at === "recipes" ? <Recipes /> : at === "groceries" ? <Groceries /> : at === "fish" ? <FishGuide /> : at === "cooker" ? <CookerGuide /> : <Tonight />}
    </div>
  );
}
