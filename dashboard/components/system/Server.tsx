"use client";

import { useState } from "react";
import { Quiet } from "@/components/kit";
import { Icon } from "@/components/ui";
import { useAsk } from "@/lib/hooks/useAsk";
import { ago, containerWords, copies, healthOf, plainName, serviceText, sortContainers, type Backups, type Container, type Route } from "@/lib/system";
import { cn } from "@/lib/utils";
import { Dot, Tile, TILES } from "./parts";

export function ServerTab() {
  const c = useAsk<{ containers: Container[] }>("/api/server/containers", 20);
  const t = useAsk<{ routes: Route[]; domain?: string }>("/api/server/tunnel", 300);
  const b = useAsk<Backups>("/api/server/backups", 300);
  const [off, setOff] = useState(false);
  const list = sortContainers(c.data?.containers ?? []);
  const on = list.filter((x) => healthOf(x) !== "off");
  const stopped = list.filter((x) => healthOf(x) === "off");
  const bad = list.filter((x) => healthOf(x) === "bad").length;
  const kept = b.data ? copies(b.data) : [];
  const late = kept.filter((x) => x.late);
  const routes = t.data?.routes ?? [];
  const tunnel = list.find((x) => /cloudflared/.test(x.name + x.image));
  const newest = kept.reduce<number | null>((n, x) => (x.at !== null && x.at > (n ?? 0) ? x.at : n), null);
  return (
    <>
      <div className={TILES}>
        <Tile name="Containers" value={c.data ? String(on.length) : "–"} unit="running" note={bad ? `${bad} in trouble` : !c.data ? (c.failed ? "No answer" : "Looking") : stopped.length ? `${stopped.length} stopped` : "All of them"} warn={bad > 0} />
        <Tile name="Tunnel" value={t.data ? String(routes.length) : "–"} unit={routes.length === 1 ? "address" : "addresses"} note={tunnel ? (healthOf(tunnel) === "ok" ? "Connected" : "The tunnel is down") : t.data && !routes.length ? "Not set up" : "Reachable from outside"} warn={tunnel !== undefined && healthOf(tunnel) !== "ok"} />
        <Tile name="Last backup" value={!b.data ? "–" : newest === null ? "None" : ago(newest).replace(/ ago$/, "").replace("An hour", "1 hour")} unit={newest ? "ago" : ""} note={late.length ? `${late.length === kept.length ? "All" : late.length} of ${kept.length} late` : kept.length ? "All on time" : b.data ? "Not set up" : "Looking"} warn={late.length > 0} />
      </div>
      <div className="flex items-start gap-3.5 max-[1150px]:flex-col">
        <section className="card w-full min-w-0 flex-[1.35]">
          <h2 className="card-title">Containers</h2>
          {!c.data ? <Quiet failed={Boolean(c.failed)} retry={c.reload} /> : !list.length ? <Quiet>No containers on this server.</Quiet> : (
            <>
              <ul className="mt-1 grid gap-x-7 min-[700px]:grid-cols-2">{on.map((x) => <Row key={x.name} x={x} />)}</ul>
              {stopped.length > 0 && <button type="button" aria-expanded={off} onClick={() => setOff(!off)} className="press flex min-h-11 items-center gap-1.5 text-[14px] font-bold text-tint">{off ? "Hide" : "Show"} {stopped.length} stopped</button>}
              {off && <ul className="grid gap-x-7 min-[700px]:grid-cols-2">{stopped.map((x) => <Row key={x.name} x={x} />)}</ul>}
            </>
          )}
        </section>
        <div className="flex w-full min-w-0 flex-1 flex-col gap-3.5">
          <section className="card">
            <h2 className="card-title">Backups</h2>
            {!b.data ? <Quiet failed={Boolean(b.failed)} retry={b.reload} /> : !kept.length ? <Quiet>No backups are set up.</Quiet> : (
              <ul className="mt-1">
                {kept.map((x) => (
                  <li key={x.id} className="flex min-h-[56px] items-center gap-3">
                    <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] bg-track", x.late ? "text-warn" : "text-ok")}><Icon name={x.late ? "warning" : "check"} size={20} /></span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{x.name}</span><span className={cn("block truncate text-[14px]", x.late ? "font-semibold text-warn" : "text-ink-muted")}>{ago(x.at)}{x.late ? ", late" : ""}</span></span>
                    <span className="shrink-0 text-[15px] tabular-nums text-ink-muted">{x.size}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card min-w-0">
            <h2 className="card-title">Tunnel</h2>
            {!t.data ? <Quiet failed={Boolean(t.failed)} retry={t.reload} /> : !routes.length ? <Quiet>No addresses are open to the internet.</Quiet> : (
              <ul className="scrollbar-hide -mr-2 mt-1 max-h-[420px] overflow-y-auto pr-2" tabIndex={0} aria-label="Addresses">
                {routes.map((r) => (
                  <li key={r.hostname}>
                    <a href={`https://${r.hostname}`} target="_blank" rel="noreferrer" className="press flex min-h-12 items-center gap-3 text-[15px]">
                      <span className="min-w-0 flex-1 truncate font-semibold">{r.hostname}</span>
                      <span className="max-w-[45%] shrink-0 truncate text-[14px] text-ink-muted">{serviceText(r.service)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
const Row = ({ x }: { x: Container }) => {
  const h = healthOf(x);
  return (
    <li className="flex min-h-12 items-center gap-3">
      <Dot tone={h} />
      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold" title={x.image}>{plainName(x.name)}</span>
      <span className={cn("shrink-0 text-[14px] tabular-nums", h === "bad" ? "font-semibold text-danger" : "text-ink-muted")}>{containerWords(x)}</span>
    </li>
  );
};
