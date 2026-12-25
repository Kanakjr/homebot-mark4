"use client";

import { useEffect } from "react";
import { Icon } from "@/components/ui";
import { clockText, dateText, useNow } from "@/lib/clock";
import { store, useStore } from "@/lib/store";

/** The full-screen moments: the rest screen, the welcome, the message at the top, and the offline line. */
export function RestScreen({ onWake }: { onWake: () => void }) {
  const home = useStore();
  const now = useNow();
  useEffect(() => {
    const key = (e: KeyboardEvent) => ["Escape", "Enter", " "].includes(e.key) && !(e.target instanceof HTMLButtonElement) && onWake();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onWake]);
  // Drifts a little each minute so a still clock never marks the screen.
  const turn = ((now?.getMinutes() ?? 0) / 60) * 2 * Math.PI;
  const line = home.frozen || home.inside === null ? home.summary : `${home.summary}, ${home.inside}° inside`;
  return (
    <div className="appear fixed inset-0 z-[70] cursor-pointer text-[#f3f6ff]" style={{ background: "linear-gradient(135deg, #0c1430, #070b1c, #17132e)" }} onClick={() => { store.expect(false); onWake(); }}>
      <button type="button" className="sr-only" autoFocus>
        Open the dashboard
      </button>
      <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center" style={{ transform: `translate(${Math.sin(turn) * 24}px, ${Math.cos(turn) * 18}px)` }}>
        <p className="font-bold leading-none tracking-[-0.03em]" style={{ fontSize: "min(210px, 24vw)" }}>{now && clockText(now)}</p>
        <p className="text-[26px] font-medium">{now && dateText(now)}</p>
        <p className="mt-2 text-[20px] text-[#a9b8dc]">{line}</p>
      </div>
      {home.doorText !== "No reading" && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); home.expect(!home.expecting); }}
          className="press absolute bottom-[34px] left-1/2 flex min-h-12 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full px-5 text-[16px] font-semibold"
          style={{ background: `rgb(255 255 255 / ${home.expecting ? 0.2 : 0.09})` }}
        >
          <Icon name={home.expecting ? "check" : "door"} />
          {home.expecting ? "I’ll welcome you back" : "Welcome me back"}
        </button>
      )}
    </div>
  );
}

/** The first thing on the screen after the door opens: hello, the room as it is, then the dashboard. */
export function Welcome({ onDone }: { onDone: () => void }) {
  const home = useStore();
  useEffect(() => {
    const t = setTimeout(onDone, 5000);
    return () => clearTimeout(t);
  }, [onDone]);
  const h = new Date().getHours();
  const hello = h < 5 ? "Welcome back" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const lamps = home.lampsOn === 0 ? null : home.lampsOn === 1 ? (home.lamps.length === 1 ? "the lamp is on" : "one lamp is on") : "the lamps are on";
  const news = [home.inside === null ? null : `it’s ${home.inside}° inside`, lamps].filter(Boolean).join(" and ");
  return (
    <button type="button" onClick={onDone} className="appear fixed inset-0 z-[80] flex flex-col items-start justify-center gap-3.5 p-[60px] text-left text-white" style={{ background: "linear-gradient(135deg, #ffc98a, #f58a78, #7a5cff)" }}>
      <span className="rise max-w-[820px] text-[clamp(44px,7vw,84px)] font-bold leading-none tracking-[-2.5px]">{hello + (home.person ? `, ${home.person}` : "")}</span>
      {news && <span className="rise max-w-[820px] text-[28px] font-medium" style={{ animationDelay: "0.8s" }}>{news[0].toUpperCase() + news.slice(1)}.</span>}
    </button>
  );
}

export function Toast() {
  const { toast } = useStore();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(19px+env(safe-area-inset-top))] z-[75] flex justify-center px-4">
      {toast && (
        <div key={toast.id} className="pointer-events-auto flex min-h-[50px] items-center gap-4 rounded-full bg-white px-5 text-[15px] font-bold text-[#14213f] shadow-[0_8px_36px_rgba(0,0,0,0.22)]" style={{ animation: "drop 0.35s ease-out both" }}>
          {toast.text}
          {toast.undo && (
            <button type="button" className="min-h-11 text-[#4a3fe0]" onClick={() => store.undo()}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function OfflineBanner() {
  const { lastSeen, lamps } = useStore();
  const at = lastSeen ? `These are the readings from ${clockText(lastSeen)}. ` : "";
  return (
    <div role="alert" className="flex shrink-0 items-center gap-3.5 rounded-[22px] px-[18px] py-3 text-[#371700]" style={{ background: "linear-gradient(90deg, #ffc46b, #ff9a5c)" }}>
      <Icon name="wifi" size={24} />
      <div className="min-w-0">
        <p className="text-[17px] font-bold">HomeBot isn’t answering</p>
        <p className="text-[14px]">{at + (lamps.length ? "Your lamps stay as they are." : "")}</p>
      </div>
      <button type="button" onClick={() => location.reload()} className="press ml-auto min-h-11 shrink-0 rounded-full bg-white px-[18px] text-[15px] font-bold text-[#7a2e00]">
        Try again
      </button>
    </div>
  );
}
