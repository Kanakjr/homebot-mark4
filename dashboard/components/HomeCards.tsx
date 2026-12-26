"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Spinner, Title } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { getCameraFrameUrl } from "@/lib/api";
import { openAssistant } from "@/lib/assistant";
import { startStills } from "@/lib/camera";
import { hourText } from "@/lib/clock";
import type { HomeCamera } from "@/lib/home";
import { useLooking } from "@/lib/hooks/useLooking";
import { lengthOf } from "@/lib/printer";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

// --- Ask ---

export function AskField() {
  const home = useStore();
  const [text, setText] = useState("");
  const quiet = !text.trim();
  const lamp = home.lamps.find((l) => l.dims);
  const example = lamp ? `dim the ${lamp.name.toLowerCase()} lamp` : "what can you do?";
  return (
    <form
      className="flex h-[52px] min-w-0 flex-1 items-center gap-[11px] rounded-full bg-grad-card pl-[18px] pr-1 shadow-soft"
      onSubmit={(e) => {
        e.preventDefault();
        if (quiet) return openAssistant();
        void home.ask(text);
        setText("");
      }}
    >
      <Icon name="bubble" size={22} />
      <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Ask HomeBot" placeholder={`Ask HomeBot, like “${example}”`} className="h-full min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-muted" />
      <button type="submit" disabled={home.asking} aria-label={quiet ? "Talk to HomeBot" : "Send"} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-grad-selection text-white">
        {home.asking ? <Spinner className="!h-5 !w-5 !opacity-100" /> : <Icon name={quiet ? "waveform" : "arrow"} size={22} />}
      </button>
    </form>
  );
}

export function NeedsChip() {
  const { needs } = useStore();
  if (needs.length === 0) return null;
  return (
    <Link href="/today" className="press flex h-[52px] shrink-0 items-center gap-2.5 rounded-full px-[18px] text-[15px] font-bold" style={{ background: "var(--hb-needs)", color: "var(--hb-needs-ink)" }}>
      <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full text-[13px] leading-none" style={{ background: "var(--hb-needs-ink)", color: "var(--hb-needs)" }}>!</span>
      <span className="max-[699px]:hidden">{needs.length === 1 ? "1 thing needs you" : `${needs.length} things need you`}</span>
      <span className="min-[700px]:hidden">{needs.length}</span>
      <Icon name="chevron" size={15} />
    </Link>
  );
}

export function AnswerBubble() {
  const home = useStore();
  const { answer } = home;
  useEffect(() => {
    if (!answer) return;
    const t = setTimeout(() => home.clearAnswer(), Math.max(10_000, (answer.length / 12) * 1000)); // long enough to read
    return () => clearTimeout(t);
  }, [answer, home]);
  if (!answer) return null;
  const cloud = answer.trimEnd().endsWith("(Gemini)");
  return (
    <div role="status" className="appear flex shrink-0 items-center gap-3 rounded-[22px] bg-grad-card py-1.5 pl-[18px] pr-1 shadow-soft">
      <div className="max-h-[118px] min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap text-[16px]">
        {answer.replace("(Gemini)", "").trim()}
        {cloud && <span className="block text-[13px] text-ink-muted">Answered by Gemini</span>}
      </div>
      <button type="button" aria-label="Close the answer" onClick={() => home.clearAnswer()} className="press flex h-11 w-11 shrink-0 items-center justify-center">
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

// --- Air ---

/** Fine dust in µg/m³, in the bands Indian air quality reports use. */
export const dustWord = (v: number): [string, string] => (v <= 30 ? ["low", "Clean"] : v <= 60 ? ["fair", "Fair"] : v <= 90 ? ["high", "Dusty"] : ["very high", "Poor"]);

export function AirDial({ size = 118 }: { size?: number }) {
  const home = useStore();
  const humidity = home.air("humidity");
  const t = home.air("temperature");
  const line = size * 0.085;
  const r = (size - line) / 2;
  const turn = 2 * Math.PI * r;
  const arc = (share: number) => ({ strokeDasharray: `${turn * 0.75 * share} ${turn}` });
  return (
    <div className="relative shrink-0" style={{ width: size, height: size, margin: size * 0.05 }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full rotate-[135deg]" fill="none" strokeWidth={line} strokeLinecap="round" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--hb-dial-track)" style={arc(1)} />
        {humidity !== null && <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--hb-dial)" style={{ ...arc(humidity / 100), transition: "stroke-dasharray .6s" }} />}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
        <span className="font-bold leading-none" style={{ fontSize: size * 0.29 }}>{t === null ? "–" : `${Math.round(t)}°`}</span>
        <span className="whitespace-nowrap" style={{ fontSize: Math.max(13, size * 0.115) }}>{humidity === null ? "No reading" : `${Math.round(humidity)}% humid`}</span>
      </div>
    </div>
  );
}

export function AirModes() {
  const home = useStore();
  const options = [
    { value: "auto", label: "Auto" },
    { value: "silent", label: "Silent" },
    { value: "favorite", label: "Favorite" },
    // HomeBot can report a speed set by hand on the purifier, but cannot choose it.
    ...(home.airMode === "fan" ? [{ value: "fan", label: "Manual", disabled: true }] : []),
  ];
  return (
    <div style={{ "--hb-track": "var(--hb-air-seg)" } as React.CSSProperties}>
      <Segmented label="Purifier mode" options={options} value={home.airOn ? home.airMode : null} onChange={(m) => home.setAir(m)} />
    </div>
  );
}

export function AirFact({ name, value, warn, size = 18 }: { name: string; value: string; warn?: boolean; size?: number }) {
  return (
    <div className="min-w-0">
      <p className="text-[14px] text-ink-muted">{name}</p>
      <p className={cn("truncate font-bold leading-tight", warn && "dark:text-warn")} style={{ fontSize: size }}>{value}</p>
    </div>
  );
}

export function AirCard({ className }: { className?: string }) {
  const home = useStore();
  const dust = home.air("pm25");
  return (
    <section className={cn("card-air flex min-h-0 min-w-0 flex-col justify-between", className)}>
      <div className="flex items-center justify-between">
        <Title href="/air">Air</Title>
        {dust !== null && <span className={cn("text-[15px] font-bold", dust <= 60 ? "dark:text-ok" : "dark:text-warn")}>{dustWord(dust)[1]}</span>}
      </div>
      <div className="flex items-center gap-[18px]">
        <AirDial />
        <div className="flex min-w-0 flex-col gap-2.5">
          <AirFact name="Fine dust" value={dust === null ? "No reading" : `${Math.round(dust)} ${dustWord(dust)[0]}`} />
          <AirFact name="Filter" value={home.filterText} warn={home.filterSpent} />
        </div>
      </div>
      <AirModes />
    </section>
  );
}

// --- Power ---

export function PowerCard({ className }: { className?: string }) {
  const home = useStore();
  const [picked, setPicked] = useState<number | null>(null);
  const bars = home.power;
  const most = Math.max(1, ...bars.map((b) => b.watts ?? 0));
  const hour = picked === null ? null : bars[picked];
  return (
    <section className={cn("card flex min-h-0 min-w-0 flex-col", className)}>
      <div className="flex items-center justify-between gap-2">
        <Title href="/power">Power</Title>
        <span className="truncate text-[14px] text-ink-muted">{hour ? `${hourText(hour.start)}, ${hour.watts === null ? "no reading" : `${Math.round(hour.watts)} W`}` : "Last 24 hours"}</span>
      </div>
      <div className="flex items-end justify-between gap-2">
        <p className="whitespace-nowrap text-[40px] font-bold leading-[44px] tracking-[-1px] tabular-nums">
          {home.totalWatts === null ? "–" : Math.round(home.totalWatts)}
          <span className="ml-1.5 text-[15px] font-normal tracking-normal text-ink-muted">W</span>
        </p>
        <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 pb-1 text-[13px]">
          {home.known?.plugs.slice(0, 3).map((p) => (
            <div key={p.entity_id} className="contents">
              <dt className="flex items-center gap-[7px] text-ink-muted">{p.protected && <Icon name="lock" size={13} />}{p.name}</dt>
              <dd className="text-right font-semibold tabular-nums">{home.watts(p.entity_id) === null ? "–" : `${Math.round(home.watts(p.entity_id)!)} W`}</dd>
            </div>
          ))}
        </dl>
      </div>
      {bars.length === 0 ? (
        <p className="flex min-h-16 flex-1 items-center justify-center text-[15px] text-ink-muted">No history yet</p>
      ) : (
        <div role="img" aria-label={`Power in the last 24 hours, up to ${Math.round(most)} watts`} className="mt-2 flex min-h-16 flex-1 items-end" onPointerLeave={() => setPicked(null)}>
          {bars.map((b, i) => (
            <div key={i} className="flex h-full flex-1 items-end px-[14%]" style={{ paddingInline: "0.65%" }} onPointerEnter={() => setPicked(i)} onPointerDown={() => setPicked(i)}>
              {b.watts !== null && (
                <div
                  className={cn("w-full rounded-b-sm rounded-t", i === bars.length - 1 ? "bg-grad-now" : "bg-grad-bars", picked !== null && picked !== i && "opacity-40")}
                  style={{ height: `max(3px, ${(b.watts / most) * 100}%)` }}
                />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex justify-between pt-1.5 text-[13px] text-ink-muted">
        <span>24 hours ago</span>
        <span>Now</span>
      </div>
    </section>
  );
}

// --- Camera ---

/** Still pictures, refreshed for as long as they are on screen and looked at. */
export function CameraStills({ camera, every }: { camera: string; every: number }) {
  const [shown, setShown] = useState<string | null>(null);
  const [misses, setMisses] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const looking = useLooking(box);
  const { frozen } = useStore();
  useEffect(() => {
    if (frozen || !looking) return;
    let url = "";
    const stills = startStills({
      every,
      load: (done) => {
        const img = new Image();
        img.onload = () => { url = img.src; done(true); };
        img.onerror = () => done(false);
        img.src = `${getCameraFrameUrl(camera)}?t=${Date.now()}`;
        return { cancel: () => { img.onload = img.onerror = null; img.src = ""; } };
      },
      told: (ok, missed) => { setMisses(missed); if (ok) setShown(url); },
    });
    const used = () => stills.touch();
    const signs = ["pointerdown", "pointermove", "keydown", "wheel"] as const;
    signs.forEach((n) => window.addEventListener(n, used, { passive: true }));
    return () => {
      signs.forEach((n) => window.removeEventListener(n, used));
      stills.stop();
    };
  }, [camera, every, frozen, looking]);
  return (
    <div ref={box} className="absolute inset-0 flex items-center justify-center bg-[#1a2340] text-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {shown && <img src={shown} alt="" className={cn("absolute inset-0 h-full w-full object-cover", misses > 2 && "opacity-35")} />}
      {!shown && misses === 0 && <Spinner />}
      {misses > 2 && <span className="relative flex items-center gap-2 text-[15px] font-semibold"><Icon name="video" />The camera isn’t answering</span>}
    </div>
  );
}

export function CameraTag({ live, children }: { live?: boolean; children: ReactNode }) {
  return (
    <span className="absolute bottom-3 left-3 flex h-[34px] items-center gap-[7px] rounded-full bg-[rgba(15,23,48,0.78)] px-[13px] text-[14px] font-semibold text-white">
      {live && <span className="h-2 w-2 rounded-full bg-[#ff5b5b]" />}
      {children}
    </span>
  );
}

export const CameraCard = ({ camera, className }: { camera: HomeCamera; className?: string }) => (
  <Link href="/camera" aria-label={`${camera.name}, opens live video`} className={cn("press relative block min-w-0 overflow-hidden rounded-card", className)}>
    <CameraStills camera={camera.entity_id} every={5000} />
    <CameraTag>{camera.name}</CameraTag>
  </Link>
);

// --- Music and print ---

export function Artwork({ url, className }: { url: string | null | undefined; className?: string }) {
  const [bad, setBad] = useState<string | null>(null);
  return (
    <span aria-hidden="true" className={cn("relative flex shrink-0 items-center justify-center overflow-hidden text-white @container", className)} style={{ background: "linear-gradient(135deg, #ff8a5c, #e0428f, #6a40f0)" }}>
      <span className="flex w-[40cqw] items-center justify-center [&>svg]:h-auto [&>svg]:w-full">
        <Icon name="music" />
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && bad !== url && <img key={url} src={url} alt="" loading="lazy" onError={() => setBad(url)} className="absolute inset-0 h-full w-full object-cover" />}
    </span>
  );
}

export function PlayButton({ size, className }: { size: number; className?: string }) {
  const home = useStore();
  const on = home.player?.playing === true;
  return (
    <button type="button" aria-label={on ? "Pause" : "Play"} onClick={() => home.playPause()} className={cn("press flex shrink-0 items-center justify-center rounded-full bg-grad-selection text-white [&_path]:fill-current", className)} style={{ width: size, height: size }}>
      <Icon name={on ? "pausefill" : "play"} size={size * 0.42} />
    </button>
  );
}

export function MusicCard() {
  const { player: m } = useStore();
  return (
    <section className="card flex h-[76px] shrink-0 items-center gap-3 !p-3.5">
      <Link href="/music" className="press flex min-w-0 flex-1 items-center gap-3">
        <Artwork url={m?.art} className="h-12 w-12 rounded-[13px]" />
        <span className="min-w-0">
          <span className="block truncate text-[16px] font-semibold leading-tight">{m?.title ?? "Nothing playing"}</span>
          <span className="block truncate text-[14px] text-ink-muted">{m ? m.artist || m.speaker : "Choose a speaker"}</span>
        </span>
      </Link>
      {m && <PlayButton size={44} />}
    </section>
  );
}

export function PrintBar({ percent, className }: { percent: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("h-[9px] overflow-hidden rounded-full bg-track", className)}>
      <div className="h-full min-w-[9px] rounded-full transition-[width] duration-500" style={{ width: `${percent}%`, background: "linear-gradient(90deg, #1f9e96, #4fd6be)" }} />
    </div>
  );
}

export function PrintCard() {
  const { printer: p } = useStore();
  return (
    <Link href="/printer" className="card press block shrink-0 !p-3.5">
      <span className="mb-[9px] flex items-center gap-2 text-[15px]">
        <span className="mr-auto truncate text-[16px] font-semibold">{p.paused ? "Print paused" : "Printing"}</span>
        <b className="tabular-nums">{p.percent}%</b>
        <span className="text-ink-muted">{p.minutesLeft > 0 ? lengthOf(p.minutesLeft) : "–"}</span>
      </span>
      <PrintBar percent={p.percent} />
    </Link>
  );
}
