"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "@/components/Popup";
import { DimSlider, Spinner } from "@/components/kit";
import { Icon, Segmented, type IconName } from "@/components/ui";
import { cinema, rowKey, useCinema } from "@/lib/cinema";
import { clockText } from "@/lib/clock";
import { doing, filmArt, filmClock, filmDay, filmFacts, filmNote, nextPart, outText, partAfter, partOf, seriesName, skippable, type Coming, type Film, type Going, type Part, type Playing } from "@/lib/films";
import { pollWhileShown } from "@/lib/poll";
import { store, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const GOLD = "#ffc14d";
const later = (minutes: number) => clockText(new Date(Date.now() + minutes * 60_000));

/** Counts along with the film, once a second. */
function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => pollWhileShown(() => set((n) => n + 1), ms, { now: false }), [ms]);
}

export function FilmPicture({ src, className }: { src: string | null; className?: string }) {
  const [bad, setBad] = useState<string | null>(null);
  return (
    <span aria-hidden="true" className={cn("relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#8c9bc4] to-[#566391] text-white/85", className)}>
      <Icon name="film" size={34} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && bad !== src && <img key={src} src={src} alt="" loading="lazy" draggable={false} onError={() => setBad(src)} className="absolute inset-0 h-full w-full object-cover" />}
    </span>
  );
}

/** The title as its own lettering, or in plain words when there is none. */
function FilmLogo({ id, title, className }: { id: string | null | undefined; title: string; className?: string }) {
  const [bad, setBad] = useState<string | null>(null);
  if (!id || bad === id) return <h2 className="line-clamp-2 max-w-[420px] text-[32px] font-bold leading-tight">{title}</h2>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={filmArt("logo", id)!} alt={title} onError={() => setBad(id)} className={cn("max-h-[104px] max-w-[250px] object-contain object-left-bottom drop-shadow-[0_0_8px_rgba(0,0,0,.5)]", className)} />;
}

export function MovieLights({ icon }: { icon?: boolean }) {
  const home = useStore();
  const m = home.modes.find((x) => x.id === "movie");
  if (!m) return null;
  const on = home.mode === "movie";
  return icon ? (
    <button type="button" aria-label="Movie lights" title="Movie lights" aria-pressed={on} onClick={() => home.run(m)} className={cn("press flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full", on ? "bg-[#ffdfa0] text-[#6a3200]" : "bg-white/20")}><Icon name="light" size={22} /></button>
  ) : (
    <button type="button" aria-pressed={on} onClick={() => home.run(m)} className="press flex min-h-[50px] w-full flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#ffdfa0] px-3 text-[15px] font-bold text-[#6a3200]"><Icon name="light" size={20} />{on ? "Movie lights on" : "Movie lights"}</button>
  );
}

// --- The front ---

/** What was left half seen, one picture at a time. */
export function CarryOn() {
  const c = useCinema();
  const on = c.screen?.playing?.id;
  const list = (c.shelf?.continue ?? []).filter((g) => g.id !== on).slice(0, 6);
  const [at, setAt] = useState(0);
  const row = useRef<HTMLDivElement>(null);
  const pick = c.rows[rowKey("all", null)]?.find((f) => f.id !== on);
  if (list.length === 0)
    return pick ? (
      <Hero id={pick.id} title={pick.title} onOpen={() => c.show(pick)}>
        <p className="line-clamp-2 text-[19px] font-bold">{pick.reason ?? "Picked for you"}</p>
        <div className="mt-3.5 flex"><HeroPill icon="play" solid onClick={() => c.show(pick)}>Have a look</HeroPill></div>
      </Hero>
    ) : <div className="flex h-full items-center justify-center rounded-card bg-gradient-to-br from-[#1c3f8f] to-[#141d45] text-white"><Spinner /></div>;
  const go = (i: number) => row.current?.scrollTo({ left: i * row.current.clientWidth, behavior: "smooth" });
  return (
    <div className="relative h-full overflow-hidden rounded-card">
      <div ref={row} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))} className="scrollbar-hide flex h-full snap-x snap-mandatory overflow-x-auto">
        {list.map((g) => <Left key={g.id} g={g} />)}
      </div>
      {list.length > 1 && (
        <div className="absolute bottom-3 right-4 flex">
          {list.map((g, i) => (
            <button key={g.id} type="button" aria-label={`Show ${g.title}`} aria-current={i === at} onClick={() => go(i)} className="flex h-8 items-center px-1"><span className={cn("h-[7px] rounded-full bg-white transition-all", i === at ? "w-5" : "w-[7px] opacity-45")} /></button>
          ))}
        </div>
      )}
    </div>
  );
}
function Left({ g }: { g: Going }) {
  useTick(60_000);
  const part = g.season != null && g.episode != null ? { season: g.season, episode: g.episode } : {};
  return (
    <Hero id={g.id} title={g.title} onOpen={() => cinema.show({ id: g.id, type: g.type, title: g.title })}>
      {g.season != null && g.episode != null && <p className="mb-0.5 text-[16px] font-semibold">Season {g.season}, episode {g.episode}</p>}
      {g.resume && g.minutesLeft ? (
        <>
          <p className="text-[19px] font-bold">{g.minutesLeft} minute{g.minutesLeft === 1 ? "" : "s"} left, done by {later(g.minutesLeft)}</p>
          <div aria-hidden="true" className="mt-2.5 h-2 max-w-[300px] overflow-hidden rounded-full bg-white/30"><div className="h-full min-w-2 rounded-full bg-white" style={{ width: `${Math.min(1, g.progress ?? 0) * 100}%` }} /></div>
        </>
      ) : <p className="text-[19px] font-bold">Up next for you</p>}
      <div className="mt-4 flex flex-wrap gap-2.5">
        <HeroPill icon="play" solid onClick={() => cinema.play(g.id, g.type, g.title, part)}>{g.resume ? "Carry on" : "Play"}</HeroPill>
        {g.resume && <HeroPill icon="refresh" onClick={() => cinema.play(g.id, g.type, g.title, { ...part, fromStart: true })}>From the start</HeroPill>}
      </div>
    </Hero>
  );
}
const Hero = ({ id, title, onOpen, children }: { id: string; title: string; onOpen: () => void; children: ReactNode }) => (
  <div className="relative h-full w-full shrink-0 snap-start overflow-hidden rounded-card text-white">
    <button type="button" aria-label={`About ${title}`} onClick={onOpen} className="absolute inset-0"><FilmPicture src={filmArt("background", id)} className="h-full w-full" /></button>
    <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(transparent 50%, rgba(10,16,36,.55)), linear-gradient(90deg, rgba(10,16,36,.88), rgba(10,16,36,.3), rgba(10,16,36,.15))" }} />
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between gap-2 p-[26px] max-[699px]:p-5 [&_button]:pointer-events-auto">
      <FilmLogo id={id} title={title} className="max-[699px]:max-h-20" />
      <div>{children}</div>
    </div>
  </div>
);
const HeroPill = ({ icon, solid, onClick, children }: { icon: IconName; solid?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className={cn("press flex h-[54px] items-center gap-2 rounded-full px-5 text-[17px] font-bold max-[699px]:h-12 max-[699px]:text-[15px]", solid ? "bg-white text-[#14213f] [&_path]:fill-current" : "bg-white/20 backdrop-blur-md")}><Icon name={icon} size={19} />{children}</button>
);

export function ComingRow({ e }: { e: Coming }) {
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={() => cinema.show({ id: e.id, type: "series", title: e.title })} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
        <FilmPicture src={filmArt("poster", e.id)} className="h-[71px] w-12 shrink-0 rounded-[11px]" />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold">{e.title}</span>
          <span className="block truncate text-[13px] text-ink-muted">S{e.season}, episode {e.episode}</span>
          <span className={cn("block text-[13px] font-bold", e.out ? "text-ok" : "text-ink-muted")}>{e.out ? "Out now" : (filmDay(e.airs) ?? "Soon")}</span>
        </span>
      </button>
      {e.out && <button type="button" aria-label={`Play ${e.title}`} onClick={() => cinema.play(e.id, "series", e.title, { season: e.season, episode: e.episode })} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-grad-selection text-white [&_path]:fill-current"><Icon name="play" size={18} /></button>}
    </div>
  );
}

export const PosterCard = ({ film, className }: { film: Film; className?: string }) => (
  <button type="button" onClick={() => cinema.show(film)} aria-label={`${film.title}, ${filmNote(film)}`} className={cn("press block min-w-0 text-left", className)}>
    <FilmPicture src={filmArt("poster", film.id)} className="aspect-[1/1.42] w-full rounded-[17px] shadow-[0_5px_16px_rgba(0,0,0,.18)]" />
    <span className="mt-1.5 block truncate text-[15px] font-semibold leading-snug">{film.title}</span>
    <span className="block truncate text-[14px] font-medium text-ink-muted">{filmNote(film)}</span>
  </button>
);

// --- The remote ---

function FilmLine({ p, times }: { p: Playing; times?: boolean }) {
  const c = useCinema();
  useTick();
  const [held, setHeld] = useState<number | null>(null);
  const d = Math.max(1, p.duration);
  const now = held ?? c.position(p);
  const pct = (s: number) => `${Math.min(1, s / d) * 100}%`;
  const done = () => { if (held !== null) c.seek(held); setHeld(null); };
  return (
    <div className="min-w-0 flex-1">
      <div className="relative h-11">
        <div className="absolute inset-x-0 top-[18px] h-2 overflow-hidden rounded-full bg-white/30">
          {p.segments.filter((m) => m.type !== "postcredits" && m.end).map((m) => <span key={m.type + m.start} className="absolute inset-y-0 min-w-[5px]" style={{ left: pct(m.start), width: pct(m.end! - m.start), background: GOLD }} />)}
          <span className="absolute inset-y-0 left-0 rounded-full bg-white" style={{ width: pct(now) }} />
        </div>
        <span className="pointer-events-none absolute top-3 h-5 w-5 rounded-full bg-white shadow-md" style={{ left: `calc((100% - 20px) * ${Math.min(1, now / d)})` }} />
        <input type="range" aria-label="Position" aria-valuetext={filmClock(now)} disabled={p.duration <= 0} min={0} max={Math.round(d)} step={10} value={Math.round(now)} onChange={(e) => setHeld(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </div>
      {times && <p className="flex justify-between text-[15px] font-semibold tabular-nums"><span>{filmClock(now)}</span><span>{filmClock(p.duration)}</span></p>}
    </div>
  );
}
/** Shows itself only while there is something to skip. */
function SkipButton({ p, big }: { p: Playing; big?: boolean }) {
  useTick();
  const s = skippable(p, cinema.position(p));
  if (!s) return null;
  return <button type="button" onClick={() => cinema.seek(s.to)} className={cn("press flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full font-bold text-[#3d2400]", big ? "h-[60px] px-6 text-[19px]" : "h-[46px] px-4 text-[15px]")} style={{ background: GOLD }}><Icon name="next" size={big ? 22 : 18} />{s.name}</button>;
}
const PauseButton = ({ p, size }: { p: Playing; size: number }) => (
  <button type="button" aria-label={p.paused ? "Play" : "Pause"} onClick={() => cinema.pause()} className="press relative flex shrink-0 items-center justify-center rounded-full bg-white text-[#14213f] [&_path]:fill-current" style={{ width: size, height: size }}>
    <Icon name={p.paused ? "play" : "pausefill"} size={size * 0.45} />
    {doing(p) === "Loading" && <span aria-hidden="true" className="absolute -inset-1.5 animate-spin rounded-full border-4 border-transparent" style={{ borderTopColor: GOLD }} />}
  </button>
);
const Jump = ({ by, size }: { by: number; size: number }) => (
  <button type="button" aria-label={by < 0 ? `Back ${-by} seconds` : `Forward ${by} seconds`} onClick={() => cinema.jump(by)} className="press relative flex shrink-0 items-center justify-center" style={{ width: size + 24, height: size + 24 }}>
    <Icon name={by < 0 ? "rewind" : "ahead"} size={size * 1.25} />
    <span className="absolute text-[11px] font-bold" style={{ fontSize: size * 0.36 }}>{Math.abs(by)}</span>
  </button>
);

export function PlayerBar({ onOpen }: { onOpen: () => void }) {
  const c = useCinema();
  const s = c.starting;
  const p = c.screen?.playing;
  return (
    <section aria-label="Playing" className="appear flex min-h-[84px] shrink-0 items-center gap-3.5 rounded-[24px] bg-gradient-to-r from-[#1c3f8f] to-[#141d45] px-3 py-2 text-white max-[699px]:flex-wrap">
      {s ? (
        <>
          <FilmPicture src={filmArt("background", s.id)} className="h-[62px] w-[104px] shrink-0 rounded-[13px]" />
          <div className="min-w-0 flex-1"><p className="truncate text-[16px] font-bold">{s.name}</p><p className="truncate text-[14px] opacity-90">Finding the best version for {c.screens?.find((x) => x.id === s.screen)?.name ?? "the screen"}</p></div>
          <Spinner className="mr-2 !opacity-100" />
          <MovieLights icon />
        </>
      ) : p ? (
        <>
          <button type="button" onClick={onOpen} aria-label={`${p.title}, open the full remote`} className="press flex min-w-0 items-center gap-3.5 text-left">
            <FilmPicture src={filmArt("background", p.id)} className="h-[62px] w-[104px] shrink-0 rounded-[13px] max-[1000px]:hidden" />
            <span className="w-[190px] min-w-0"><span className="block truncate text-[16px] font-bold">{p.title}</span><span className="block truncate text-[14px] opacity-90">{doing(p) === "Loading" ? "Loading on " : p.episode != null ? `Episode ${p.episode} on ` : "On "}{c.screen?.name}</span></span>
          </button>
          <div className="min-w-0 flex-1 max-[699px]:order-last max-[699px]:w-full max-[699px]:flex-none"><FilmLine p={p} /></div>
          <div className="ml-auto flex items-center gap-2.5"><Jump by={-10} size={22} /><PauseButton p={p} size={52} /><SkipButton p={p} /><MovieLights icon /></div>
        </>
      ) : null}
    </section>
  );
}

export function FullRemote({ onClose }: { onClose: () => void }) {
  const c = useCinema();
  const p = c.screen?.playing;
  if (!p) return null;
  const glass = "press flex h-11 items-center gap-2 rounded-full bg-white/20 px-4 text-[15px] font-bold backdrop-blur-md";
  const v = Math.round(p.volume ?? 0);
  return (
    <div className="appear flex min-h-[560px] flex-1 flex-col gap-3.5">
      <section className="relative min-h-[420px] flex-1 overflow-hidden rounded-card text-white">
        <FilmPicture src={filmArt("background", p.id)} className="!absolute inset-0" />
        <div className="absolute inset-0" style={{ background: "linear-gradient(rgba(10,16,36,.4), rgba(10,16,36,.25), rgba(10,16,36,.93))" }} />
        <div className="absolute inset-0 flex flex-col p-7 max-[699px]:p-4">
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={onClose} className={glass}><Icon name="back" size={18} />Back</button>
            <p className="flex min-w-0 items-center gap-2 pl-2 text-[15px] font-bold"><Icon name="display" size={19} /><span className="truncate">{doing(p)} on {c.screen?.name}</span></p>
            <button type="button" onClick={() => c.stop()} className={cn(glass, "ml-auto")}><Icon name="stop" size={16} />Stop</button>
          </div>
          <div className="mt-auto flex items-end justify-between gap-3"><div className="flex min-w-0 flex-col gap-2"><FilmLogo id={p.id} title={p.title} />{partOf(p) && <p className="text-[19px] font-semibold">{partOf(p)}</p>}</div><SkipButton p={p} big /></div>
          <div className="pt-2.5"><FilmLine p={p} times /></div>
          <div className="flex items-center justify-center gap-7"><Jump by={-10} size={32} /><PauseButton p={p} size={88} /><Jump by={30} size={32} /></div>
        </div>
      </section>
      <div className="grid shrink-0 gap-3.5 min-[700px]:grid-cols-3 [&>*]:min-h-[130px]">
        <section className="card"><h3 className="mb-3.5 flex justify-between text-[17px] font-bold tabular-nums"><span>Volume</span><span>{v}%</span></h3><div className="flex"><DimSlider value={v} label="Volume" fill="var(--hb-selection)" thumb="#fff" onChange={(x) => c.setVolume(x)} /></div></section>
        <Following p={p} />
        <section className="card flex flex-col gap-3"><h3 className="card-title">Room</h3><MovieLights /></section>
      </div>
    </div>
  );
}
function Following({ p }: { p: Playing }) {
  const c = useCinema();
  useTick(30_000);
  if (p.id && p.season != null && p.episode != null) {
    const n = c.following && partAfter(c.following, p.season, p.episode);
    const words = n ? (n.out ? `Episode ${n.episode}${n.name ? `, ${n.name}` : ""}` : `Episode ${n.episode}, ${outText(n.airs)}`) : c.following ? "This is the last one" : "";
    return (
      <button type="button" disabled={!n?.out} onClick={() => n && c.play(p.id!, "series", p.title, { season: n.season, episode: n.episode })} className="card press flex items-center gap-3.5 text-left">
        <FilmPicture src={filmArt("poster", p.id)} className="h-[92px] w-[62px] shrink-0 rounded-[13px]" />
        <span className="min-w-0 flex-1"><span className="block text-[17px] font-bold">Next episode</span><span className="line-clamp-2 text-[14px] font-medium text-ink-muted">{words}</span></span>
        {n?.out && <span className="text-tint [&_path]:fill-current"><Icon name="play" size={20} /></span>}
      </button>
    );
  }
  const left = Math.max(0, p.duration - c.position(p)) / 60;
  return <section className="card flex flex-col justify-center gap-1"><p className="text-[19px] font-bold">{p.duration > 0 ? `Done by ${later(left)}` : "Playing"}</p>{p.duration > 0 && <p className="text-[15px] font-medium text-ink-muted">{Math.floor(left)} minutes left</p>}</section>;
}

// --- One title ---

/** The card that opens over the page: one Play button, never a list of versions. */
export function FilmPopup() {
  const film = useCinema().open;
  return film ? <FilmCard key={film.id} film={film} /> : null;
}
function FilmCard({ film }: { film: Film }) {
  const c = useCinema();
  const k = c.card;
  const series = film.type === "series";
  const [season, setSeason] = useState<number | null>(null);
  const [picked, setPicked] = useState<Part | null>(null);
  const [hidden, setHidden] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const n = k && nextPart(k);
    if (n) { setPicked((old) => old ?? n); setSeason((old) => old ?? n.season); }
  }, [k]);
  useEffect(() => { list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "center" }); }, [season]);
  const parts = k?.episodes ?? [];
  const seasons = [...new Set(parts.map((e) => e.season))].sort((a, b) => a - b);
  const same = (a: { season?: number | null; episode?: number | null } | null, b: { season?: number | null; episode?: number | null } | null) => a?.season === b?.season && a?.episode === b?.episode;
  const carry = k?.resume === true && (!picked || same(picked, k));
  const verb = carry ? "Carry on" : "Play";
  const on = c.screen?.name;
  const close = <button type="button" aria-label="Close" onClick={() => c.show(null)} className="press absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white"><Icon name="close" size={20} /></button>;

  const about = (
    <div className="flex flex-col gap-3">
      <p className="text-[15px] font-semibold text-ink-muted">{filmFacts(film, k)}</p>
      {k?.overview ? <p className="line-clamp-[9] text-[17px] leading-relaxed">{k.overview}</p> : c.cardProblem ? <p className="text-[16px]">{c.cardProblem}</p> : !k ? <Spinner className="my-4" /> : null}
    </div>
  );
  const small = "press flex min-h-[50px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-track px-3 text-[15px] font-bold disabled:opacity-60";
  const buttons = (
    <>
      <button type="button" disabled={!on} onClick={() => c.play(film.id, film.type, film.title, picked ? { season: picked.season, episode: picked.episode } : {})} className="press flex min-h-[60px] w-full shrink-0 items-center justify-center gap-2 rounded-[20px] bg-grad-selection px-3 text-[18px] font-bold text-white disabled:opacity-55">
        <Icon name={on ? "play" : "display"} size={20} /><span className="truncate">{on ? `${verb}${series && picked ? ` episode ${picked.episode}` : ""} on ${on}` : "Open Cinema on the Mac first"}</span>
      </button>
      <div className="flex shrink-0 flex-wrap gap-2.5">
        <button type="button" disabled={k?.saved !== false} onClick={() => c.save(film)} className={small}><Icon name={k?.saved ? "check" : "plus"} size={19} />{k?.saved ? "Saved" : "Save"}</button>
        <button type="button" className={small} onClick={async () => { const undo = hidden; setHidden(!undo); if (!(await c.dismiss(film, undo))) setHidden(undo); else if (!undo) store.say(`${film.title} won’t be suggested again`); }}>{hidden ? "Undo" : "Not for me"}</button>
        <div className="flex min-w-[150px] flex-1"><MovieLights /></div>
      </div>
    </>
  );

  if (!series)
    return (
      <Modal label={film.title} onClose={() => c.show(null)} className="relative w-full max-w-[740px] bg-card">
        {close}
        <div className="relative h-[300px] text-white max-[699px]:h-[210px]"><FilmPicture src={filmArt("background", film.id)} className="h-full w-full" /><div className="absolute inset-0 bg-gradient-to-b from-transparent from-50% to-black/70" /><div className="absolute bottom-6 left-6"><FilmLogo id={film.id} title={film.title} /></div></div>
        <div className="flex flex-col gap-4 p-[26px] max-[699px]:p-5">{about}{buttons}<p className="flex items-center gap-2 text-[14px] font-medium text-ink-muted"><Icon name="check" size={18} />Picks the best version that plays smoothly</p></div>
      </Modal>
    );
  return (
    <Modal label={film.title} onClose={() => c.show(null)} className="relative w-full max-w-[860px] bg-card">
      {close}
      <div className="flex h-[min(600px,calc(100dvh-56px))]">
        <FilmPicture src={filmArt("poster", film.id)} className="w-[38%] shrink-0 max-[699px]:hidden" />
        <div className="flex min-w-0 flex-1 flex-col gap-3.5 p-6 max-[699px]:p-4">
          <h2 className="flex min-h-[44px] shrink-0 items-center pr-14 text-[26px] font-bold leading-tight"><span className="line-clamp-2">{film.title}</span></h2>
          {seasons.length > 1 && (seasons.length < 4 ? (
            <Segmented className="shrink-0" label="Season" value={String(season)} onChange={(s) => setSeason(Number(s))} options={seasons.map((s) => ({ value: String(s), label: seriesName(s) }))} />
          ) : (
            <select aria-label="Season" value={season ?? ""} onChange={(e) => setSeason(Number(e.target.value))} className="field !h-11 shrink-0 self-start !rounded-full font-semibold">{seasons.map((s) => <option key={s} value={s}>{seriesName(s)}</option>)}</select>
          ))}
          <div ref={list} className="scrollbar-hide flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
            {parts.length === 0 ? about : parts.filter((e) => e.season === season).map((e) => {
              const mine = same(e, picked);
              const words = !e.out ? outText(e.airs).replace(/^./, (x) => x.toUpperCase()) : e.watched ? "Watched" : k?.resume && same(e, k) ? `${k.minutesLeft ?? 0} minutes left` : "Not seen yet";
              return (
                <button key={e.episode} type="button" aria-pressed={mine} disabled={!e.out} onClick={() => setPicked(e)} className={cn("press flex min-h-16 shrink-0 items-center gap-3 rounded-[18px] px-3 text-left disabled:opacity-60", mine && "bg-track")}>
                  <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[18px] font-bold", mine ? "bg-grad-selection text-white" : "bg-track")}>{e.episode}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-semibold">{e.name || `Episode ${e.episode}`}</span><span className="block text-[14px] font-medium text-ink-muted">{words}</span></span>
                  {(!e.out || e.watched) && <span className="text-ink-muted"><Icon name={e.out ? "check" : "clock"} size={19} /></span>}
                </button>
              );
            })}
          </div>
          {buttons}
        </div>
      </div>
    </Modal>
  );
}
