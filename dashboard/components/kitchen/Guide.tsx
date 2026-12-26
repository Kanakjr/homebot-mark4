"use client";

import { useRef, useState } from "react";
import { Combi, Fish, Food } from "@/components/kitchen/Art";
import { AskByVoice, Heading, Line } from "@/components/kitchen/Parts";
import { Icon, type IconName } from "@/components/ui";
import { range, settingCooker, usesSwitchUp, weekday, type CookerSetting, type Grocery } from "@/lib/kitchen";
import { useKitchen } from "@/lib/kitchen-store";
import { store } from "@/lib/store";
import { cn } from "@/lib/utils";

export function Groceries() {
  const all = useKitchen().state!.groceries;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="grid items-start gap-3.5 min-[1000px]:grid-cols-3">
        <Shop name="Instamart" sub="Vegetables and the rest" colour="#C2410C" items={all.filter((g) => g.shop === "rest" && !g.staple)} url="https://www.swiggy.com/instamart" />
        <div className="flex min-w-0 flex-col gap-3.5">
          <Shop name="Licious" sub="Chicken" colour="#B4232C" items={all.filter((g) => g.shop === "meat")} url="https://www.licious.in" />
          <Shop name="FreshToHome" sub="Fish, usually next day" colour="#0B7285" items={all.filter((g) => g.shop === "fish")} url="https://www.freshtohome.com" />
        </div>
        <section className="card min-w-0">
          <h2 className="text-[18px] font-bold">In the cupboard</h2>
          <p className="pb-3 text-[13px] font-medium text-ink-muted">Tap what has run out</p>
          {all.filter((g) => g.staple).map((g) => <Item key={g.item} g={g} />)}
        </section>
      </div>
      <AskByVoice says="“I already have onions.”" hint="You can say: what do I still need to buy, I have the fish" />
    </div>
  );
}

function Shop({ name, sub, colour, items, url }: { name: string; sub: string; colour: string; items: Grocery[]; url: string }) {
  const buy = items.filter((g) => !g.have);
  const copy = async () => {
    try {
      const copied = navigator.clipboard.writeText(buy.map((g) => `${g.name} ${g.amount}`).join("\n"));
      window.open(url, "_blank", "noopener,noreferrer"); // before waiting, or the browser takes it for a pop-up
      await copied;
      store.say(`The list for ${name} is copied`);
    } catch { store.say("This browser did not allow copying the list"); }
  };
  return (
    <section className="card min-w-0">
      <div className="flex items-center gap-2.5 pb-3">
        <span className="flex h-[38px] w-[38px] items-center justify-center rounded-[13px] text-white" style={{ background: colour }}><Icon name="bag" size={21} /></span>
        <div><h2 className="text-[18px] font-bold leading-tight">{name}</h2><p className="text-[13px] font-medium text-ink-muted">{sub}</p></div>
      </div>
      {[...buy, ...items.filter((g) => g.have)].map((g) => <Item key={g.item} g={g} />)}
      <button type="button" disabled={!buy.length} onClick={() => void copy()} className="btn press mt-3 w-full !font-bold"><Icon name={buy.length ? "external" : "check"} size={18} />{buy.length ? "Copy the list and open" : "Nothing to buy"}</button>
    </section>
  );
}

function Item({ g }: { g: Grocery }) {
  const k = useKitchen();
  const out = g.staple && !g.have;
  const days = g.days.length > 4 ? "Most days" : g.days.map((d) => weekday(d, "short")).join(", ");
  return (
    <>
      <Line />
      <button type="button" role="checkbox" aria-checked={g.have} aria-label={`${g.name}, ${g.amount}, at home`} onClick={() => void k.have(g, !g.have)} className="press flex min-h-[55px] w-full items-center gap-[11px] text-left">
        <span className={cn("flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-full", g.have ? "bg-ok text-white dark:text-[#101b3c]" : "border-2 border-current text-ink-muted")}>{g.have && <Icon name="check" size={15} />}</span>
        <Food item={g.item} size={38} />
        <span className="min-w-0 flex-1"><span className={cn("block truncate text-[15px] font-semibold", g.have && !g.staple && "line-through")}>{g.name}</span><span className={cn("block truncate text-[13px]", out ? "text-warn" : "text-ink-muted")}>{out ? "Run out" : days}</span></span>
        <span className="text-[14px] font-semibold text-ink-muted">{g.amount}</span>
      </button>
    </>
  );
}

export function FishGuide() {
  const fish = useKitchen().book!.fish;
  const grid = "grid grid-cols-[84px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 min-[700px]:grid-cols-[118px_112px_minmax(0,1fr)_52px_52px_130px] min-[700px]:gap-x-4 min-[1000px]:grid-cols-[118px_112px_minmax(0,1fr)_52px_52px_176px]";
  return (
    <div className="flex flex-col gap-3.5">
      <section className="card min-w-0">
        <div className={cn(grid, "pb-2 text-[14px] font-semibold text-ink-muted max-[699px]:!hidden")} aria-hidden="true">
          <span className="col-span-2">Per 100 g, raw</span><span>Omega-3 (EPA and DHA), mg</span><span /><span className="text-right">Protein</span><span>In short</span>
        </div>
        <ul>
          {fish.map((f) => (
            <li key={f.id}>
              <Line />
              <div className={cn(grid, "min-h-[62px] py-1.5")}>
                <Fish id={f.id} width={118} className="h-auto w-full max-[699px]:row-span-2" />
                <span className="min-w-0"><b className="block text-[17px] leading-tight">{f.name}</b><span className="block truncate text-[13px] text-ink-muted">{f.english}</span></span>
                <span className="h-5 overflow-hidden rounded-full bg-track max-[699px]:hidden"><span className={cn("block h-full rounded-full", f.omega3 >= 900 ? "bg-grad-now" : "bg-grad-bars")} style={{ width: `max(20px, ${(f.omega3 / 1100) * 100}%)` }} /></span>
                <span className="text-right text-[16px] font-bold">{f.omega3.toLocaleString()}<span className="text-[13px] font-medium text-ink-muted min-[700px]:sr-only"> mg omega-3</span></span>
                <span className="text-right text-[16px] font-semibold max-[699px]:hidden">{f.protein} g</span>
                <span className="text-[14px] font-medium text-ink-muted max-[699px]:col-span-2"><span className="min-[700px]:hidden">{f.protein} g protein. </span>{f.verdict}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <div className="grid gap-3.5 min-[1000px]:grid-cols-3">
        <Note warm a="Surmai once covers a week" b={"The usual target is 250 mg a day. 200\u00a0g of surmai gives about that for all seven."} />
        <Note a="Mercury: keep surmai weekly" b="Big hunting fish hold more, so ask for a smaller one. I found no Indian test figures." />
        <Note a="Good to know" b="June to mid-August is dear: fishing ban. Rawas, basa and tilapia have no omega-3 figure I trust." />
      </div>
    </div>
  );
}
const Note = ({ a, b, warm }: { a: string; b: string; warm?: boolean }) => <section className={warm ? "card-lights" : "card"}><h2 className="card-title pb-1">{a}</h2><p className="text-[15px] text-ink-muted">{b}</p></section>;

const REMEMBER: [IconName, string][] = [["clock", "The countdown starts after the steam, not at once"], ["close", "Never open the door while it steams"], ["pan", "Sear with the door open"], ["thermometer", "Chicken is done at 74\u00a0°C, fish at 63\u00a0°C"]];

export function CookerGuide() {
  const all = useKitchen().book!.settings;
  const [words, setWords] = useState("");
  const picture = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState<CookerSetting | null>(null);
  const shown = picked ?? all[0], found = all.filter((s) => `${s.name} ${s.function}`.toLowerCase().includes(words.trim().toLowerCase()));
  const grid = "grid grid-cols-[42px_minmax(0,1fr)_auto] items-center gap-x-3 min-[700px]:grid-cols-[42px_minmax(0,1fr)_66px_86px_62px_50px]";
  return (
    <div className="grid items-start gap-3.5 min-[1000px]:grid-cols-[minmax(0,1fr)_318px]">
      <section className="card min-w-0">
        <label className="flex h-[46px] items-center gap-2.5 rounded-full bg-track pl-4 pr-1 focus-within:outline focus-within:outline-2 focus-within:outline-tint">
          <Icon name="search" size={19} className="text-ink-muted" />
          <input value={words} onChange={(e) => setWords(e.target.value)} aria-label="Search settings" placeholder="Search settings" className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-muted" />
          {words && <button type="button" aria-label="Clear" onClick={() => setWords("")} className="press flex h-11 w-11 items-center justify-center text-ink-muted"><Icon name="close" size={18} /></button>}
        </label>
        <div className={cn(grid, "pb-1.5 pt-3 text-[13px] font-semibold text-ink-muted max-[699px]:!hidden")} aria-hidden="true"><span className="col-span-2 pl-[54px]">What and function</span><span>Temp</span><span>Minutes</span><span>Water</span><span>From</span></div>
        <ul className="max-[699px]:pt-2">
          {found.map((s) => {
            const temp = s.temp === null ? "Auto" : `${s.temp}\u00a0°C`, by = s.source === "ninja" ? "Ninja" : "Cooks", ok = s.source === "ninja" ? "text-ok" : "text-warn";
            return (
              <li key={s.name + s.function}>
                <Line />
                <button type="button" aria-pressed={s === shown} title="Show it on the cooker" onClick={() => { setPicked(s); picture.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }} className={cn(grid, "press min-h-[62px] w-full max-[699px]:py-1.5 rounded-[14px] text-left", s === shown && "bg-track")}>
                  <Food item={s.item} size={42} />
                  <span className="min-w-0"><b className="block text-[15px] leading-snug">{s.name}</b><span className={cn("block text-[14px] font-semibold", usesSwitchUp(s) ? "text-tint" : "text-warn")}>{s.function}</span></span>
                  <span className="text-[16px] font-bold max-[699px]:text-right">{temp}<span className="block text-[13px] font-medium text-ink-muted min-[700px]:hidden">{s.minutes === "Automatic" ? "Automatic" : `${range(s.minutes)} min`}<br />{s.water === "None" ? "No water" : s.water}, <span className={ok}>{by}</span></span></span>
                  <span className="text-[15px] font-semibold max-[699px]:hidden">{range(s.minutes)}</span>
                  <span className="text-[15px] max-[699px]:hidden">{s.water}</span>
                  <span className={cn("text-[14px] font-semibold max-[699px]:hidden", ok)}>{by}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {!found.length && <p className="py-[30px] text-center text-[15px] text-ink-muted">Nothing by that name. Ask HomeBot for it.</p>}
        <p className="pt-3 text-[14px] text-ink-muted">“Cooks” is other people’s timing. Ninja has no chart for Indian fish, so check early.</p>
      </section>
      <div className="flex min-w-0 flex-col gap-3 max-[999px]:order-first">
        <section ref={picture} className="scroll-m-4 rounded-[26px] bg-[linear-gradient(135deg,#22335f,#17244a)] p-3.5 pt-5"><Combi className="mx-auto block w-full max-w-[286px]" cooker={settingCooker(shown)} time={shown.minutes === "Automatic" ? "Auto" : `${shown.minutes.split("-")[0]}:00`} /></section>
        <Half a="Switch up" b="steam and heat" c="Combi Meals, Combi Crisp, Combi Bake, Rice/Pasta, Steam, Prove" className="bg-[#D3EAF8] text-[#0C3D5C] dark:bg-[rgba(79,179,232,.2)] dark:text-[#D3EAF8]" />
        <Half a="Switch down" b="dry heat" c="Grill, Air Fry, Bake, Reheat, Slow Cook, Sear/Sauté, Pizza, Toast" className="bg-[#FFE3C2] text-[#6B2E00] dark:bg-[rgba(242,153,74,.2)] dark:text-[#FFE3C2]" />
        <section className="card !p-4"><h2 className="pb-2.5 text-[16px] font-bold">Worth remembering</h2><ul className="flex flex-col gap-[11px]">{REMEMBER.map(([icon, t]) => <li key={t} className="flex items-center gap-[9px] text-[14px] font-medium"><Icon name={icon} size={20} className="text-tint" />{t}</li>)}</ul></section>
      </div>
    </div>
  );
}
const Half = ({ a, b, c, className }: { a: string; b: string; c: string; className: string }) => <section className={cn("rounded-[22px] px-4 py-[13px]", className)}><div className="flex items-center gap-2 pb-1"><Icon name="switches" size={20} /><h2 className="text-[16px] font-bold">{a}</h2><span className="ml-auto text-[13px] font-semibold">{b}</span></div><p className="text-[14px] font-medium">{c}</p></section>;
