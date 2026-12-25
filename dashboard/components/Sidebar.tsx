"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { missingFrom } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "@/components/ui/Icon";
import { ThemeControl } from "@/components/ui/ThemeControl";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}

const MAIN_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/lights", label: "Lights", icon: "light" },
  { href: "/energy", label: "Energy", icon: "power" },
  { href: "/cameras", label: "Cameras", icon: "camera" },
  { href: "/media", label: "Downloads", icon: "download" },
  { href: "/skills", label: "Routines", icon: "routine" },
];

// The quieter group. Any of these can be pinned up into the main list.
const MORE_ITEMS: NavItem[] = [
  { href: "/network", label: "Network", icon: "wifi" },
  { href: "/devices", label: "Devices", icon: "devices" },
  { href: "/chat", label: "Chat", icon: "chat" },
  { href: "/analytics", label: "Analytics", icon: "chart" },
  { href: "/home-map", label: "Home map", icon: "map" },
  { href: "/server", label: "Server", icon: "server" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

const PIN_KEY = "homebot_pinned_dock";

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 5_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="min-h-[76px] px-4">
      {now && (
        <>
          <p className="text-[44px] font-bold leading-none tabular-nums tracking-tight text-ink">
            {now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AaPp]\.?[Mm]\.?$/, "")}
          </p>
          <p className="mt-2 text-sm font-semibold text-ink">{now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</p>
        </>
      )}
    </div>
  );
}

export default function Sidebar({
  mobileOpen = false,
  onCloseMobile,
}: {
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}) {
  const pathname = usePathname();
  const [pinnedHrefs, setPinnedHrefs] = useState<string[]>([]);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(PIN_KEY);
      if (saved) {
        setPinnedHrefs(JSON.parse(saved));
      }
    } catch {}
  }, []);

  const togglePin = (href: string) => {
    setPinnedHrefs((prev) => {
      const next = prev.includes(href) ? prev.filter((h) => h !== href) : [...prev, href];
      try {
        localStorage.setItem(PIN_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // The drawer takes focus while it is open, closes on Escape, and gives focus back.
  useEffect(() => {
    if (!mobileOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [mobileOpen, onCloseMobile]);

  const { home } = useHome();
  const here = (item: NavItem) => !missingFrom(home, item.href);
  const pinned = MORE_ITEMS.filter((item) => here(item) && pinnedHrefs.includes(item.href));
  const main = [...MAIN_ITEMS.filter(here), ...pinned];
  const more = MORE_ITEMS.filter((item) => here(item) && !pinnedHrefs.includes(item.href));

  const row = (item: NavItem, pinnable: boolean) => {
    const active = pathname === item.href;
    const isPinned = pinnedHrefs.includes(item.href);
    return (
      <li key={item.href} className={cn("group flex items-center rounded-tile", active ? "bg-nav shadow-soft" : "hover:bg-track")}>
        <Link
          href={item.href}
          onClick={onCloseMobile}
          aria-current={active ? "page" : undefined}
          className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-3.5 rounded-tile px-4 text-[15px] text-ink", active ? "font-semibold" : "font-medium")}
        >
          <Icon name={item.icon} className={active ? "text-tint" : undefined} />
          <span className="truncate">{item.label}</span>
        </Link>
        {pinnable && (
          <button
            type="button"
            onClick={() => togglePin(item.href)}
            aria-pressed={isPinned}
            aria-label={isPinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
            title={isPinned ? "Unpin from the main list" : "Pin to the main list"}
            className={cn(
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-tile",
              isPinned ? "text-tint" : "text-ink-muted lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100",
            )}
          >
            <Icon name="pin" size={16} />
          </button>
        )}
      </li>
    );
  };

  const nav = (
    <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
      <ul className="space-y-0.5">{main.map((item) => row(item, pinnedHrefs.includes(item.href) && MORE_ITEMS.includes(item)))}</ul>
      {more.length > 0 && (
        <>
          <p className="px-4 pb-1 pt-4 text-[13px] text-ink-muted">More</p>
          <ul>{more.map((item) => row(item, true))}</ul>
        </>
      )}
    </nav>
  );

  return (
    <>
      <aside className="hidden w-[232px] shrink-0 flex-col gap-3 pb-3 pl-2 pt-4 lg:flex">
        <Clock />
        {nav}
        <div className="px-2">
          <ThemeControl />
        </div>
      </aside>

      {mobileOpen && <div className="fixed inset-0 z-50 bg-black/45 lg:hidden" onClick={onCloseMobile} aria-hidden="true" />}

      <aside
        inert={!mobileOpen}
        aria-label="Navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col gap-3 bg-canvas pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] transition-[transform,visibility] duration-300 ease-out lg:hidden",
          mobileOpen ? "visible translate-x-0 shadow-pop" : "invisible -translate-x-full",
        )}
      >
        <div className="flex items-start justify-between gap-2 pr-2">
          <Clock />
          <button ref={closeRef} type="button" onClick={onCloseMobile} aria-label="Close navigation" className="btn-quiet !p-0">
            <Icon name="close" />
          </button>
        </div>
        {nav}
        <div className="space-y-2 px-4">
          <button
            type="button"
            onClick={() => {
              onCloseMobile?.();
              window.dispatchEvent(new CustomEvent("homebot:open-pwa-install"));
            }}
            className="btn w-full"
          >
            <Icon name="phone" />
            Install app
          </button>
          <ThemeControl />
        </div>
      </aside>
    </>
  );
}
