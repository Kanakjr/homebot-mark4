"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import AssistantOverlay from "@/components/assistant/AssistantOverlay";
import { OfflineBanner, RestScreen, Toast, Welcome } from "@/components/Moments";
import Sidebar from "@/components/Sidebar";
import { CookAlong } from "@/components/kitchen/Cook";
import { Spinner } from "@/components/kit";
import { Icon } from "@/components/ui";
import { clockText, useNow } from "@/lib/clock";
import { useHome } from "@/lib/hooks/useHome";
import { followKitchen, useKitchen } from "@/lib/kitchen-store";
import { pageAt } from "@/lib/pages";
import { followReadings, store, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const NAMES: Record<string, string> = { "/chat": "Chat", "/memory": "Memory", "/skills": "Skills", "/media": "Downloads" };

/** Landscape and portrait remember their own sidebar, as in the app. */
function useSidebar(): [boolean, () => void] {
  const [wide, setWide] = useState(true);
  const key = () => (window.innerWidth < window.innerHeight ? "sidebarWidePortrait" : "sidebarWide");
  useEffect(() => {
    const read = () => setWide((localStorage.getItem(key()) ?? String(key() === "sidebarWide")) === "true");
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return [wide, () => { localStorage.setItem(key(), String(!wide)); setWide(!wide); }];
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const home = useStore();
  const { home: layout, failed } = useHome();
  const path = usePathname();
  const router = useRouter();
  const now = useNow();
  const [wide, toggle] = useSidebar();
  const [menu, setMenu] = useState(false);
  const [resting, setResting] = useState(false);
  const [welcoming, setWelcoming] = useState(false);

  useEffect(followReadings, []);
  useEffect(followKitchen, []);
  useEffect(() => store.setLayout(layout), [layout]);
  useEffect(() => {
    if (!home.arrived) return;
    router.push("/");
    setWelcoming(true);
    setResting(false);
  }, [home.arrived, router]);
  useEffect(() => {
    if (!menu) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [menu]);
  const wake = useCallback(() => setResting(false), []);
  const welcomed = useCallback(() => setWelcoming(false), []);

  const page = pageAt(path);
  const kitchen = useKitchen();
  const cooking = kitchen.following && !!kitchen.state?.cook && !resting;
  const missing = page?.there && home.known && !page.there(home.known);

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-backdrop pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-ink">
      <div className="hidden min-[700px]:block" inert={cooking}>
        <Sidebar wide={wide} onToggle={toggle} onRest={() => setResting(true)} />
      </div>
      <div inert={cooking} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 px-3.5 pt-2 min-[700px]:pl-0 min-[700px]:pr-5 min-[700px]:pt-[18px]">
        <header className="flex shrink-0 items-center gap-2 min-[700px]:hidden">
          <button type="button" aria-label="Open the menu" aria-expanded={menu} onClick={() => setMenu(true)} className="press flex h-11 w-11 items-center justify-center">
            <Icon name="menu" size={24} />
          </button>
          <span className="text-[22px] font-bold tracking-[-0.5px]">{now && clockText(now)}</span>
          <span className="ml-auto truncate pr-1 text-[14px] text-ink-muted">{home.summary}</span>
        </header>
        {home.frozen && <OfflineBanner />}
        {/* Nothing runs behind the rest screen, least of all a camera. */}
        <main className="scrollbar-hide -mx-3.5 min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-3.5 pb-[18px] min-[700px]:-mr-5 min-[700px]:pr-5">
          {resting ? null : missing ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
              <h1 className="card-title">Nothing here yet</h1>
              <p className="text-[15px] text-ink-muted">This page fills in once the device is part of HomeBot&apos;s settings.</p>
            </div>
          ) : home.known || NAMES[path] ? (
            <div className={cn("h-full", home.frozen && "frozen")}>{children}</div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3.5 text-[17px] font-semibold">
              {failed ? "HomeBot isn’t answering. Trying again…" : <><Spinner />Connecting…</>}
            </div>
          )}
        </main>
      </div>

      {menu && (
        <div className="appear fixed inset-0 z-50 bg-black/45 min-[700px]:hidden" onClick={() => setMenu(false)}>
          <div className="h-full w-[280px] bg-canvas pt-[env(safe-area-inset-top)]" onClick={(e) => e.stopPropagation()}>
            <Sidebar wide drawer onToggle={() => setMenu(false)} onLeave={() => setMenu(false)} onRest={() => setResting(true)} />
          </div>
        </div>
      )}
      {cooking && <CookAlong />}
      <AssistantOverlay />
      <Toast />
      {resting && <RestScreen onWake={wake} />}
      {welcoming && <Welcome onDone={welcomed} />}
    </div>
  );
}
