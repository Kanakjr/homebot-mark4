"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { missingFrom } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import { cn } from "@/lib/utils";

interface DockItem {
  href: string;
  label: string;
  icon: (active: boolean) => React.ReactNode;
}

const PRIMARY_ITEMS: DockItem[] = [
  {
    href: "/",
    label: "Dashboard",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 0 : 1.75} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="m2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
      </svg>
    ),
  },
  {
    href: "/cameras",
    label: "Cameras",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 0 : 1.75} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z" />
      </svg>
    ),
  },
  {
    href: "/skills",
    label: "Skills & Schedule",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 0 : 1.75} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 9v7.5" />
      </svg>
    ),
  },
  {
    href: "/energy",
    label: "Energy Monitor",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 0 : 1.75} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z" />
      </svg>
    ),
  },
  {
    href: "/network",
    label: "Network & Mesh",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 0 : 1.75} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.288 15.038a5.25 5.25 0 0 1 7.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 0 1 1.06 0Z" />
      </svg>
    ),
  },
  {
    href: "/settings",
    label: "Settings",
    icon: (active: boolean) => (
      <svg viewBox="0 0 24 24" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth={active ? 0 : 1.75} className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.992l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
      </svg>
    ),
  },
];

interface SecondaryItem {
  href: string;
  label: string;
  icon: string;
}

const SECONDARY_ITEMS: SecondaryItem[] = [
  { href: "/devices", label: "Devices & Security", icon: "🔒" },
  { href: "/chat", label: "AI Chat Assistant", icon: "💬" },
  { href: "/lights", label: "Lighting Overview", icon: "💡" },
  { href: "/media", label: "Downloads", icon: "🎬" },
  { href: "/analytics", label: "Analytics & Stats", icon: "📊" },
  { href: "/home-map", label: "Floorplan Map", icon: "🗺️" },
  { href: "/server", label: "Server & Docker", icon: "🖥️" },
];

export default function Sidebar({
  mobileOpen = false,
  onCloseMobile,
}: {
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}) {
  const pathname = usePathname();
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [pinnedHrefs, setPinnedHrefs] = useState<string[]>([]);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("homebot_pinned_dock");
      if (saved) {
        setPinnedHrefs(JSON.parse(saved));
      }
    } catch {}
  }, []);

  const togglePin = (href: string) => {
    setPinnedHrefs((prev) => {
      const next = prev.includes(href) ? prev.filter((h) => h !== href) : [...prev, href];
      try {
        localStorage.setItem("homebot_pinned_dock", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const { home } = useHome();
  const primary = PRIMARY_ITEMS.filter((item) => !missingFrom(home, item.href));
  const secondary = SECONDARY_ITEMS.filter((item) => !missingFrom(home, item.href));
  const pinnedItems = secondary.filter((item) => pinnedHrefs.includes(item.href));

  return (
    <>
      {/* Desktop Floating Pill Dock */}
      <aside className="hidden md:flex flex-col items-center justify-center shrink-0 z-20 py-2">
        <div className="w-16 py-3.5 ml-4 mr-2 rounded-full bg-card/90 border border-border flex flex-col items-center gap-3 shadow-2xl backdrop-blur-xl transition-all duration-200">
          {/* Primary Nav Items */}
          {primary.map((item) => {
            const active = pathname === item.href;
            return (
              <div key={item.href} className="relative group">
                <Link
                  href={item.href}
                  className={cn(
                    "rounded-full flex items-center justify-center transition-all duration-200",
                    active
                      ? "w-11 h-11 bg-foreground text-canvas shadow-md scale-100 font-semibold"
                      : "w-10 h-10 text-muted-taupe hover:text-foreground hover:bg-elevated hover:scale-105",
                  )}
                  aria-label={item.label}
                >
                  {item.icon(active)}
                </Link>

                {/* Hover Tooltip */}
                <div className="absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center z-50 pointer-events-none">
                  <div className="bg-card/95 backdrop-blur-md border border-border px-3 py-1.5 rounded-full text-xs font-medium text-foreground shadow-2xl whitespace-nowrap">
                    {item.label}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Pinned Extra Items */}
          {pinnedItems.length > 0 && (
            <>
              <div className="w-6 h-px bg-border/80 my-0.5" />
              {pinnedItems.map((item) => {
                const active = pathname === item.href;
                return (
                  <div key={item.href} className="relative group">
                    <Link
                      href={item.href}
                      className={cn(
                        "rounded-full flex items-center justify-center transition-all duration-200 text-sm",
                        active
                          ? "w-11 h-11 bg-foreground text-canvas shadow-md scale-100 font-semibold"
                          : "w-10 h-10 text-subtle-taupe hover:text-foreground hover:bg-elevated hover:scale-105",
                      )}
                      aria-label={item.label}
                    >
                      <span>{item.icon}</span>
                    </Link>

                    {/* Hover Tooltip */}
                    <div className="absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center z-50 pointer-events-none">
                      <div className="bg-card/95 backdrop-blur-md border border-border px-3 py-1.5 rounded-full text-xs font-medium text-foreground shadow-2xl whitespace-nowrap flex items-center gap-1.5">
                        <span>{item.label}</span>
                        <span className="text-[10px] text-[#F27A24]">📌</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {/* Divider */}
          <div className="w-6 h-px bg-border my-0.5" />

          {/* More Apps Launcher Button */}
          <div className="relative" ref={moreRef}>
            <div className="group relative">
              <button
                onClick={() => setShowMoreMenu((v) => !v)}
                className={cn(
                  "w-10 h-10 rounded-full flex items-center justify-center transition-all duration-200",
                  showMoreMenu
                    ? "bg-[#F27A24] text-white shadow-lg"
                    : "text-muted-taupe hover:text-foreground hover:bg-elevated hover:scale-105",
                )}
                aria-label="More Apps & Services"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                  <circle cx="5" cy="12" r="1.5" fill="currentColor" />
                  <circle cx="12" cy="12" r="1.5" fill="currentColor" />
                  <circle cx="19" cy="12" r="1.5" fill="currentColor" />
                </svg>
              </button>

              {/* Tooltip for launcher button */}
              {!showMoreMenu && (
                <div className="absolute left-full ml-3 top-1/2 -translate-y-1/2 hidden group-hover:flex items-center z-50 pointer-events-none">
                  <div className="bg-card/95 backdrop-blur-md border border-border px-3 py-1.5 rounded-full text-xs font-medium text-foreground shadow-2xl whitespace-nowrap">
                    More Apps
                  </div>
                </div>
              )}
            </div>

            {/* Frosted Glass Overlay Flyout for Secondary Routes */}
            {showMoreMenu && (
              <div className="absolute left-full ml-4 bottom-0 w-64 rounded-2xl bg-card/95 backdrop-blur-xl border border-border p-3 shadow-2xl z-50 animate-in fade-in slide-in-from-left-2 duration-150">
                <div className="px-3 py-1.5 border-b border-border mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-muted-taupe uppercase tracking-wider font-mono">
                    More Apps
                  </span>
                  <span className="text-[10px] text-muted-taupe font-mono">
                    📌 pin to dock
                  </span>
                </div>
                <div className="space-y-1">
                  {secondary.map((sub) => {
                    const active = pathname === sub.href;
                    const isPinned = pinnedHrefs.includes(sub.href);
                    return (
                      <div
                        key={sub.href}
                        className={cn(
                          "flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors group",
                          active
                            ? "bg-foreground text-canvas font-semibold"
                            : "text-subtle-taupe hover:text-foreground hover:bg-elevated",
                        )}
                      >
                        <Link
                          href={sub.href}
                          onClick={() => setShowMoreMenu(false)}
                          className="flex items-center gap-2.5 flex-1 min-w-0"
                        >
                          <span className="text-sm shrink-0">{sub.icon}</span>
                          <span className="truncate">{sub.label}</span>
                        </Link>
                        <button
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            togglePin(sub.href);
                          }}
                          className={cn(
                            "p-1 rounded-md transition-all text-xs opacity-60 hover:opacity-100",
                            isPinned ? "opacity-100 text-[#F27A24] bg-[#F27A24]/10" : "hover:bg-card",
                          )}
                          title={isPinned ? "Unpin from main dock" : "Pin to main dock"}
                        >
                          📌
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm md:hidden animate-in fade-in"
          onClick={onCloseMobile}
        />
      )}

      {/* Mobile Drawer Menu */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-card border-r border-border p-5 shadow-2xl transition-transform duration-300 ease-in-out md:hidden",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between pb-4 border-b border-border">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-elevated flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="#F27A24" className="w-5 h-5 shrink-0">
                <path d="M12 2L14.39 9.61L22 12L14.39 14.39L12 22L9.61 14.39L2 12L9.61 9.61L12 2Z" />
              </svg>
            </div>
            <span className="text-base font-medium text-foreground">Smart Home</span>
          </div>
          <button
            onClick={onCloseMobile}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted-taupe hover:text-foreground hover:bg-elevated"
          >
            ✕
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-4 space-y-1">
          <p className="px-3 text-[10px] uppercase font-mono tracking-wider text-muted-taupe mb-2">Main Navigation</p>
          {primary.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onCloseMobile}
                className={cn(
                  "flex items-center gap-3 px-3.5 py-2.5 rounded-full text-sm font-medium transition-colors",
                  active
                    ? "bg-foreground text-canvas font-semibold shadow"
                    : "text-subtle-taupe hover:text-foreground hover:bg-elevated",
                )}
              >
                {item.icon(active)}
                <span>{item.label}</span>
              </Link>
            );
          })}

          <div className="my-4 border-t border-border" />

          <p className="px-3 text-[10px] uppercase font-mono tracking-wider text-muted-taupe mb-2">Other Services</p>
          {secondary.map((sub) => {
            const active = pathname === sub.href;
            return (
              <Link
                key={sub.href}
                href={sub.href}
                onClick={onCloseMobile}
                className={cn(
                  "flex items-center gap-3 px-3.5 py-2 rounded-full text-xs font-medium transition-colors",
                  active
                    ? "bg-foreground text-canvas font-semibold"
                    : "text-subtle-taupe hover:text-foreground hover:bg-elevated",
                )}
              >
                <span className="text-sm">{sub.icon}</span>
                <span>{sub.label}</span>
              </Link>
            );
          })}

          <div className="my-4 border-t border-border" />

          {/* Mobile Install App Button */}
          <button
            onClick={() => {
              onCloseMobile?.();
              if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("homebot:open-pwa-install"));
              }
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-full text-xs font-semibold bg-[#F27A24]/10 text-[#FFD700] border border-[#F27A24]/30 hover:bg-[#F27A24]/20 transition-all text-left"
          >
            <span className="text-base">📱</span>
            <div className="flex flex-col">
              <span>Install Mobile App</span>
              <span className="text-[10px] text-muted-taupe font-normal">Fast, fullscreen & offline ready</span>
            </div>
          </button>
        </nav>
      </aside>
    </>
  );
}
