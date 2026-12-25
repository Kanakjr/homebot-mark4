"use client";

import Link from "next/link";
import { useState } from "react";
import { StatusRow } from "@/components/kit";
import { Icon, type IconName } from "@/components/ui";
import { homeCheckView } from "@/lib/home-check";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const MORE: { href: string; name: string; icon: IconName; part?: string }[] = [
  { href: "/chat", name: "Chat", icon: "chat" },
  { href: "/memory", name: "Memory", icon: "memory" },
  { href: "/skills", name: "Skills", icon: "book" },
  { href: "/media", name: "Downloads", icon: "download", part: "downloads" },
];

export function DevicesTab() {
  const home = useStore();
  const has = home.known!;
  const name = (id: string, plain: string) => (home.entities[id]?.attributes?.friendly_name as string | undefined) ?? plain;
  const on = (id: string | null | undefined) => { const s = id ? home.entities[id]?.state : undefined; return !s || s === "unavailable" || s === "unknown" ? "No answer" : s === "on" ? "On" : "Off"; };
  const rows: { icon: IconName; name: string; value: string }[] = has.lamps.map((l) => {
    const s = home.state(l);
    return { icon: "light" as const, name: `${l.name} lamp`, value: !s ? "No answer" : !s.on ? "Off" : l.dims ? `${s.percent}%` : "On" };
  });
  if (has.purifier) rows.push({ icon: "air", name: "Air purifier", value: on(has.purifier) });
  if (home.has("printer")) rows.push({ icon: "printer", name: "3D printer", value: home.printerText });
  if (has.sensors.door) rows.push({ icon: "door", name: "Door", value: home.doorText });
  if (has.sensors.motion) rows.push({ icon: "walk", name: name(has.sensors.motion, "Motion sensor"), value: on(has.sensors.motion) === "No answer" ? "No reading" : "Working" });
  if (has.sensors.temperature) rows.push({ icon: "thermometer", name: "Room sensor", value: home.roomSensorText });
  for (const p of has.plugs) { const w = home.watts(p.entity_id); rows.push({ icon: "plug", name: `${p.name} plug`, value: w === null ? on(p.entity_id) : `${Math.round(w)} W${p.protected ? ", locked on" : ""}` }); }
  if (home.has("monitor")) rows.push({ icon: "display", name: "Monitor", value: home.monitorText });
  return (
    <>
      <Attention />
      <section className="card grid gap-x-7 gap-y-1.5 min-[1000px]:grid-cols-2 min-[1700px]:grid-cols-3">
        {rows.length ? rows.map((r) => <StatusRow key={r.name} icon={r.icon} name={r.name} value={r.value} warn={/^No (answer|reading)|^Offline, check/.test(r.value)} />) : <StatusRow icon="home" name="No devices yet" value="Set them up in HomeBot" />}
      </section>
      <nav aria-label="More" className="grid shrink-0 grid-cols-2 gap-3.5 min-[1000px]:auto-cols-fr min-[1000px]:grid-flow-col min-[1000px]:grid-cols-none">
        {MORE.filter((m) => !m.part || home.has(m.part)).map((m) => (
          <Link key={m.href} href={m.href} className="card press flex items-center gap-3 !py-3.5 text-[15px] font-semibold"><span className="text-tint"><Icon name={m.icon} size={21} /></span><span className="truncate">{m.name}</span><Icon name="chevron" size={15} className="ml-auto shrink-0 text-ink-muted" /></Link>
        ))}
      </nav>
    </>
  );
}

/** What HomeBot's own check found, worst first. Each opens to say what it means and what to do. */
function Attention() {
  const { homeCheck: report } = useStore();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (!report || report.wanted === false) return null;
  const v = homeCheckView(report, all);
  if (v.kind === "calm") return <section className="card flex items-center gap-3 text-[15px] font-semibold"><span className={report.state === "ok" ? "text-ok" : "text-ink-muted"}><Icon name={report.state === "ok" ? "check" : "warning"} size={22} /></span>{v.text}</section>;
  return (
    <section className="card">
      <h2 className="card-title flex items-baseline justify-between gap-3">Needs attention<span className="text-[14px] font-medium text-ink-muted">{report.findings.length} {report.findings.length === 1 ? "thing" : "things"}</span></h2>
      <ul className="mt-1.5 grid gap-x-7 min-[1000px]:grid-cols-2">
        {v.findings.map((f) => (
          <li key={f.id} className="min-w-0">
            <button type="button" aria-expanded={open === f.id} onClick={() => setOpen(open === f.id ? null : f.id)} className="press flex min-h-[52px] w-full items-center gap-3 py-1.5 text-left">
              <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-track", f.level > 1 ? "text-danger" : "text-warn")}><Icon name="warning" size={20} /></span>
              <span className="min-w-0"><span className="block text-[15px] font-semibold leading-snug">{f.title}</span><span className={cn("block text-[14px] leading-snug text-ink-muted", open !== f.id && "truncate")}>{f.meaning}</span></span>
            </button>
            {open === f.id && f.step && <p className="mb-2 ml-[52px] select-text break-words rounded-xl bg-track px-3 py-2 text-[14px]">{f.step}</p>}
          </li>
        ))}
      </ul>
      {(v.hidden > 0 || all) && <button type="button" onClick={() => setAll(!all)} className="press min-h-11 text-[14px] font-bold text-tint">{all ? "Show fewer" : `Show ${v.hidden} more`}</button>}
    </section>
  );
}
