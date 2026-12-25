"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";
import { openAssistant } from "@/lib/assistant";
import { setLightState, executeEntityAction } from "@/lib/api";
import { dimmableIds, forRoles, hasPrinter, lampName, listed, missingFrom, type HomeLamp, type HomeLayout } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import { useUiConfig } from "@/lib/hooks/useUiConfig";
import { useModelName } from "@/lib/hooks/useModelName";
import { withModel } from "@/lib/model-name";

interface TopHeaderBarProps {
  onSearchChange?: (query: string) => void;
  onOpenAssistant?: () => void;
  onToggleMobileMenu?: () => void;
}

interface CommandItem {
  id: string;
  category: "Pages" | "Controls" | "Scenes";
  title: string;
  subtitle?: string;
  icon: string;
  keywords?: string[];
  action: () => Promise<void> | void;
}

// --- Quick scenes. Each says what the parts of a home do; a part this home does not have is left out, and so is a
// scene with none left. Plugs are never part of one. ---
interface LampStep {
  says: string;
  light: { state: "on" | "off"; brightness?: number; color_temp_kelvin?: number };
}

interface Scene {
  id: string;
  title: string;
  icon: string;
  keywords: string[];
  lamps: Partial<Record<HomeLamp["role"], LampStep>>;
  chamberLight?: boolean;
  purifier: { mode: string; says: string };
}

const OFF: LampStep = { says: "Off", light: { state: "off" } };

const SCENES: Scene[] = [
  {
    id: "scene-focus",
    title: "Focus Mode",
    icon: "🎯",
    keywords: ["focus", "work", "routine", "study"],
    lamps: {
      main_light: { says: "4000K Neutral", light: { state: "on", brightness: 255, color_temp_kelvin: 4000 } },
      bedside_light: OFF,
    },
    purifier: { mode: "silent", says: "Silent" },
  },
  {
    id: "scene-print",
    title: "3D Print Mode",
    icon: "🖨️",
    keywords: ["3d print", "printer", "print mode", "turbo"],
    lamps: {},
    chamberLight: true,
    purifier: { mode: "favorite", says: "Turbo Airflow" },
  },
  {
    id: "scene-movie",
    title: "Movie Night",
    icon: "🍿",
    keywords: ["movie", "cinema", "warm", "night", "dim"],
    lamps: {
      bedside_light: { says: "20% Warm", light: { state: "on", brightness: 50, color_temp_kelvin: 2200 } },
      main_light: OFF,
      accent_light: OFF,
    },
    purifier: { mode: "silent", says: "Silent" },
  },
  {
    id: "scene-goodnight",
    title: "Goodnight / Lights Off",
    icon: "🌙",
    keywords: ["goodnight", "sleep", "all off", "bedtime"],
    lamps: { bedside_light: OFF, main_light: OFF, accent_light: OFF },
    purifier: { mode: "silent", says: "Silent" },
  },
];

function setLamp(lamp: HomeLamp, light: LampStep["light"]): Promise<unknown> {
  return lamp.dims ? setLightState(lamp.entity_id, light) : executeEntityAction(lamp.entity_id, `turn_${light.state}`);
}

/** The lights and scenes this home can use from the command palette. */
function homeCommands(home: HomeLayout): CommandItem[] {
  const items: CommandItem[] = [];
  const { lamps, purifier } = home;
  if (lamps.length > 0) {
    const names = listed(lamps.map(lampName));
    items.push(
      {
        id: "ctrl-lights-all-off",
        category: "Controls",
        title: "Turn All Lights Off",
        subtitle: names,
        icon: "🌑",
        keywords: ["all off", "lights off", "dark", "goodnight"],
        action: async () => {
          await Promise.allSettled(lamps.map((lamp) => setLamp(lamp, { state: "off" })));
        },
      },
      {
        id: "ctrl-lights-all-on",
        category: "Controls",
        title: "Turn All Lights On",
        subtitle: dimmableIds(home, []).length > 0 ? `${names}, at 80% where they dim` : names,
        icon: "💡",
        keywords: ["all on", "lights on", "bright"],
        action: async () => {
          await Promise.allSettled(lamps.map((lamp) => setLamp(lamp, { state: "on", brightness: 204 })));
        },
      },
    );
  }
  if (hasPrinter(home)) {
    items.push({
      id: "ctrl-printer-light",
      category: "Controls",
      title: "Toggle Printer Chamber Light",
      subtitle: "The light on the 3D printer",
      icon: "🖨️",
      keywords: ["bambu", "chamber", "printer light", "led"],
      action: async () => {
        await executeEntityAction("sensor.printer_status", "toggle_light");
      },
    });
  }
  for (const scene of SCENES) {
    if (scene.chamberLight && !hasPrinter(home)) continue;
    const steps = forRoles(home, scene.lamps);
    if (steps.length === 0 && !scene.chamberLight && !purifier) continue;
    items.push({
      id: scene.id,
      category: "Scenes",
      title: `Run Scene: ${scene.title}`,
      subtitle: [
        ...steps.map(({ lamp, want }) => `${lamp.name} ${want.says}`),
        ...(scene.chamberLight ? ["Chamber Light On"] : []),
        ...(purifier ? [`Purifier ${scene.purifier.says}`] : []),
      ].join(" • "),
      icon: scene.icon,
      keywords: scene.keywords,
      action: async () => {
        await Promise.allSettled([
          ...steps.map(({ lamp, want }) => setLamp(lamp, want.light)),
          ...(scene.chamberLight ? [executeEntityAction("sensor.printer_status", "toggle_light", { state: "on" })] : []),
          ...(purifier ? [executeEntityAction(purifier, "set_mode", { mode: scene.purifier.mode })] : []),
        ]);
      },
    });
  }
  return items;
}

const PAGE_OF: Record<string, string> = {
  "nav-cam": "/cameras",
  "nav-energy": "/energy",
  "nav-network": "/network",
  "nav-lights": "/lights",
  "nav-media": "/media",
};

export default function TopHeaderBar({
  onSearchChange,
  onOpenAssistant,
  onToggleMobileMenu,
}: TopHeaderBarProps) {
  const { traces_url } = useUiConfig();
  const modelName = useModelName();
  const router = useRouter();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showNotificationPopup, setShowNotificationPopup] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [executingActionId, setExecutingActionId] = useState<string | null>(null);

  const profileRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const commandInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Keyboard shortcut listener for Command Palette (⌘K, Ctrl+K, or /)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
        return;
      }
      if (
        e.key === "/" &&
        !commandOpen &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        setCommandOpen(true);
        return;
      }
      if (e.key === "Escape" && commandOpen) {
        e.preventDefault();
        setCommandOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [commandOpen]);

  // Focus command input on modal open
  useEffect(() => {
    if (commandOpen) {
      setTimeout(() => {
        commandInputRef.current?.focus();
      }, 50);
    } else {
      setCommandQuery("");
      setSelectedIndex(0);
    }
  }, [commandOpen]);

  // Click outside listener for dropdowns
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotificationPopup(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Command palette item catalog
  const { home } = useHome();
  const pages: CommandItem[] = useMemo(
    () => [
      // --- Pages Navigation ---
      {
        id: "nav-dash",
        category: "Pages",
        title: "Overview Dashboard",
        subtitle: "Main home status, live cameras, and quick scenes",
        icon: "🏠",
        keywords: ["home", "overview", "dashboard", "main"],
        action: () => router.push("/"),
      },
      {
        id: "nav-cam",
        category: "Pages",
        title: "Cameras",
        subtitle: home ? listed(home.cameras.map((c) => c.name)) : "Live pictures",
        icon: "📹",
        keywords: ["camera", "video", "stream", "webrtc", "c220", "bambu"],
        action: () => router.push("/cameras"),
      },
      {
        id: "nav-energy",
        category: "Pages",
        title: "Energy Monitor",
        subtitle: home ? `${listed(home.plugs.map((p) => p.name))} power and the projected bill` : "Power and the projected bill",
        icon: "⚡",
        keywords: ["power", "energy", "watts", "kwh", "bill", "electricity"],
        action: () => router.push("/energy"),
      },
      {
        id: "nav-network",
        category: "Pages",
        title: "Network & Mesh",
        subtitle: "Wi-Fi clients, bandwidth graphs, and device status",
        icon: "🌐",
        keywords: ["wifi", "deco", "mesh", "clients", "bandwidth", "speed", "lan"],
        action: () => router.push("/network"),
      },
      {
        id: "nav-lights",
        category: "Pages",
        title: "Smart Lighting",
        subtitle: home ? listed(home.lamps.map(lampName)) : "Lamps and moods",
        icon: "💡",
        keywords: ["lights", "bulb", "lamp", "brightness", "color"],
        action: () => router.push("/lights"),
      },
      {
        id: "nav-media",
        category: "Pages",
        title: "Downloads",
        subtitle: "Transmission torrents, and a link to Cinema",
        icon: "🎬",
        keywords: ["downloads", "torrents", "transmission", "cinema", "media"],
        action: () => router.push("/media"),
      },
      {
        id: "nav-skills",
        category: "Pages",
        title: "Skills & Schedule",
        subtitle: "Automated routines, CRON triggers, and AI tool definitions",
        icon: "📅",
        keywords: ["skills", "schedule", "cron", "automations", "routines"],
        action: () => router.push("/skills"),
      },
      {
        id: "nav-settings",
        category: "Pages",
        title: "Settings & Automations",
        subtitle: "Device friendly aliases, presence beacons, and Telegram rules",
        icon: "⚙️",
        keywords: ["settings", "aliases", "presence", "rules", "config", "telegram"],
        action: () => router.push("/settings"),
      },
      {
        id: "nav-map",
        category: "Pages",
        title: "Floorplan Map",
        subtitle: "Interactive spatial map with device coordinates",
        icon: "🗺️",
        keywords: ["floorplan", "map", "layout", "spatial", "room"],
        action: () => router.push("/home-map"),
      },
      {
        id: "nav-analytics",
        category: "Pages",
        title: "Analytics & Stats",
        subtitle: "Long-term telemetry and environmental trends",
        icon: "📊",
        keywords: ["analytics", "charts", "metrics", "history", "stats"],
        action: () => router.push("/analytics"),
      },
      {
        id: "nav-server",
        category: "Pages",
        title: "Server & Docker Status",
        subtitle: "Mac mini host metrics, Docker containers, and Cloudflare tunnel",
        icon: "🖥️",
        keywords: ["server", "docker", "containers", "host", "mac mini", "cpu"],
        action: () => router.push("/server"),
      },
      {
        id: "nav-chat",
        category: "Pages",
        title: "AI Chat Assistant",
        subtitle: withModel("Multi-turn assistant", modelName),
        icon: "💬",
        keywords: ["chat", "ai", "assistant", "qwen", "voice", "pydantic"],
        action: () => router.push("/chat"),
      },
    ],
    [router, modelName, home],
  );
  const commandItems = useMemo(
    () => [...pages.filter((p) => !missingFrom(home, PAGE_OF[p.id] ?? "")), ...(home ? homeCommands(home) : [])],
    [pages, home],
  );

  // Filter commands by user query
  const filteredCommands = useMemo(() => {
    if (!commandQuery.trim()) return commandItems;
    const q = commandQuery.toLowerCase().trim();
    return commandItems.filter((item) => {
      const matchTitle = item.title.toLowerCase().includes(q);
      const matchSubtitle = item.subtitle?.toLowerCase().includes(q);
      const matchCategory = item.category.toLowerCase().includes(q);
      const matchKeywords = item.keywords?.some((k) => k.toLowerCase().includes(q));
      return matchTitle || matchSubtitle || matchCategory || matchKeywords;
    });
  }, [commandItems, commandQuery]);

  // Execute selected command
  const handleExecute = async (item: CommandItem) => {
    setExecutingActionId(item.id);
    try {
      await item.action();
    } catch (err) {
      console.error(`Command palette error executing ${item.id}:`, err);
    } finally {
      setExecutingActionId(null);
      setCommandOpen(false);
    }
  };

  // Command palette keyboard navigation
  const handleCommandKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1 < filteredCommands.length ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filteredCommands.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredCommands[selectedIndex]) {
        handleExecute(filteredCommands[selectedIndex]);
      }
    }
  };

  const currentTheme = mounted ? (theme || resolvedTheme) : "dark";
  const isDark = currentTheme === "dark";

  const ownerName = process.env.NEXT_PUBLIC_OWNER_NAME || "Home Admin";
  const ownerEmail = process.env.NEXT_PUBLIC_OWNER_EMAIL || "admin@homebot.local";
  const ownerInitial = ownerName.charAt(0).toUpperCase();

  return (
    <>
      <header className="h-16 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 border-b border-border bg-canvas text-foreground z-30 shrink-0 transition-colors duration-200">
        {/* Left: Brand Identity */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Mobile menu trigger */}
          {onToggleMobileMenu && (
            <button
              onClick={onToggleMobileMenu}
              className="md:hidden flex h-10 w-10 items-center justify-center rounded-full bg-card border border-border text-muted-taupe hover:text-foreground transition-colors"
              aria-label="Toggle Navigation"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              </svg>
            </button>
          )}

          <Link href="/" className="flex items-center gap-2 sm:gap-2.5 group whitespace-nowrap">
            {/* 4-point sparkle icon */}
            <div className="w-8 h-8 rounded-full bg-card border border-border flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform shrink-0">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="#F27A24" className="w-5 h-5 shrink-0">
                <path d="M12 2L14.39 9.61L22 12L14.39 14.39L12 22L9.61 14.39L2 12L9.61 9.61L12 2Z" />
              </svg>
            </div>
            <div className="flex flex-col">
              <span className="text-lg font-medium text-foreground tracking-tight leading-tight group-hover:text-[#F27A24] transition-colors">
                Smart Home
              </span>
              <span className="text-[10px] text-muted-taupe tracking-wider uppercase font-mono">HomeBot</span>
            </div>
          </Link>
        </div>

        {/* Center-Left: Global Search Pill with ⌘K Badge */}
        <div className="hidden sm:flex items-center justify-center flex-1 min-w-0">
          <button
            onClick={() => setCommandOpen(true)}
            className="w-full max-w-[440px] h-11 rounded-full bg-card border border-border px-4 flex items-center justify-between gap-3 hover:border-primary/50 focus:border-primary/50 transition-all shadow-sm text-left group cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4 text-muted-taupe shrink-0 group-hover:text-[#F27A24] transition-colors">
                <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
              <span className="text-xs sm:text-sm text-muted-taupe truncate">
                Search lights, cameras, or commands...
              </span>
            </div>
            <kbd className="hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-mono font-medium text-subtle-taupe bg-elevated border border-border rounded-md shadow-xs pointer-events-none group-hover:text-foreground transition-colors">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Right: Utility & Profile Cluster */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 xl:gap-3 shrink-0">
          {/* Assistant */}
          <button
            type="button"
            onClick={() => (onOpenAssistant ? onOpenAssistant() : openAssistant())}
            aria-label="Open HomeBot assistant"
            title="Ask HomeBot (Ctrl/⌘+J)"
            className="hidden md:flex h-11 px-3.5 rounded-full bg-card border border-border items-center gap-2 text-xs font-medium text-subtle-taupe hover:text-foreground hover:border-[#F27A24]/50 transition-all shadow-sm"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="h-4 w-4" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
            </svg>
            <span>Ask</span>
          </button>

          {/* Phoenix Traces Quick Link */}
          {traces_url && (
          <a
            href={traces_url}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden lg:flex h-11 px-3.5 whitespace-nowrap rounded-full bg-card border border-border items-center gap-2 text-xs font-medium text-subtle-taupe hover:text-foreground hover:border-[#F27A24]/50 transition-all shadow-sm group"
            title="Arize Phoenix LLM & Image Tracing UI"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>🧠 Traces</span>
                    </a>
          )}

          {/* Theme Switcher Pill */}
          <div className="h-11 p-1 rounded-full bg-card border border-border flex items-center gap-1 shadow-sm">
            <button
              onClick={() => setTheme("dark")}
              className={cn(
                "w-9 h-9 rounded-full flex items-center justify-center transition-all",
                mounted && isDark
                  ? "hidden sm:flex bg-foreground text-canvas shadow-md scale-100 font-medium"
                  : "text-muted-taupe hover:text-foreground",
              )}
              title="Dark theme"
              aria-label="Dark theme"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
                <path fillRule="evenodd" d="M9.528 1.718a.75.75 0 0 1 .162.819A8.97 8.97 0 0 0 9 6a9 9 0 0 0 9 9 8.97 8.97 0 0 0 3.463-.69.75.75 0 0 1 .981.98 10.503 10.503 0 0 1-9.694 6.46c-5.799 0-10.5-4.7-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 0 1 .818.162Z" clipRule="evenodd" />
              </svg>
            </button>
            <button
              onClick={() => setTheme("light")}
              className={cn(
                "w-9 h-9 rounded-full flex items-center justify-center transition-all",
                mounted && !isDark
                  ? "hidden sm:flex bg-foreground text-canvas shadow-md scale-100 font-medium"
                  : "text-muted-taupe hover:text-foreground",
              )}
              title="Light theme"
              aria-label="Light theme"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" />
              </svg>
            </button>
          </div>

          {/* Notification Bell Button */}
          <div className="relative" ref={notifRef}>
            <button
              onClick={() => setShowNotificationPopup((v) => !v)}
              className="w-11 h-11 rounded-full bg-card border border-border flex items-center justify-center text-subtle-taupe hover:text-foreground transition-colors relative shadow-sm"
              aria-label="Notifications"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />
              </svg>
            </button>

            {showNotificationPopup && (
              <div className="absolute right-0 mt-2 w-72 rounded-[20px] bg-card border border-border p-4 shadow-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span className="text-xs font-semibold text-foreground">Notifications</span>
                </div>
                <p className="mt-3 text-xs text-muted-taupe">No notifications yet.</p>
              </div>
            )}
          </div>

          {/* User Profile Pill */}
          <div className="relative" ref={profileRef}>
            <button
              onClick={() => setShowProfileMenu((v) => !v)}
              className="h-11 px-1.5 xl:pr-4 rounded-full bg-card border border-border flex items-center gap-2.5 hover:border-primary/40 transition-all shadow-sm"
            >
              <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-[#F27A24] to-[#F5B027] text-white font-semibold flex items-center justify-center text-xs shadow-md">
                {ownerInitial}
              </div>
              <div className="hidden xl:flex flex-col text-left whitespace-nowrap">
                <span className="text-[13px] font-medium text-foreground leading-tight">{ownerName}</span>
                <span className="text-[11px] text-muted-taupe leading-tight font-mono">Admin</span>
              </div>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="hidden sm:block w-3.5 h-3.5 text-muted-taupe">
                <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
              </svg>
            </button>

            {showProfileMenu && (
              <div className="absolute right-0 mt-2 w-48 rounded-[20px] bg-card border border-border p-2 shadow-2xl z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="px-3 py-2 border-b border-border">
                  <p className="text-xs font-semibold text-foreground">{ownerName}</p>
                  <p className="text-[11px] text-muted-taupe">{ownerEmail}</p>
                </div>
                <div className="mt-1 space-y-0.5">
                  <Link
                    href="/settings"
                    onClick={() => setShowProfileMenu(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-subtle-taupe hover:text-foreground hover:bg-elevated transition-colors"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-4 h-4">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.992l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
                    </svg>
                    Settings
                  </Link>
                  <Link
                    href="/server"
                    onClick={() => setShowProfileMenu(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-subtle-taupe hover:text-foreground hover:bg-elevated transition-colors"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-4 h-4">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 17.25v-.228a4.5 4.5 0 0 0-.12-1.03l-2.268-9.64a3.375 3.375 0 0 0-3.285-2.602H7.923a3.375 3.375 0 0 0-3.285 2.602l-2.268 9.64a4.5 4.5 0 0 0-.12 1.03v.228m19.5 0a3 3 0 0 1-3 3H5.25a3 3 0 0 1-3-3m19.5 0a3 3 0 0 0-3-3H5.25a3 3 0 0 0-3 3" />
                    </svg>
                    Server Status
                  </Link>
                  {traces_url && (
                  <a
                    href={traces_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowProfileMenu(false)}
                    className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-subtle-taupe hover:text-foreground hover:bg-elevated transition-colors"
                  >
                    <span className="text-sm">🧠</span>
                    Phoenix Traces
                                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Floating Spotlight Command Palette Modal */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-150"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-card border border-border shadow-2xl overflow-hidden flex flex-col max-h-[80vh] animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Input Header */}
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-border bg-elevated/40">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5 text-muted-taupe shrink-0">
                <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
              <input
                ref={commandInputRef}
                type="text"
                value={commandQuery}
                onChange={(e) => {
                  setCommandQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={handleCommandKeyDown}
                placeholder="Type a page, command, plug, or routine..."
                className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-taupe outline-none"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                {commandQuery && (
                  <button
                    onClick={() => setCommandQuery("")}
                    className="text-xs text-muted-taupe hover:text-foreground px-1.5 py-0.5"
                  >
                    Clear
                  </button>
                )}
                <kbd className="px-2 py-0.5 text-[10px] font-mono text-muted-taupe bg-card border border-border rounded">
                  ESC
                </kbd>
              </div>
            </div>

            {/* Commands List */}
            <div className="flex-1 overflow-y-auto p-2 divide-y divide-border/30">
              {filteredCommands.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-taupe">
                  No matching commands or pages found.
                </div>
              ) : (
                <div className="space-y-1">
                  {filteredCommands.map((item, index) => {
                    const isSelected = index === selectedIndex;
                    const isExecuting = executingActionId === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => handleExecute(item)}
                        onMouseEnter={() => setSelectedIndex(index)}
                        className={cn(
                          "w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-left transition-all group",
                          isSelected
                            ? "bg-foreground text-canvas font-semibold shadow-xs"
                            : "text-subtle-taupe hover:bg-elevated hover:text-foreground",
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span className="text-xl shrink-0">{item.icon}</span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm truncate leading-tight font-medium">
                              {item.title}
                            </p>
                            {item.subtitle && (
                              <p
                                className={cn(
                                  "text-[11px] truncate leading-tight mt-0.5 font-normal",
                                  isSelected ? "opacity-80" : "text-muted-taupe",
                                )}
                              >
                                {item.subtitle}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 ml-3">
                          <span
                            className={cn(
                              "text-[10px] font-mono px-2 py-0.5 rounded-full border",
                              isSelected
                                ? "border-canvas/30 bg-canvas/10 text-canvas"
                                : "border-border bg-card text-muted-taupe",
                            )}
                          >
                            {item.category}
                          </span>
                          {isExecuting ? (
                            <span className="text-xs animate-spin">⏳</span>
                          ) : (
                            <span
                              className={cn(
                                "text-xs opacity-0 group-hover:opacity-100 transition-opacity",
                                isSelected ? "opacity-100" : "",
                              )}
                            >
                              ↵
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer with key hints */}
            <div className="px-4 py-2.5 bg-elevated/40 border-t border-border flex items-center justify-between text-[11px] text-muted-taupe font-mono">
              <div className="flex items-center gap-3">
                <span>↑↓ Navigate</span>
                <span>↵ Execute</span>
                <span>Esc Close</span>
              </div>
              <span className="text-[#F27A24]">HomeBot Spotlight</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
