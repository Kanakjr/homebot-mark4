"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Artwork } from "@/components/HomeCards";
import { Popover } from "@/components/Popup";
import { DimSlider, PageTitle, Picks, Quiet, Spinner, useDark, useWide } from "@/components/kit";
import { Icon, type IconName } from "@/components/ui";
import { apiGet, wordsOf } from "@/lib/api";
import { coverColours, plainColours } from "@/lib/cover-colours";
import { useAsk } from "@/lib/hooks/useAsk";
import { clockOf, listening, shortTitle, SPOTIFY, type Crate, type Shelves, type Song, type Tape } from "@/lib/player";
import { pollWhileShown, thisPage } from "@/lib/poll";
import { store, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

interface Speaker { id: string | null; name: string; type?: string; is_active?: boolean }

export default function MusicPage() {
  const home = useStore();
  const wide = useWide();
  const [open, setOpen] = useState<string | null>(null);
  const { data: shelves, failed, reload } = useAsk<Shelves>("/api/music", 1800, 30_000);
  const song = home.player;
  const [key, spotify] = [`${song?.title}${song?.shuffle}`, song?.id === SPOTIFY];
  useEffect(() => {
    if (!spotify) return;
    // Spotify needs a moment before its queue follows a new song.
    const t = setTimeout(() => void apiGet<{ songs: Song[] }>("/api/music/next").then((r) => store.setComingUp(r.songs), () => {}), 1000);
    return () => clearTimeout(t);
  }, [key, spotify]);
  useEffect(() => {
    if (shelves || !failed) return;
    // Not on a hidden page: useAsk asks again when it is shown.
    const t = setTimeout(() => thisPage.hidden() || void reload(), 15_000);
    return () => clearTimeout(t);
  }, [shelves, failed, reload]);

  const rows = (
    <>
      <MoodBox />
      {shelves ? (
        <>
          <div className="grid min-h-[190px] flex-1 grid-cols-3 gap-3.5" style={{ containerType: wide ? "size" : "inline-size" }}>
            {shelves.crates.slice(0, 3).map((c) => <CrateBox key={c.id} crate={c} wide={wide} onOpen={() => setOpen(c.id)} />)}
          </div>
          {shelves.tapes.length > 0 && (
            <section className="card shrink-0 !p-4">
              <div className="mb-1 flex items-center justify-between">
                <h2 className="card-title">Tapes</h2>
                <button type="button" className="press min-h-9 text-[14px] font-semibold text-tint" onClick={() => setOpen("tapes")}>All {shelves.tapes.length} playlists</button>
              </div>
              <div className="grid grid-cols-2 gap-3 min-[700px]:grid-cols-3 [&>*:nth-child(3)]:max-[699px]:hidden">
                {shelves.tapes.slice(0, 3).map((t) => <Cassette key={t.uri} tape={t} />)}
              </div>
            </section>
          )}
          <ListeningCard hours={shelves.hours} />
        </>
      ) : (
        <div className="card min-h-40 flex-1"><Quiet failed={Boolean(failed)} retry={reload}>{failed ? (wordsOf(failed) ?? "Your records didn’t load. I’ll keep trying.") : undefined}</Quiet></div>
      )}
    </>
  );
  return (
    <div className={cn("flex flex-col gap-3.5", wide ? "h-full min-h-[740px]" : "min-h-full")}>
      <PageTitle>Music</PageTitle>
      {open && shelves ? (
        <>
          <RecordPlayer queue={wide} />
          <OpenCrate shelves={shelves} open={open} onOpen={setOpen} />
        </>
      ) : wide ? (
        <div className="flex min-h-0 flex-1 gap-3.5">
          <RecordPlayer tall />
          <div className="flex min-w-0 flex-1 flex-col gap-3.5">{rows}</div>
        </div>
      ) : (
        <><RecordPlayer />{rows}</>
      )}
    </div>
  );
}

// --- The player ---

/** Reads a cover's colours; the covers' own server allows that. */
function useCover(url: string | null | undefined, dark: boolean): string[] {
  const [got, setGot] = useState<{ url: string; pixels: Uint8ClampedArray } | null>(null);
  useEffect(() => {
    if (!url) return;
    let over = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 24;
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g || over) return;
      try {
        g.drawImage(img, 0, 0, 24, 24);
        setGot({ url, pixels: g.getImageData(0, 0, 24, 24).data });
      } catch { /* a cover that may not be read keeps the plain colours */ }
    };
    img.src = url;
    return () => { over = true; };
  }, [url]);
  return got && got.url === url ? coverColours(got.pixels, dark) : plainColours(dark);
}

/** The time in the song, once a second while it plays. */
function useSeconds(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!on) return;
    return pollWhileShown(() => setNow(Date.now()), 1000, { now: false });
  }, [on]);
  return Math.max(now, 0);
}

/** The record player. `tall` is the card beside the crates, otherwise it lies across the page. */
function RecordPlayer({ tall, queue }: { tall?: boolean; queue?: boolean }) {
  const home = useStore();
  const m = home.player;
  const wash = useCover(m?.art, useDark());
  const { data: speakers, reload } = useAsk<{ devices: Speaker[] }>("/api/spotify/devices", 20);
  const now = useSeconds(m?.playing === true);
  const at = m ? m.positionAt(Math.max(now, Date.now() - 1000)) : 0;
  const list = speakers?.devices ?? [];
  const speaker = m?.speaker || list.find((s) => s.is_active)?.name || "Speaker";
  const chip = "press flex h-11 max-w-full items-center gap-2 rounded-full bg-white/20 px-3.5 text-[15px] font-bold tabular-nums";
  const knob = (icon: IconName, name: string, act: () => void, on?: boolean) => (
    <button type="button" aria-label={name} title={name} aria-pressed={on} disabled={!m} onClick={act} className={cn("press flex h-[46px] w-[46px] items-center justify-center rounded-full disabled:opacity-40", on && "bg-white/30")}>
      <Icon name={icon} size={24} />
    </button>
  );

  const top = (
    <div className={cn("flex items-center gap-2", tall && "justify-between")}>
      <Popover button={(open) => <button type="button" onClick={open} aria-label={`Play on ${speaker}`} className={chip}><Icon name={/tv|computer/i.test(list.find((s) => s.name === speaker)?.type ?? "") ? "display" : "speaker"} size={19} /><span className="truncate">{speaker}</span></button>}>
        {(close) => (
          <div className="flex flex-col gap-2.5">
            <h3 className="card-title">Play on</h3>
            {list.length === 0 && <p className="text-[15px] text-ink-muted">No speakers found. Open Spotify on one, or say something to an Echo to wake it.</p>}
            {list.slice(0, 6).map((s) => {
              const on = m ? m.speaker === s.name : s.is_active === true;
              return (
                <button key={s.id ?? s.name} type="button" aria-pressed={on} disabled={!s.id} onClick={() => { close(); if (s.id) void home.playOn({ id: s.id, name: s.name }).then(reload); }} className={cn("press flex min-h-[54px] items-center gap-3 rounded-[17px] px-4 text-left text-[16px] font-semibold", on ? "bg-grad-selection text-white" : "bg-track")}>
                  <Icon name={/tv|computer/i.test(s.type ?? "") ? "display" : s.type === "Smartphone" ? "phone" : "speaker"} size={22} />
                  <span className="truncate">{s.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </Popover>
      {m && (
        <Popover right={tall} button={(open) => <button type="button" onClick={open} aria-label={`Volume, ${m.volume}%`} className={chip}><Icon name={m.volume === 0 ? "mute" : "speaker"} size={19} />{m.volume}%</button>}>
          {() => (
            <>
              <p className="mb-3 flex justify-between text-[17px] font-bold tabular-nums"><span>Volume</span><span>{m.volume}%</span></p>
              <div className="flex"><DimSlider value={m.volume} label="Volume" fill="var(--hb-selection)" thumb="#fff" onChange={(v) => void home.setVolume(v)} /></div>
            </>
          )}
        </Popover>
      )}
    </div>
  );
  const words = (
    <div className="min-w-0">
      <p className="truncate text-[27px] font-bold leading-[34px]">{home.musicStarting ? `Starting ${home.musicStarting}` : m ? shortTitle(m.title) : "Nothing playing"}</p>
      <p className="line-clamp-2 text-[16px] font-semibold leading-snug">{m?.artist ?? "Pick a record, or say what you’re in the mood for"}</p>
    </div>
  );
  const controls = (
    <div>
      {m && m.duration > 0 ? (
        <Seek at={at} of={m.duration} disabled={m.id !== SPOTIFY} onSeek={(s) => home.seek(s)} label="Position in the song" />
      ) : <div className="h-6" />}
      <div className="flex items-center justify-center gap-3">
        {m?.id !== SPOTIFY && m ? null : knob("shuffle", "Shuffle", () => home.shuffleOnOff(), m?.shuffle)}
        {knob("previous", "Previous song", () => home.skip(false))}
        <button type="button" aria-label={m?.playing ? "Pause" : "Play"} onClick={() => home.playPause()} className="press flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-full bg-white [&_path]:fill-current" style={{ color: wash[1] }}>
          {home.musicStarting ? <Spinner /> : <Icon name={m?.playing ? "pausefill" : "play"} size={32} />}
        </button>
        {knob("next", "Next song", () => home.skip(true))}
        {m?.id !== SPOTIFY && m ? null : knob("repeat", `Repeat: ${{ context: "all", track: "this song" }[m?.repeating ?? ""] ?? "off"}`, () => home.cycleRepeat(), ["context", "track"].includes(m?.repeating ?? ""))}
      </div>
    </div>
  );
  const share = m && m.duration > 0 ? Math.min(1, at / m.duration) : 0;
  const style = { background: `linear-gradient(135deg, ${wash.join(", ")})`, transition: "background .6s" };
  const next = home.comingUp;

  if (tall)
    return (
      <section aria-label="Now playing" className="flex w-[388px] shrink-0 flex-col justify-between gap-3 rounded-card p-6 text-white shadow-soft" style={style}>
        {top}
        <div className="flex min-h-0 flex-1 items-center justify-center pr-6"><Turntable art={m?.art} playing={m?.playing === true} share={share} onTap={m ? () => home.playPause() : undefined} /></div>
        {words}
        {controls}
        <Popover className="bottom-full right-0 top-auto mb-2 mt-0 !w-[320px]" button={(open) => (
          <button type="button" disabled={next.length === 0} onClick={open} className="press flex w-full items-center gap-2.5 rounded-[18px] bg-white/15 p-2 pr-4 text-left">
            {next[0] ? <SongRow song={next[0]} lead="Next: " /> : <span className="flex min-h-11 flex-1 items-center pl-1.5 text-[15px] font-semibold">Nothing lined up</span>}
            <Icon name="menu" size={20} />
          </button>
        )}>
          {() => <NextSongs />}
        </Popover>
      </section>
    );
  return (
    <section aria-label="Now playing" className="flex shrink-0 items-center gap-11 rounded-card p-6 text-white shadow-soft max-[699px]:flex-col max-[699px]:gap-5" style={style}>
      <div className="flex h-[214px] w-[246px] shrink-0 items-center"><Turntable art={m?.art} playing={m?.playing === true} share={share} onTap={m ? () => home.playPause() : undefined} /></div>
      <div className="flex w-full min-w-0 flex-1 flex-col gap-4">{top}{words}{controls}</div>
      {queue && next.length > 0 && (
        <div className="flex w-[220px] shrink-0 flex-col gap-2.5 self-start max-[1199px]:hidden">
          <h3 className="text-[15px] font-bold">Up next</h3>
          {next.slice(0, 4).map((s, i) => <SongRow key={s.uri + i} song={s} />)}
        </div>
      )}
    </section>
  );
}

const NextSongs = () => (
  <div className="flex flex-col gap-2.5">
    <h3 className="card-title">Up next</h3>
    {useStore().comingUp.slice(0, 8).map((s, i) => <SongRow key={s.uri + i} song={s} />)}
  </div>
);
const SongRow = ({ song, lead = "" }: { song: Song; lead?: string }) => (
  <span className="flex min-w-0 flex-1 items-center gap-2.5">
    <Artwork url={song.art} className="h-11 w-11 rounded-[10px]" />
    <span className="min-w-0">
      <span className="block truncate text-[15px] font-semibold leading-tight">{lead + shortTitle(song.title)}</span>
      <span className="block truncate text-[13px] font-medium opacity-85">{song.artist}</span>
    </span>
  </span>
);

function Turntable({ art, playing, share, onTap }: { art: string | null | undefined; playing: boolean; share: number; onTap?: () => void }) {
  return (
    <button type="button" tabIndex={-1} aria-hidden="true" onClick={onTap} className="relative aspect-square h-full max-h-[296px] max-w-full" style={{ containerType: "size" }}>
      <span
        className="absolute inset-0 rounded-full shadow-[0_14px_30px_rgba(0,0,0,.35)]"
        style={{ background: "conic-gradient(transparent, rgba(255,255,255,.16) 60deg, transparent 120deg 180deg, rgba(255,255,255,.12) 240deg, transparent 300deg), repeating-radial-gradient(circle, transparent 0 1.6cqw, rgba(255,255,255,.07) 1.6cqw calc(1.6cqw + 1px)), #15151b" }}
      />
      <span className="absolute inset-1/4 overflow-hidden rounded-full" style={{ animation: "spin-slow 9s linear infinite", animationPlayState: playing ? "running" : "paused" }}>
        <Artwork url={art} className="h-full w-full" />
      </span>
      <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#f4f1ea] shadow" />
      {/* The arm rests beside the record, and moves inwards with the song. */}
      <span className="absolute -right-[8cqw] top-[6cqw] w-11 origin-top transition-transform duration-700" style={{ height: "62cqw", transform: `rotate(${playing ? 21 + 8 * share : 4}deg)`, filter: "drop-shadow(4px 7px 7px rgba(0,0,0,.35))" }}>
        <span className="absolute inset-y-0 left-1/2 w-[7px] -translate-x-1/2 rounded-full bg-gradient-to-r from-[#f7f8fc] to-[#b9bfcc]" />
        <span className="absolute -bottom-5 left-1/2 h-[34px] w-[18px] -translate-x-1/2 rounded bg-[#22242e]" />
        <span className="absolute -top-[22px] left-0 flex h-11 w-11 items-center justify-center rounded-full bg-[#eef0f6]"><span className="h-4 w-4 rounded-full bg-[#3a3e4c]" /></span>
      </span>
    </button>
  );
}

/** White on the album's colours. Drag it, or click where the song should be. */
function Seek({ at, of, onSeek, label, disabled }: { at: number; of: number; onSeek: (s: number) => void; label: string; disabled?: boolean }) {
  const [held, setHeld] = useState<number | null>(null);
  const now = held ?? at;
  const done = () => { if (held !== null) onSeek(held); setHeld(null); };
  return (
    <div>
      <div className="relative h-[34px]">
        <div className="absolute inset-x-0 top-[13px] h-2 rounded-full bg-white/30"><div className="h-full rounded-full bg-white" style={{ width: `${(now / of) * 100}%` }} /></div>
        <span className="pointer-events-none absolute top-[7px] h-5 w-5 rounded-full bg-white shadow-md" style={{ left: `calc((100% - 20px) * ${now / of})` }} />
        <input type="range" aria-label={label} aria-valuetext={clockOf(now)} disabled={disabled} min={0} max={Math.round(of)} step={5} value={Math.round(now)} onChange={(e) => setHeld(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </div>
      <p className="flex justify-between text-[14px] font-semibold tabular-nums"><span>{clockOf(now)}</span><span>{clockOf(of)}</span></p>
    </div>
  );
}

// --- The shelves ---

const IDEAS = [["Late night drive", "Late night drive"], ["Old Emraan films", "Songs from old Emraan Hashmi films"], ["Surprise me", "Surprise me with something I would love but have not played much"]];

function MoodBox() {
  const home = useStore();
  const [text, setText] = useState("");
  const ask = (t: string) => { void home.askMood(t); setText(""); };
  return (
    <section className="card flex shrink-0 flex-col gap-2.5 !p-3.5">
      <form className="flex h-12 items-center gap-2.5 rounded-full bg-track pl-3.5 pr-1" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        {home.moodBusy ? <Spinner className="!h-5 !w-5" /> : <span className="text-[#d63a83]"><Icon name="star" size={22} /></span>}
        <input value={text} disabled={home.moodBusy} maxLength={200} onChange={(e) => setText(e.target.value)} aria-label="What are you in the mood for?" placeholder={home.moodBusy ? "Finding songs" : "What are you in the mood for?"} className="h-full min-w-0 flex-1 bg-transparent text-[17px] font-medium outline-none placeholder:text-ink-muted" />
        <button type="submit" aria-label="Find songs" disabled={text.trim().length < 2 || home.moodBusy} className="press flex h-10 w-11 items-center justify-center rounded-full bg-grad-selection text-white disabled:opacity-40"><Icon name="arrow" size={20} /></button>
      </form>
      <div className="scrollbar-hide flex gap-2 overflow-x-auto">
        {IDEAS.map(([name, words]) => <button key={name} type="button" disabled={home.moodBusy} onClick={() => ask(words)} className="press h-10 shrink-0 rounded-full bg-track px-3.5 text-[14px] font-semibold disabled:opacity-50">{name}</button>)}
      </div>
    </section>
  );
}

/** The first four different covers. */
function covers(songs: Song[]): (string | null)[] {
  const out: (string | null)[] = [];
  for (const s of songs) if (!s.art || !out.includes(s.art)) { out.push(s.art); if (out.length === 4) break; }
  return out;
}

function CrateBox({ crate, onOpen, wide }: { crate: Crate; onOpen: () => void; wide: boolean }) {
  // Four covers standing behind each other in a box; the sizes follow the space, as in the app.
  const w = wide ? "min(calc((100cqw - 28px) / 3 - 14px), calc((100cqh - 52px) / 1.52))" : "calc((100cqw - 28px) / 3 - 14px)";
  return (
    <button type="button" onClick={onOpen} aria-label={`${crate.name}, ${crate.note}`} className="press relative min-w-0" style={{ "--w": w, minHeight: wide ? undefined : `calc(${w} * 1.52 + 52px)` } as React.CSSProperties}>
      {covers(crate.songs).map((art, i) => (
        <span key={i} className="absolute left-1/2 overflow-hidden rounded-[9px] shadow-[0_3px_10px_rgba(0,0,0,.25)]" style={{ zIndex: 4 - i, width: `calc(var(--w) - ${i * 9}px)`, height: `calc(var(--w) - ${i * 9}px)`, bottom: `calc(52px + var(--w) * ${i * 0.17})`, transform: `translateX(-50%) rotate(${[0, 1.6, -1.8, 1][i]}deg)` }}>
          <Artwork url={art} className="h-full w-full" />
          <span className="absolute inset-0 bg-black" style={{ opacity: i * 0.13 }} />
        </span>
      ))}
      <span className="absolute inset-x-0 bottom-0 z-[5] flex h-16 flex-col justify-center rounded-[20px] bg-grad-card px-3.5 text-left shadow-[0_-2px_14px_rgba(50,80,150,.16)] dark:shadow-[0_-2px_14px_rgba(0,0,0,.4)]">
        <span className="truncate text-[16px] font-bold leading-tight">{crate.name}</span>
        <span className="truncate text-[13px] font-medium text-ink-muted">{crate.note}</span>
      </span>
    </button>
  );
}

const TINTS = ["#3557c9", "#d98324", "#1f9a78", "#c2407e", "#7a5cff", "#c4483a"];
function Cassette({ tape }: { tape: Tape }) {
  const home = useStore();
  const tint = TINTS[[...tape.uri].reduce((n, c) => (n + c.codePointAt(0)!) % TINTS.length, 0)];
  return (
    <button type="button" aria-label={`Play ${tape.name}`} disabled={home.musicStarting !== null} onClick={() => home.playWhole(tape)} className="press relative h-28 min-w-0 rounded-[13px] bg-gradient-to-b from-[#3a3d4b] to-[#20222c] px-2.5 pb-[17px] pt-[9px] shadow-[0_5px_16px_rgba(0,0,0,.28)]">
      <span className="flex h-full flex-col overflow-hidden rounded-lg">
        <span className="h-[26px] shrink-0 truncate bg-[#f6f2e8] px-2 text-[13px] font-bold leading-[26px] text-[#1a1d2b]">{tape.name}</span>
        <span className="relative flex min-h-0 flex-1 items-center justify-center">
          <Artwork url={tape.art} className="!absolute inset-0" />
          <span className="absolute inset-0 opacity-45" style={{ background: tint }} />
          <span className="relative flex h-[38px] items-center gap-[34px] rounded-full bg-[#15161d] px-3">
            {[0, 1].map((k) => (
              <svg key={k} viewBox="0 0 27 27" className="h-[27px] w-[27px]" aria-hidden="true"><circle cx="13.5" cy="13.5" r="13.5" fill="#f6f2e8" /><path d="M13.500 4v19M5.300 8.700l16.400 9.600M21.700 8.700 5.300 18.300" stroke="#20222c" strokeWidth="3" strokeLinecap="round" /></svg>
            ))}
          </span>
        </span>
      </span>
      <span className="absolute inset-x-0 bottom-1.5 flex justify-center gap-[26px]">{[0, 1, 2].map((k) => <span key={k} className="h-1.5 w-1.5 rounded-full bg-black/55" />)}</span>
    </button>
  );
}

function ListeningCard({ hours }: { hours: Shelves["hours"] }) {
  const l = listening(hours);
  if (!l) return null;
  const most = Math.max(...hours.minutes);
  return (
    <section className="card flex shrink-0 items-end gap-[18px] !p-4">
      <div className="w-[172px] shrink-0 max-[699px]:w-[130px]">
        <h2 className="text-[19px] font-bold leading-tight">{l.title}</h2>
        <p className="mt-0.5 text-[13px] font-medium text-ink-muted">{l.detail}</p>
      </div>
      <div className="min-w-0 flex-1" aria-hidden="true">
        <div className="flex h-14 items-end gap-1 max-[699px]:gap-0.5">
          {hours.minutes.map((n, i) => <span key={i} className="min-h-1.5 flex-1 rounded-full" style={{ height: `${(n / most) * 100}%`, background: l.loud.has(i) ? "linear-gradient(#ffb04a, #e2553f)" : "rgba(154,123,234,.65)" }} />)}
        </div>
        <p className="mt-1 flex justify-between text-[12px] font-medium text-ink-muted"><span>12 am</span><span>12 pm</span><span>11 pm</span></p>
      </div>
    </section>
  );
}

// --- An open crate ---

function OpenCrate({ shelves, open, onOpen }: { shelves: Shelves; open: string; onOpen: (id: string | null) => void }) {
  const home = useStore();
  const songs = shelves.crates.find((c) => c.id === open)?.songs ?? [];
  const tabs = [...shelves.crates.map((c) => ({ value: c.id, label: c.name })), ...(shelves.albums.length ? [{ value: "albums", label: "Saved albums" }] : []), ...(shelves.tapes.length ? [{ value: "tapes", label: "Tapes" }] : [])];
  return (
    <section className="card flex min-h-[420px] min-w-0 flex-1 flex-col !p-5">
      <div className="flex items-center gap-3.5">
        <button type="button" onClick={() => onOpen(null)} className="press flex min-h-11 shrink-0 items-center gap-1.5 text-[15px] font-bold text-tint"><Icon name="back" size={18} />Back</button>
        <Picks options={tabs} value={open} onChange={onOpen} label="Crates" />
      </div>
      {open === "tapes" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4 py-[18px]">{shelves.tapes.map((t) => <Cassette key={t.uri} tape={t} />)}</div>
      ) : open === "albums" ? (
        <Flow key={open} items={shelves.albums.map((a) => ({ id: a.uri, art: a.art, name: a.name, by: a.by }))} onPlay={(i) => home.playWhole(shelves.albums[i])} />
      ) : (
        <Flow key={open} items={songs.map((s) => ({ id: s.uri, art: s.art, name: shortTitle(s.title), by: s.artist }))} onPlay={(i) => home.playSongs(songs, songs[i])} onMix={() => home.playSongs([...songs].sort(() => Math.random() - 0.5))} />
      )}
    </section>
  );
}

/** Records standing in a row. Drag, use the arrow keys, or click one to bring it to the front. */
function Flow({ items, onPlay, onMix }: { items: { id: string; art: string | null; name: string; by: string }[]; onPlay: (i: number) => void; onMix?: () => void }) {
  const { musicStarting } = useStore();
  const [at, setAt] = useState(() => Math.max(0, Math.min(3, Math.floor((items.length - 1) / 2))));
  const [pull, setPull] = useState(0);
  const from = useRef<{ x: number; moved: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const step = () => Math.min(340, (box.current?.clientHeight ?? 300) * 0.92, (box.current?.clientWidth ?? 600) * 0.5) * 0.38;
  const to = (i: number) => setAt(Math.max(0, Math.min(items.length - 1, i)));
  const spot = at - pull;
  const here = items[at];
  const drop = () => { if (from.current) { to(Math.round(spot)); setPull(0); setTimeout(() => (from.current = null)); } };
  return (
    <>
      <div
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label="Records"
        aria-valuemin={1}
        aria-valuemax={items.length}
        aria-valuenow={at + 1}
        aria-valuetext={here ? `${here.name}, ${here.by}` : ""}
        onKeyDown={(e) => { const d = { ArrowRight: 1, ArrowLeft: -1, PageDown: 5, PageUp: -5 }[e.key]; if (d) { e.preventDefault(); to(at + d); } else if (e.key === "Enter") onPlay(at); }}
        onPointerDown={(e) => { from.current = { x: e.clientX, moved: false }; }}
        onPointerMove={(e) => { if (!from.current || !e.buttons) return; const d = e.clientX - from.current.x; if (Math.abs(d) > 8 && !from.current.moved) { from.current.moved = true; box.current?.setPointerCapture(e.pointerId); } if (from.current.moved) setPull(d / step()); }}
        onPointerUp={drop}
        onPointerCancel={drop}
        className="relative my-3 min-h-[240px] flex-1 touch-pan-y select-none overflow-hidden outline-offset-[-2px]"
        style={{ containerType: "size", maskImage: "linear-gradient(90deg, transparent, #000 6%, #000 94%, transparent)", "--s": "min(340px, 92cqh, 50cqw)" } as React.CSSProperties}
      >
        {items.map((it, i) => {
          const d = i - spot;
          const away = Math.abs(d);
          if (away >= 5.5) return null;
          const turn = Math.max(-1, Math.min(1, d));
          return (
            <span
              key={it.id + i}
              onClick={() => { if (from.current?.moved) return; if (i === at) onPlay(i); else to(i); }}
              className={cn("absolute left-1/2 top-1/2 block cursor-pointer overflow-hidden rounded-[14px] shadow-[0_9px_24px_rgba(0,0,0,.35)]", !pull && "transition-all duration-300")}
              style={{ width: "var(--s)", height: "var(--s)", zIndex: 100 - Math.round(away * 10), opacity: away > 4.5 ? 5.5 - away : 1, transform: `translate(-50%, -50%) translateX(calc(var(--s) * ${0.43 * turn + 0.38 * d})) perspective(900px) rotateY(${-48 * turn}deg) scale(${1.06 - 0.14 * Math.min(1, away)})` }}
            >
              <Artwork url={it.art} className="h-full w-full" />
              <span className="absolute inset-0 bg-black" style={{ opacity: Math.min(0.4, away * 0.12) }} />
            </span>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="mr-auto min-w-0 max-[699px]:w-full"><p className="truncate text-[21px] font-bold leading-tight">{here?.name}</p><p className="truncate text-[15px] font-medium text-ink-muted">{here?.by}</p></div>
        {onMix && <Pill icon="shuffle" onClick={onMix} disabled={musicStarting !== null}>Shuffle</Pill>}
        <Pill icon="play" main onClick={() => here && onPlay(at)} disabled={musicStarting !== null}>Play this record</Pill>
      </div>
    </>
  );
}

const Pill = ({ icon, main, onClick, disabled, children }: { icon: IconName; main?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) => (
  <button type="button" onClick={onClick} disabled={disabled} className={cn("press flex h-[50px] items-center gap-2 rounded-full px-5 text-[16px] font-bold disabled:opacity-50", main ? "bg-grad-selection text-white" : "bg-track")}><Icon name={icon} size={19} />{children}</button>
);
