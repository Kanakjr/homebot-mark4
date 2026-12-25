"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CameraStills, CameraTag } from "@/components/HomeCards";
import { LiveCamera } from "@/components/LiveCamera";
import { Modal } from "@/components/Popup";
import { PageTitle, useDark, useWide } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { clockText } from "@/lib/clock";
import { useAsk } from "@/lib/hooks/useAsk";
import { colourName, lengthOf, printDay, printFacts, type PastPrint, type Tray } from "@/lib/printer";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const pictureOf = (p: PastPrint | undefined) => (p?.picture ? `/api/printer/prints/${encodeURIComponent(p.id)}/picture.png` : null);

export default function PrinterPage() {
  const home = useStore();
  const wide = useWide();
  const r = home.printer;
  const [recent, setRecent] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const { data, reload } = useAsk<{ current: string | null; prints: PastPrint[] }>("/api/printer/prints", waiting ? 8 : 60);
  const prints = data?.prints ?? [];
  const shown = r.printing ? prints.find((p) => p.id === data?.current) : prints[0];
  // The picture of a new job arrives a little after the job does.
  const late = r.printing && data !== null && !shown?.picture;
  useEffect(() => setWaiting(late), [late]);
  useEffect(() => void reload(), [r.job, r.printing, reload]);

  const rooms = home.known!.cameras.filter((c) => c.kind === "room");
  const own = home.known!.cameras.find((c) => c.kind === "printer");
  const cams = [rooms[0] && <LiveCamera key="room" camera={rooms[0]} className="min-h-0 flex-1" />, own && <PrinterCam key="own" id={own.entity_id} />].filter(Boolean);
  const open = () => setRecent(true);
  const hero = <Hero print={shown} onRecent={prints.length ? open : undefined} />;
  return (
    <div className={cn("flex flex-col gap-3.5", wide && "h-full min-h-[720px]")}>
      <PageTitle>Printer</PageTitle>
      {wide ? (
        <>
          <div className="flex min-h-0 flex-1 gap-3.5">
            {hero}
            {cams.length > 0 && <div className="flex w-[356px] shrink-0 flex-col gap-3.5">{cams}</div>}
          </div>
          <div className="flex h-[192px] shrink-0 gap-3.5">
            <Spools />
            {r.printing ? <><Heat /><Controls /></> : prints.length > 0 && <Strip prints={prints.slice(0, 3)} onOpen={open} />}
          </div>
        </>
      ) : (
        <>
          <div className="flex h-[480px] shrink-0">{hero}</div>
          {cams.length > 0 && <div className="flex h-[250px] shrink-0 gap-3.5 max-[699px]:h-[440px] max-[699px]:flex-col">{cams}</div>}
          {r.printing && <div className="flex min-h-[192px] gap-3.5 max-[699px]:flex-col"><Heat /><Controls /></div>}
          <Spools />
          {!r.printing && prints.length > 0 && <Strip prints={prints.slice(0, 3)} onOpen={open} />}
        </>
      )}
      {recent && <Recent prints={prints} now={r.printing ? data?.current : null} onClose={() => setRecent(false)} />}
    </div>
  );
}

function Hero({ print, onRecent }: { print?: PastPrint; onRecent?: () => void }) {
  const home = useStore();
  const r = home.printer;
  const dark = useDark();
  const art = pictureOf(print);
  const title = r.printing ? (print?.title ?? (r.job ? r.job.replaceAll("_", " ") : "Unnamed print")) : r.offline ? "The printer is off" : r.state === "failed" ? "The last print stopped" : r.state === "finish" ? "The print is done" : "Ready to print";
  const day = print ? printDay(print) : "";
  const line = r.printing
    ? r.layer > 0 && r.layers > 0 ? `Layer ${r.layer} of ${r.layers}` : "Getting ready"
    : ["failed", "finish"].includes(r.state) ? "Clear the plate before you start another"
    : print ? `Last print: ${print.title}, ${["Today", "Yesterday"].includes(day) ? day.toLowerCase() : day}`
    : r.offline ? "Turn it on and it shows up here by itself" : "Send it a print and you can follow it here";
  const weight = print && printFacts({ ...print, minutes: null });
  return (
    <section aria-label="The print" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-card p-[26px] text-white shadow-soft max-[699px]:p-5" style={{ background: `linear-gradient(135deg, ${(dark ? ["#14514f", "#173a5e", "#1e2a5c"] : ["#12a88f", "#118a9c", "#2b66d0"]).join(", ")})` }}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1" aria-live="polite">
          <h2 className="truncate text-[23px] font-bold leading-tight">{title}</h2>
          <p className="line-clamp-2 text-[16px] font-semibold tabular-nums">{home.printerBusy ?? line}</p>
        </div>
        {onRecent && <button type="button" onClick={onRecent} className="press flex h-11 shrink-0 items-center gap-2 rounded-full bg-white/20 px-4 text-[15px] font-bold"><Icon name="box" size={18} /><span className="max-[699px]:hidden">Recent prints</span><span className="min-[700px]:hidden">Recent</span></button>}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-4">
        {art ? <BuildUp key={art} src={art} done={r.printing ? r.built : 1} moving={r.printing && !r.paused} /> : <Icon name="printer" size={130} className="opacity-80 [stroke-width:.7]" />}
      </div>
      <div className="flex items-end justify-between gap-3 tabular-nums">
        {r.printing ? (
          <>
            <p aria-label={`${r.percent} percent`} className="-mb-2 text-[92px] font-bold leading-[80px] tracking-[-3px]">{r.percent}<span className="text-[40px] tracking-normal">%</span></p>
            <div className="text-right">
              <p className="text-[22px] font-bold leading-tight">{r.paused ? "Paused" : r.minutesLeft > 0 ? `${lengthOf(r.minutesLeft)} left` : "Working out the time"}</p>
              {r.minutesLeft > 0 && <p className="text-[16px] font-semibold">{r.paused ? `${lengthOf(r.minutesLeft)} left` : `Done at ${clockText(new Date(Date.now() + r.minutesLeft * 60_000))}`}</p>}
            </div>
          </>
        ) : (
          <>
            <div>
              {print && (print.minutes || weight) && <p className="text-[34px] font-bold leading-tight">{print.minutes ? lengthOf(print.minutes) : weight}</p>}
              {print?.minutes && weight && <p className="text-[16px] font-semibold">{weight} of filament</p>}
            </div>
            {!r.offline && <LightButton hero />}
          </>
        )}
      </div>
    </section>
  );
}

/** The model fills from the plate up; what is still to come is a pale ghost. */
function BuildUp({ src, done, moving }: { src: string; done: number; moving: boolean }) {
  const [bad, setBad] = useState(false);
  if (bad) return <Icon name="printer" size={130} className="opacity-80" />;
  const mask = { maskImage: `url("${src}")`, maskSize: "100% 100%" };
  return (
    <div aria-hidden="true" className="relative flex h-full max-w-full items-center justify-center">
      <span className="absolute inset-x-3 -bottom-2 h-8 rounded-full bg-black/25 blur-xl" />
      <span className="relative block max-h-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" onError={() => setBad(true)} draggable={false} className="relative block h-[min(46vh,480px)] max-h-[min(100%,520px)] max-w-full object-contain max-[999px]:h-[min(30vh,260px)] transition-[clip-path] duration-700" style={{ clipPath: `inset(${(1 - done) * 100}% 0 0 0)` }} />
        {done < 1 && (
          <>
            <span className="absolute inset-0 bg-white/30" style={{ ...mask, clipPath: `inset(0 0 ${done * 100}% 0)` }} />
            <span className="absolute -inset-x-6 h-[3px] rounded-full bg-white shadow-[0_0_12px_#ffe08a] transition-[top] duration-700" style={{ top: `${(1 - done) * 100}%` }}>
              <span className={cn("absolute -top-[5.5px] left-[10%] h-3.5 w-3.5 rounded-full bg-white shadow-[0_0_9px_#ffe08a]", moving && "print-head")} />
            </span>
          </>
        )}
      </span>
    </div>
  );
}

function PrinterCam({ id }: { id: string }) {
  const on = useStore().entities[id]?.attributes?.has_frame === true;
  return (
    <div className="relative isolate min-h-0 flex-1 overflow-hidden rounded-card bg-gradient-to-b from-[#46506e] to-[#16203f] text-white">
      {on ? <CameraStills camera={id} every={1000} /> : <div className="flex h-full min-h-[150px] flex-col items-center justify-center gap-2.5 text-[15px] font-semibold"><Icon name="video" size={30} />No picture right now</div>}
      <CameraTag>Printer Cam</CameraTag>
    </div>
  );
}

const Card = ({ title, className, children }: { title: string; className?: string; children: ReactNode }) => (
  <section className={cn("card flex min-w-0 flex-col gap-2.5", className)}><h2 className="card-title">{title}</h2>{children}</section>
);

function Spools() {
  const { offline, trays } = useStore().printer;
  return (
    <Card title="Filament" className="flex-1">
      {trays.length === 0 && <p className="text-[15px] text-ink-muted">{offline ? "The spools show when the printer is on." : "The printer hasn’t reported its spools."}</p>}
      <div className="flex">{trays.slice(0, 4).map((t) => <Spool key={t.id} t={t} />)}</div>
    </Card>
  );
}
const Spool = ({ t }: { t: Tray }) => (
  <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
    <span className={cn("rounded-full border-[3px] p-0.5", t.active ? "border-tint" : "border-transparent")}>
      {t.empty ? <span className="block h-[58px] w-[58px] rounded-full border-[1.5px] border-dashed border-ink-muted/50" /> : (
        <span className="flex h-[58px] w-[58px] items-center justify-center rounded-full ring-1 ring-inset ring-ink-muted/40" style={{ background: `repeating-radial-gradient(circle, transparent 0 4px, rgba(128,128,128,.28) 4px 5px), ${t.colour}` }}>
          <span className="h-[19px] w-[19px] rounded-full bg-white ring-1 ring-ink-muted/40 dark:bg-[#1d2c56]" />
        </span>
      )}
    </span>
    <span className="max-w-full truncate text-[15px] font-semibold leading-tight">{t.empty ? "Empty" : t.type}</span>
    <span className={cn("text-[13px] font-medium leading-tight", t.active ? "text-tint" : "text-ink-muted")}>{t.empty ? "\u00a0" : t.active ? "In use" : colourName(t.colour)}</span>
  </div>
);

function Heat() {
  const r = useStore().printer;
  const ring = (name: string, v: number, target: number, top: number) => (
    <div className="flex flex-1 flex-col items-center gap-1">
      <div className="relative h-[84px] w-[84px]">
        <svg viewBox="0 0 84 84" className="h-full w-full rotate-[135deg]" aria-hidden="true" fill="none" strokeWidth="9" strokeLinecap="round">
          <circle cx="42" cy="42" r="37" stroke="var(--hb-track)" pathLength="100" strokeDasharray="75 100" />
          <circle cx="42" cy="42" r="37" stroke="#ff9a3d" pathLength="100" strokeDasharray={`${75 * Math.min(1, Math.max(0.01, v / top))} 100`} style={{ transition: "stroke-dasharray .5s" }} />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[21px] font-bold tabular-nums">{Math.round(v)}°</span>
      </div>
      <span className="text-[14px] font-semibold text-ink-muted">{target > 0 && Math.abs(target - v) > 3 ? `${name} to ${Math.round(target)}°` : name}</span>
    </div>
  );
  return <Card title="Heat" className="min-[700px]:w-[238px] min-[700px]:shrink-0"><div className="flex">{ring("Nozzle", r.nozzle, r.nozzleTarget, 300)}{ring("Bed", r.bed, r.bedTarget, 110)}</div></Card>;
}

function LightButton({ hero }: { hero?: boolean }) {
  const home = useStore();
  const on = home.chamberLight;
  return (
    <button type="button" aria-label="Printer light" aria-pressed={on} disabled={home.printerBusy !== null} onClick={() => home.print(on ? "turn_off" : "turn_on", {}, "Changing light…", "switch.printer_chamber_light")} className={cn("press flex h-[50px] items-center justify-center gap-2 rounded-2xl text-[15px] font-bold disabled:opacity-60", hero ? "w-[124px]" : "flex-1", on ? "bg-[#ffdfa0] text-[#6a3200]" : hero ? "bg-white/20" : "bg-track")}>
      <Icon name="light" size={19} />Light
    </button>
  );
}
function Controls() {
  const home = useStore();
  const r = home.printer;
  const [sure, setSure] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const stop = () => {
    clearTimeout(timer.current);
    if (sure) void home.print("stop", {}, "Stopping…");
    else timer.current = setTimeout(() => setSure(false), 4000);
    setSure(!sure);
  };
  const b = "press h-[50px] flex-1 rounded-2xl text-[15px] font-bold disabled:opacity-60";
  const busy = home.printerBusy !== null;
  return (
    <Card title="Speed" className="min-[700px]:w-[344px] min-[700px]:shrink-0">
      <fieldset disabled={busy}>
        <Segmented label="Speed" value={String(r.speed)} onChange={(v) => !busy && home.print("set_speed", { speed_level: Number(v) }, "Changing speed…")} options={[{ value: "1", label: "Quiet" }, { value: "2", label: "Normal" }, { value: "3", label: "Sport" }, { value: "4", label: "Max" }]} />
      </fieldset>
      <div className="mt-auto flex gap-2">
        <LightButton />
        <button type="button" disabled={busy} className={cn(b, "bg-track")} onClick={() => home.print(r.paused ? "resume" : "pause", {}, r.paused ? "Resuming…" : "Pausing…")}>{r.paused ? "Resume" : "Pause"}</button>
        <button type="button" disabled={busy} aria-label={sure ? "Stop the print, are you sure?" : "Stop"} className={cn(b, sure ? "bg-[#c2321f] text-white" : "bg-track")} onClick={stop}>{sure ? "Sure?" : "Stop"}</button>
      </div>
    </Card>
  );
}

function PrintPicture({ p, className }: { p: PastPrint; className?: string }) {
  const [bad, setBad] = useState(false);
  const src = pictureOf(p);
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-[18px] bg-track p-2.5 text-ink-muted", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && !bad ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} className="h-full w-full object-contain" /> : <Icon name="printer" size={28} />}
    </span>
  );
}
const Strip = ({ prints, onOpen }: { prints: PastPrint[]; onOpen: () => void }) => (
  <button type="button" onClick={onOpen} className="card press flex min-w-0 flex-col gap-3.5 text-left min-[951px]:w-[596px] min-[951px]:shrink-0">
    <span className="card-title flex items-center gap-[7px]">Recent prints<Icon name="chevron" size={15} className="opacity-70" /></span>
    <span className="grid grid-cols-3 gap-3.5 max-[699px]:grid-cols-1">
      {prints.map((x) => (
        <span key={x.id} className="flex min-w-0 items-center gap-[11px]">
          <PrintPicture p={x} className="h-[104px] w-[88px] max-[699px]:h-[72px] max-[699px]:w-[72px]" />
          <span className="min-w-0"><span className="line-clamp-3 text-[15px] font-semibold leading-snug">{x.title}</span><span className="block truncate text-[13px] font-medium text-ink-muted">{printDay(x)}</span></span>
        </span>
      ))}
    </span>
  </button>
);
const Recent = ({ prints, now, onClose }: { prints: PastPrint[]; now?: string | null; onClose: () => void }) => (
  <Modal label="Recent prints" onClose={onClose} className="w-full max-w-[920px] bg-[var(--hb-solid)] p-6">
    <div className="mb-4 flex items-center justify-between"><h2 className="text-[28px] font-bold">Recent prints</h2><button type="button" onClick={onClose} className="btn">Done</button></div>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3.5 min-[700px]:grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">
      {prints.map((x) => (
        <div key={x.id} className="card min-w-0 !p-3.5">
          <PrintPicture p={x} className="h-[150px] w-full" />
          <p className="mt-3 truncate text-[16px] font-bold">{x.title}</p>
          <p className={cn("truncate text-[14px] font-medium", x.id === now ? "text-tint" : "text-ink-muted")}>{x.id === now ? "Printing now" : printDay(x)}, plate {x.plate}</p>
          <p className="truncate text-[14px] font-medium text-ink-muted">{printFacts(x) || "\u00a0"}</p>
        </div>
      ))}
    </div>
  </Modal>
);
