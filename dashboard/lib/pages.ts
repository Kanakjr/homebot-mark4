/** The pages, in the order of the sidebar. The same list as the app's. */
import type { IconName } from "@/components/ui";
import type { HomeLayout } from "./home";

export interface Page {
  path: string;
  name: string;
  icon: IconName;
  /** Whether this home has anything for it. */
  there?: (home: HomeLayout) => boolean;
}

const part = (name: string) => (h: HomeLayout) => h.parts.includes(name);

export const PAGES: Page[] = [
  { path: "/", name: "Home", icon: "home" },
  { path: "/today", name: "Today", icon: "timeline" },
  { path: "/kitchen", name: "Kitchen", icon: "pan" },
  { path: "/lights", name: "Lights", icon: "light", there: (h) => h.lamps.length > 0 },
  { path: "/routines", name: "Routines", icon: "timer" },
  { path: "/air", name: "Air", icon: "air", there: (h) => h.purifier !== null },
  { path: "/power", name: "Power", icon: "power", there: (h) => h.plugs.length > 0 },
  { path: "/monitor", name: "Monitor", icon: "display", there: part("monitor") },
  { path: "/camera", name: "Camera", icon: "video", there: (h) => h.cameras.some((c) => c.kind === "room") },
  { path: "/music", name: "Music", icon: "music", there: part("music") },
  { path: "/cinema", name: "Cinema", icon: "film", there: part("cinema") },
  { path: "/printer", name: "Printer", icon: "printer", there: part("printer") },
  { path: "/system", name: "System", icon: "devices" },
];

/** What a home has. Until that is known every page counts. */
export const pagesFor = (home: HomeLayout | null) => PAGES.filter((p) => !home || !p.there || p.there(home));
export const pageAt = (path: string) => PAGES.find((p) => (p.path === "/" ? path === "/" : path === p.path || path.startsWith(`${p.path}/`)));
