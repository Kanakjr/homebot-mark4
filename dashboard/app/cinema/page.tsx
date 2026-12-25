"use client";

import { useEffect, useState } from "react";
import { CarryOn, ComingRow, FilmPopup, FullRemote, PlayerBar, PosterCard } from "@/components/Cinema";
import { Popover } from "@/components/Popup";
import { PageTitle, Picks, Spinner } from "@/components/kit";
import { Icon, Segmented } from "@/components/ui";
import { cinema, rowKey, useCinema } from "@/lib/cinema";
import type { Film } from "@/lib/films";
import { cn } from "@/lib/utils";

const MOODS = [["all", "All"], ["scary", "Scary"], ["funny", "Funny"], ["hindi", "Hindi"], ["short", "Under 2 hours"], ["anime", "Anime"], ["saved", "Saved"]].map(([value, label]) => ({ value, label }));

/** Asks again and again while the page is open and looked at. */
function useEvery(ask: () => Promise<void>, seconds: number) {
  useEffect(() => {
    void ask();
    const t = setInterval(() => document.visibilityState === "visible" && void ask(), seconds * 1000);
    return () => clearInterval(t);
  }, [ask, seconds]);
}

export default function CinemaPage() {
  const c = useCinema();
  const [mood, setMood] = useState("all");
  const [kind, setKind] = useState("both");
  const [all, setAll] = useState(false);
  const [remote, setRemote] = useState(false);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const playing = c.screen?.playing;
  useEvery(c.loadShelf, c.shelf ? 300 : 15);
  useEvery(c.loadScreens, c.starting ? 1.5 : playing ? 3 : 5);
  useEffect(() => {
    const t = text.trim();
    const timer = setTimeout(() => { setQuery(t.length >= 2 ? t : ""); if (t.length >= 2) setRemote(false); }, t.length >= 2 ? 450 : 0);
    return () => clearTimeout(timer);
  }, [text]);
  const type = all ? ({ films: "movie", series: "series" }[kind] ?? null) : null;
  useEffect(() => void c.loadRow(mood, type, query), [c, mood, type, query]);
  const on = Boolean(playing || c.starting);
  useEffect(() => { if (!on) setRemote(false); }, [on]);
  useEffect(() => () => cinema.show(null), []);

  const key = rowKey(mood, type, query);
  const films = (show: (list: Film[]) => React.ReactNode) => {
    const list = c.rows[key];
    if (list?.length) return show(list);
    return (
      <div className="flex min-h-[200px] flex-1 flex-col items-center justify-center gap-3 text-[16px] font-medium text-ink-muted">
        {list ? (query ? "No film or series with that name." : mood === "saved" ? "Nothing saved yet. Click a film, then Save." : "Nothing here tonight. Try another one.") : c.failed.has(key) ? <>These didn’t load.<button type="button" className="btn" onClick={() => void c.loadRow(mood, type, query, true)}>Try again</button></> : <Spinner />}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-[760px] flex-col gap-3.5 max-[699px]:h-auto">
      <PageTitle
        right={
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2.5">
            <label className="flex h-[46px] w-full items-center gap-2.5 rounded-full bg-nav pl-4 pr-1.5 min-[700px]:w-[330px]">
              <Icon name="search" size={20} />
              <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Search films and series" placeholder="Search films and series" className="min-w-0 flex-1 bg-transparent text-[16px] font-medium outline-none placeholder:text-ink-muted" />
              {text && <button type="button" aria-label="Clear the search" onClick={() => setText("")} className="press flex h-10 w-10 items-center justify-center"><Icon name="close" size={17} /></button>}
            </label>
            <Popover right button={(open) => <button type="button" onClick={open} aria-label={`Play on ${c.screen?.name ?? "no screen"}`} className="press flex h-[46px] max-w-[210px] items-center gap-2 rounded-full bg-nav px-4 text-[15px] font-bold"><Icon name={c.screen?.desktop === false ? "phone" : "display"} size={20} /><span className="truncate">{c.screen?.name ?? "No screen"}</span></button>}>
              {(close) => (
                <div className="flex flex-col gap-2">
                  <h3 className="card-title">Play on</h3>
                  {!c.screens?.length && <p className="text-[15px] text-ink-muted">Open Cinema on the Mac or a phone to play there.</p>}
                  {c.screens?.map((s) => <button key={s.id} type="button" aria-pressed={s.id === c.screen?.id} onClick={() => { c.choose(s.id); close(); }} className={cn("press min-h-[50px] truncate rounded-[17px] px-4 text-left text-[16px] font-semibold", s.id === c.screen?.id ? "bg-grad-selection text-white" : "bg-track")}>{s.name}</button>)}
                </div>
              )}
            </Popover>
          </div>
        }
      >
        Cinema
      </PageTitle>
      {c.problem ? (
        <div className="card flex flex-1 flex-col items-center justify-center gap-3.5 text-center text-[17px] font-medium"><Icon name="film" size={40} />{c.problem}<button type="button" className="btn-main" onClick={() => void c.loadShelf()}>Try again</button></div>
      ) : remote && playing && !c.starting ? (
        <FullRemote onClose={() => setRemote(false)} />
      ) : (
        <>
          {all || query ? (
            <section className="card flex min-h-0 flex-1 flex-col gap-4 !p-5">
              <div className="flex shrink-0 flex-wrap items-center gap-3.5">
                <button type="button" onClick={() => { setAll(false); setText(""); setQuery(""); }} className="press flex min-h-11 items-center gap-1.5 text-[15px] font-bold text-tint"><Icon name="back" size={18} />Back</button>
                {query ? <h2 className="truncate text-[20px] font-bold">Results for “{query}”</h2> : (
                  <>
                    <div className="min-w-0 flex-1"><Picks options={MOODS} value={mood} onChange={setMood} label="Mood" /></div>
                    <Segmented className="w-[220px]" label="Kind" value={kind} onChange={setKind} options={[{ value: "both", label: "Both" }, { value: "films", label: "Films" }, { value: "series", label: "Series" }]} />
                  </>
                )}
              </div>
              {films((list) => <div key={key} className="scrollbar-hide -mx-2 grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-x-3.5 gap-y-5 overflow-y-auto px-2 pb-3.5 min-[700px]:grid-cols-4 min-[1100px]:grid-cols-6 min-[1700px]:grid-cols-9">{list.map((f) => <PosterCard key={f.id} film={f} />)}</div>)}
            </section>
          ) : (
            <>
              <div className="flex shrink-0 gap-3.5 max-[699px]:flex-col min-[700px]:h-[318px]">
                <div className="min-w-0 flex-1 max-[699px]:h-[290px] max-[699px]:flex-none"><CarryOn /></div>
                <section className="card flex flex-col gap-3 min-[700px]:w-[256px]">
                  <h2 className="card-title">New episodes</h2>
                  {c.shelf?.episodes.slice(0, 3).map((e) => <ComingRow key={`${e.id}${e.season}${e.episode}`} e={e} />)}
                  {c.shelf?.episodes.length === 0 && <p className="text-[15px] text-ink-muted">Nothing in the next two weeks for the series you watch.</p>}
                </section>
              </div>
              <section className="card flex min-h-[300px] min-w-0 flex-1 flex-col gap-3 !pr-0">
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 pr-[18px]">
                  <h2 className="text-[20px] font-bold">For you tonight</h2>
                  <button type="button" onClick={() => setAll(true)} className="press mr-auto flex min-h-11 items-center gap-1.5 text-[14px] font-bold text-tint">See all<Icon name="chevron" size={15} /></button>
                  <Picks small options={MOODS.slice(0, 5)} value={mood} onChange={setMood} label="Mood" />
                </div>
                <div className="flex min-h-0 flex-1" style={{ containerType: "size" }}>
                  {/* One row, or two where the window is tall: the posters take the height there is. */}
                  {films((list) => (
                    <div key={key} className="poster-rows scrollbar-hide">
                      {list.map((f) => <PosterCard key={f.id} film={f} />)}
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
          {on && <PlayerBar onOpen={() => setRemote(true)} />}
        </>
      )}
      <FilmPopup />
    </div>
  );
}
