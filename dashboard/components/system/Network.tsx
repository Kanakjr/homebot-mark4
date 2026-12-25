"use client";

import { useState } from "react";
import { ChartHead, LineChart, useScrub } from "@/components/Charts";
import { Quiet } from "@/components/kit";
import { Icon, Segmented, type IconName } from "@/components/ui";
import { hourText } from "@/lib/clock";
import { RANGES, type Range } from "@/lib/history";
import { useAsk } from "@/lib/hooks/useAsk";
import { linkText, speedText, trafficLines, type Client, type NetworkReport } from "@/lib/system";
import { cn } from "@/lib/utils";
import { Tile, TILES } from "./parts";

const DOWN: [string, string] = ["#2c8cf0", "#7a5cff"];
const UP: [string, string] = ["#1fb89a", "#1fb89a"];

export function NetworkTab() {
  const [range, setRange] = useState<Range>("day");
  const { data: r, failed, reload } = useAsk<NetworkReport>(`/api/network?hours=${{ day: 24, week: 168, month: 720 }[range]}`, 30);
  const [last, setLast] = useState<NetworkReport | null>(null);
  if (r && r !== last) setLast(r);
  const now = r ?? last; // another range keeps the devices on the page
  if (!now) return <section className="card flex min-h-[300px] flex-1 flex-col justify-center"><Quiet failed={Boolean(failed)} retry={reload}>{failed ? "The network didn’t answer." : undefined}</Quiet></section>;
  if (now.stale && !now.clients.length) return <section className="card flex min-h-[300px] flex-1 flex-col justify-center"><Quiet>No word from the router yet. This page fills when HomeBot can read it.</Quiet></section>;
  const here = now.clients.filter((c) => c.state === "home").sort((a, b) => b.down_kbps + b.up_kbps - a.down_kbps - a.up_kbps || a.friendly_name.localeCompare(b.friendly_name));
  const down = here.reduce((s, c) => s + c.down_kbps, 0);
  const up = here.reduce((s, c) => s + c.up_kbps, 0);
  const busy = here[0] && here[0].down_kbps + here[0].up_kbps >= 1 ? here[0] : null;
  const nodes = now.mesh_nodes;
  const lost = nodes.filter((n) => n.state !== "home");
  const split = (kb: number) => speedText(kb).split(" ");
  return (
    <>
      <div className={TILES}>
        <Tile name="Download now" value={split(down)[0]} unit={split(down)[1]} note={busy ? `Most by ${busy.friendly_name}` : "All quiet"} />
        <Tile name="Upload now" value={split(up)[0]} unit={split(up)[1]} note="All devices together" />
        <Tile name="Connected" value={String(here.length)} unit={here.length === 1 ? "device" : "devices"} note={`${here.filter((c) => c.connection_type === "wired").length} by cable`} />
        {nodes.length > 0 && <Tile name="Routers" value={`${nodes.length - lost.length}`} unit={`of ${nodes.length}`} note={lost.length ? `${lost[0].friendly_name} is offline` : nodes.map((n) => n.friendly_name).join(", ")} warn={lost.length > 0} />}
      </div>
      <section className="card flex min-h-[340px] shrink-0 flex-col gap-3.5 !p-[22px]">
        {r ? <Traffic r={r} range={range} onRange={setRange} /> : <Quiet failed={Boolean(failed)} retry={reload} />}
      </section>
      <section className="card">
        <h2 className="card-title">Devices</h2>
        <ul className="mt-1 grid gap-x-7 min-[1000px]:grid-cols-2 min-[1700px]:grid-cols-3">{here.map((c) => <Row key={c.entity_id} c={c} />)}</ul>
      </section>
    </>
  );
}

const iconOf = (c: Client): IconName => {
  const n = c.friendly_name.toLowerCase();
  return /phone|pixel|galaxy|oneplus|ipad|tab/.test(n) ? "phone" : /cam/.test(n) ? "video" : /tv|chromecast|shield/.test(n) ? "display" : /echo|alexa|speaker|sonos/.test(n) ? "speaker" : /xbox|playstation|switch/.test(n) ? "gamepad" : /bulb|lamp|light/.test(n) ? "light" : /plug|tapo/.test(n) ? "plug" : /printer|bambu/.test(n) ? "printer" : /mac|pc|laptop|server|mini|desktop/.test(n) ? "devices" : "wifi";
};
const Row = ({ c }: { c: Client }) => {
  const quiet = c.down_kbps + c.up_kbps < 1;
  return (
    <li className="flex min-h-[56px] items-center gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-track text-tint"><Icon name={iconOf(c)} size={19} /></span>
      <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{c.friendly_name}</span><span className="block truncate text-[14px] text-ink-muted">{linkText(c.connection_type)}{c.ip && `, ${c.ip}`}</span></span>
      <span className={cn("shrink-0 text-right text-[14px] tabular-nums", quiet ? "text-ink-muted" : "font-semibold")}>{quiet ? "Quiet" : <><span className="block">{speedText(c.down_kbps)} down</span><span className="block font-normal text-ink-muted">{speedText(c.up_kbps)} up</span></>}</span>
    </li>
  );
};

function Traffic({ r, range, onRange }: { r: NetworkReport; range: Range; onRange: (r: Range) => void }) {
  const { share, on, clear } = useScrub();
  const n = { day: 48, week: 56, month: 60 }[range];
  const t = trafficLines(r.bandwidth_history, { day: 24, week: 168, month: 720 }[range], n);
  const all = [...t.down, ...t.up].filter((x): x is number => x !== null);
  const high = Math.max(1, ...all);
  const i = share === null ? null : Math.floor(share * n);
  const known = t.down.filter((x): x is number => x !== null);
  const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  const shown = i === null ? mean : t.down[i];
  const [value, unit] = shown === null ? ["–", ""] : speedText(shown).split(" ");
  const when = i === null ? null : t.at(i);
  const period = { day: "in the last 24 hours", week: "in the last 7 days", month: "in the last 30 days" }[range];
  return (
    <>
      <ChartHead
        value={value}
        unit={i === null ? `${unit} on average ${period}` : `${unit} down`}
        below={when ? `${range === "day" ? "" : `${when.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}, `}${hourText(when)}${t.up[i!] !== null ? `, ${speedText(t.up[i!]!)} up` : ""}` : all.length ? `Busiest at ${speedText(high)}` : "Nothing was recorded in this time"}
        right={<Segmented className="w-full min-[700px]:w-[220px]" label="Time" value={range} onChange={(v) => { clear(); onRange(v); }} options={RANGES} />}
      />
      <div role="img" aria-label={`Internet traffic ${period}`} className="relative min-h-[170px] flex-1 touch-pan-y" {...on}>
        <LineChart id="down" values={t.down} low={0} high={high * 1.05} colours={DOWN} area={DOWN[0]} />
        <LineChart id="up" values={t.up} low={0} high={high * 1.05} colours={UP} width={2} />
        {i !== null && <span className="absolute inset-y-0 w-px bg-ink-muted/60" style={{ left: `${((i + 0.5) / n) * 100}%` }} />}
      </div>
      <div className="flex items-center justify-between text-[14px] text-ink-muted">
        <span>{{ day: "24 hours ago", week: "7 days ago", month: "30 days ago" }[range]}</span>
        <span className="flex gap-4">{([["Down", DOWN[0]], ["Up", UP[0]]] as const).map(([name, c]) => <span key={name} className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full" style={{ background: c }} />{name}</span>)}</span>
        <span>Now</span>
      </div>
    </>
  );
}
