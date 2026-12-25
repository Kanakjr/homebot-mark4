"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "@/components/ui/Icon";
import { openAssistant } from "@/lib/assistant";
import { setLightState, executeEntityAction, getEntity } from "@/lib/api";
import { brightnessValue } from "@/lib/brightness";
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
  icon: IconName;
  keywords?: string[];
  action: () => Promise<void> | void;
}

// --- Quick scenes. Each says what the parts of a home do; a part this home does not have is left out, and so is a
// scene with none left. Plugs are never part of one. ---
interface LampStep {
  says: string;
  light: { state: "on" | "off"; percent?: number; color_temp_kelvin?: number };
}

interface Scene {
  id: string;
  title: string;
  icon: IconName;
  keywords: string[];
  lamps: Partial<Record<HomeLamp["role"], LampStep>>;
  chamberLight?: boolean;
  purifier: { mode: string; says: string };
}

const OFF: LampStep = { says: "Off", light: { state: "off" } };

const SCENES: Scene[] = [
  {
    id: "scene-focus",
    title: "Focus mode",
    icon: "target",
    keywords: ["focus", "work", "routine", "study"],
    lamps: {
      main_light: { says: "4000K neutral", light: { state: "on", percent: 100, color_temp_kelvin: 4000 } },
      bedside_light: OFF,
    },
    purifier: { mode: "silent", says: "Silent" },
  },
  {
    id: "scene-print",
    title: "3D print mode",
    icon: "printer",
    keywords: ["3d print", "printer", "print mode", "turbo"],
    lamps: {},
    chamberLight: true,
    purifier: { mode: "favorite", says: "Turbo" },
  },
  {
    id: "scene-movie",
    title: "Movie night",
    icon: "film",
    keywords: ["movie", "cinema", "warm", "night", "dim"],
    lamps: {
      bedside_light: { says: "20% warm", light: { state: "on", percent: 20, color_temp_kelvin: 2200 } },
      main_light: OFF,
      accent_light: OFF,
    },
    purifier: { mode: "silent", says: "Silent" },
  },
  {
    id: "scene-goodnight",
    title: "Goodnight, lights off",
    icon: "moon",
    keywords: ["goodnight", "sleep", "all off", "bedtime"],
    lamps: { bedside_light: OFF, main_light: OFF, accent_light: OFF },
    purifier: { mode: "silent", says: "Silent" },
  },
];

async function setLamp(lamp: HomeLamp, { percent, ...light }: LampStep["light"]): Promise<unknown> {
  if (!lamp.dims) return executeEntityAction(lamp.entity_id, `turn_${light.state}`);
  if (percent === undefined) return setLightState(lamp.entity_id, light);
  // Lamps count brightness differently, so ask which this one is. An unanswered question counts as 1-100.
  const entity = await getEntity(lamp.entity_id);
  return setLightState(lamp.entity_id, { ...light, brightness: brightnessValue(entity, percent) });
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
        title: "Turn all lights off",
        subtitle: names,
        icon: "moon",
        keywords: ["all off", "lights off", "dark", "goodnight"],
        action: async () => {
          await Promise.allSettled(lamps.map((lamp) => setLamp(lamp, { state: "off" })));
        },
      },
      {
        id: "ctrl-lights-all-on",
        category: "Controls",
        title: "Turn all lights on",
        subtitle: dimmableIds(home, []).length > 0 ? `${names}, at 80% where they dim` : names,
        icon: "light",
        keywords: ["all on", "lights on", "bright"],
        action: async () => {
          await Promise.allSettled(lamps.map((lamp) => setLamp(lamp, { state: "on", percent: 80 })));
        },
      },
    );
  }
  if (hasPrinter(home)) {
    items.push({
      id: "ctrl-printer-light",
      category: "Controls",
      title: "Toggle the printer chamber light",
      subtitle: "The light on the 3D printer",
      icon: "printer",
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
      title: `Run scene: ${scene.title}`,
      subtitle: [
        ...steps.map(({ lamp, want }) => `${lamp.name} ${want.says}`),
        ...(scene.chamberLight ? ["Chamber light on"] : []),
        ...(purifier ? [`Purifier ${scene.purifier.says}`] : []),
      ].join(" · "),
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
        title: "Home",
        subtitle: "Cameras, lamps and quick scenes",
        icon: "home",
        keywords: ["home", "overview", "dashboard", "main"],
        action: () => router.push("/"),
      },
      {
        id: "nav-cam",
        category: "Pages",
        title: "Cameras",
        subtitle: home ? listed(home.cameras.map((c) => c.name)) : "Live pictures",
        icon: "camera",
        keywords: ["camera", "video", "stream", "webrtc", "c220", "bambu"],
        action: () => router.push("/cameras"),
      },
      {
        id: "nav-energy",
        category: "Pages",
        title: "Energy",
        subtitle: home ? `${listed(home.plugs.map((p) => p.name))} power and the projected bill` : "Power and the projected bill",
        icon: "power",
        keywords: ["power", "energy", "watts", "kwh", "bill", "electricity"],
        action: () => router.push("/energy"),
      },
      {
        id: "nav-network",
        category: "Pages",
        title: "Network",
        subtitle: "Wi-Fi devices and speed",
        icon: "wifi",
        keywords: ["wifi", "deco", "mesh", "clients", "bandwidth", "speed", "lan"],
        action: () => router.push("/network"),
      },
      {
        id: "nav-lights",
        category: "Pages",
        title: "Lights",
        subtitle: home ? listed(home.lamps.map(lampName)) : "Lamps and moods",
        icon: "light",
        keywords: ["lights", "bulb", "lamp", "brightness", "color"],
        action: () => router.push("/lights"),
      },
      {
        id: "nav-media",
        category: "Pages",
        title: "Downloads",
        subtitle: "Torrents, and a link to Cinema",
        icon: "download",
        keywords: ["downloads", "torrents", "transmission", "cinema", "media"],
        action: () => router.push("/media"),
      },
      {
        id: "nav-skills",
        category: "Pages",
        title: "Routines",
        subtitle: "Skills, schedules and tools",
        icon: "routine",
        keywords: ["skills", "schedule", "cron", "automations", "routines"],
        action: () => router.push("/skills"),
      },
      {
        id: "nav-settings",
        category: "Pages",
        title: "Settings",
        subtitle: "Look, status, AI cost and more pages",
        icon: "settings",
        keywords: ["settings", "theme", "dark", "cost", "plugins", "status", "memory"],
        action: () => router.push("/settings"),
      },
      {
        id: "nav-map",
        category: "Pages",
        title: "Home map",
        subtitle: "Devices on a floor plan",
        icon: "map",
        keywords: ["floorplan", "map", "layout", "spatial", "room"],
        action: () => router.push("/home-map"),
      },
      {
        id: "nav-analytics",
        category: "Pages",
        title: "Analytics",
        subtitle: "Readings over time",
        icon: "chart",
        keywords: ["analytics", "charts", "metrics", "history", "stats"],
        action: () => router.push("/analytics"),
      },
      {
        id: "nav-server",
        category: "Pages",
        title: "Server",
        subtitle: "This computer, containers and tunnel",
        icon: "server",
        keywords: ["server", "docker", "containers", "host", "mac mini", "cpu"],
        action: () => router.push("/server"),
      },
      {
        id: "nav-chat",
        category: "Pages",
        title: "Chat",
        subtitle: withModel("Talk to HomeBot", modelName),
        icon: "chat",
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

  const ownerName = process.env.NEXT_PUBLIC_OWNER_NAME || "Home Admin";
  const ownerEmail = process.env.NEXT_PUBLIC_OWNER_EMAIL || "admin@homebot.local";
  const ownerInitial = ownerName.charAt(0).toUpperCase();

  const round = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-card text-ink shadow-soft dark:ring-1 dark:ring-border";
  const menuItem = "flex min-h-11 items-center gap-2.5 rounded-tile px-3 text-[15px] text-ink hover:bg-track";

  return (
    <>
      {/* Raised only while a menu is open, so a page's own dialogs and drawers can cover the bar. */}
      <header className={cn("relative flex shrink-0 items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-5 lg:px-6", (showProfileMenu || showNotificationPopup) && "z-30")}>
        {onToggleMobileMenu && (
          <button type="button" onClick={onToggleMobileMenu} className={cn(round, "lg:hidden")} aria-label="Toggle navigation">
            <Icon name="menu" />
          </button>
        )}

        <div className="flex h-12 min-w-0 flex-1 items-center rounded-full bg-card pr-0.5 shadow-soft dark:ring-1 dark:ring-border">
          <button type="button" onClick={() => setCommandOpen(true)} className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-full pl-4 text-left">
            <Icon name="search" className="text-ink-muted" />
            <span className="truncate text-[15px] text-ink-muted">
              <span className="sm:hidden">Search</span>
              <span className="hidden sm:inline">Ask HomeBot or search</span>
            </span>
            <kbd className="ml-auto mr-2 hidden rounded-md bg-track px-2 py-0.5 font-sans text-[13px] text-ink-muted md:inline">⌘K</kbd>
          </button>
          <button
            type="button"
            onClick={() => (onOpenAssistant ? onOpenAssistant() : openAssistant())}
            aria-label="Open HomeBot assistant"
            title="Ask HomeBot (Ctrl/⌘+J)"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-grad-selection text-white"
          >
            <Icon name="mic" />
          </button>
        </div>

        {traces_url && (
          <a href={traces_url} target="_blank" rel="noopener noreferrer" title="Arize Phoenix LLM and image tracing" className="chip hidden !min-h-11 lg:inline-flex">
            Traces
            <Icon name="external" size={16} />
          </a>
        )}

        <div className="relative" ref={notifRef}>
          <button type="button" onClick={() => setShowNotificationPopup((v) => !v)} aria-expanded={showNotificationPopup} className={round} aria-label="Notifications">
            <Icon name="bell" />
          </button>
          {showNotificationPopup && (
            <div className="card absolute right-0 z-50 mt-2 w-72 !rounded-[20px] !shadow-pop">
              <p className="card-title">Notifications</p>
              <p className="mt-2 text-sm text-ink-muted">No notifications yet.</p>
            </div>
          )}
        </div>

        <div className="relative" ref={profileRef}>
          <button type="button" onClick={() => setShowProfileMenu((v) => !v)} aria-expanded={showProfileMenu} aria-label={`Menu for ${ownerName}`} className={round}>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-grad-selection text-sm font-semibold text-white">{ownerInitial}</span>
          </button>
          {showProfileMenu && (
            <div className="card absolute right-0 z-50 mt-2 w-60 !rounded-[20px] !p-2 !shadow-pop">
              <div className="px-3 py-2">
                <p className="truncate text-[15px] font-semibold">{ownerName}</p>
                <p className="truncate text-[13px] text-ink-muted">{ownerEmail}</p>
              </div>
              <Link href="/settings" onClick={() => setShowProfileMenu(false)} className={menuItem}>
                <Icon name="settings" />
                Settings
              </Link>
              <Link href="/server" onClick={() => setShowProfileMenu(false)} className={menuItem}>
                <Icon name="server" />
                Server status
              </Link>
              {traces_url && (
                <a href={traces_url} target="_blank" rel="noopener noreferrer" onClick={() => setShowProfileMenu(false)} className={menuItem}>
                  <Icon name="external" />
                  Phoenix traces
                </a>
              )}
            </div>
          )}
        </div>
      </header>

      {commandOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-16 sm:pt-24" onClick={() => setCommandOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search and commands"
            className="card flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden !p-0 !shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-border px-4 py-2">
              <Icon name="search" className="text-ink-muted" />
              <input
                ref={commandInputRef}
                type="text"
                value={commandQuery}
                onChange={(e) => {
                  setCommandQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={handleCommandKeyDown}
                placeholder="Find a page or a command"
                aria-label="Find a page or a command"
                className="h-11 w-full min-w-0 bg-transparent text-base text-ink outline-none placeholder:text-ink-muted"
              />
              {commandQuery && (
                <button type="button" onClick={() => setCommandQuery("")} className="btn-quiet !px-3">
                  Clear
                </button>
              )}
              <button type="button" onClick={() => setCommandOpen(false)} aria-label="Close search" className="btn-quiet !p-0">
                <Icon name="close" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {filteredCommands.length === 0 ? (
                <p className="py-12 text-center text-[15px] text-ink-muted">No matching commands or pages.</p>
              ) : (
                filteredCommands.map((item, index) => {
                  const isSelected = index === selectedIndex;
                  const isExecuting = executingActionId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      ref={isSelected ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                      onClick={() => handleExecute(item)}
                      onMouseEnter={() => setSelectedIndex(index)}
                      className={cn("flex min-h-[52px] w-full items-center gap-3 rounded-tile px-3 py-1.5 text-left", isSelected && "bg-track")}
                    >
                      <Icon name={item.icon} className={isSelected ? "text-tint" : "text-ink-muted"} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{item.title}</span>
                        {item.subtitle && <span className="block truncate text-[13px] text-ink-muted">{item.subtitle}</span>}
                      </span>
                      <span className="shrink-0 text-[13px] text-ink-muted">{isExecuting ? "Working…" : item.category}</span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="hidden gap-4 border-t border-border px-4 py-2 text-[13px] text-ink-muted sm:flex">
              <span>↑↓ to move</span>
              <span>Enter to run</span>
              <span>Esc to close</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
