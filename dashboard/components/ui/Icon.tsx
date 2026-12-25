/** Thin line icons on a 24x24 grid, as in the app. Each value is one or more SVG path strings. */
const PATHS = {
  home: "M3.5 10.5 12 3.5l8.5 7M5.5 9v11h13V9M10 20v-5.5h4V20",
  today: "M4 5h16v5H4zM4 14h16v5H4z",
  light: "M8 3.5h8l2.5 8h-13zM12 11.5v8M8.5 20.5h7",
  air: "M3 8h10.5a2.5 2.5 0 1 0-2.3-3.4M3 12h15a2.5 2.5 0 1 1-2.3 3.4M3 16h7a2.3 2.3 0 1 1-2.1 3.2",
  power: "M13 2.5 5 13.5h6l-1 8 9-12h-6.5z",
  camera: "M3 7.5A1.5 1.5 0 0 1 4.5 6h9A1.5 1.5 0 0 1 15 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 16.5zM15 10.5l6-3.5v10l-6-3.5",
  music: "M9 17.5V5l10-2v12.5M9 17.5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0zM19 15.5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0z",
  printer: "M12 3 20 7.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  wifi: "M2.5 9a14 14 0 0 1 19 0M5.8 12.5a9.2 9.2 0 0 1 12.4 0M9 16a4.6 4.6 0 0 1 6 0M12 19.5h.01",
  devices: "M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5h.01M7.5 16.5h.01",
  settings:
    "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM10.5 3h3l.5 2.3 1.8.8 2-1.3 2.1 2.1-1.3 2 .8 1.8 2.3.5v3l-2.3.5-.8 1.8 1.3 2-2.1 2.1-2-1.3-1.8.8-.5 2.3h-3l-.5-2.3-1.8-.8-2 1.3-2.1-2.1 1.3-2-.8-1.8-2.3-.5v-3l2.3-.5.8-1.8-1.3-2 2.1-2.1 2 1.3 1.8-.8z",
  chat: "M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  server: "M5 4h14l2.5 10v5h-19v-5zM2.5 14h19M6.5 16.7h.01M10 16.7h.01",
  memory: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  routine: "M12 4a8 8 0 1 1-7.4 5M4 4v5h5M12 8v4l3 2",
  film: "M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4M8 12h8",
  download: "M12 3.5V15M7 10.5l5 5 5-5M4.5 20h15",
  map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14",
  chart: "M4 20V11M9.3 20V4M14.7 20v-7M20 20V8",
  lock: "M6 10.5h12V20H6zM8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3",
  door: "M6 21V3.5h12V21M3.5 21h17M14.5 12.5h.01",
  thermometer: "M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0zM12 9v8",
  drop: "M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.500 10 12 3 12 3z",
  play: "M7 4.5 19.5 12 7 19.5z",
  pause: "M8 5v14M16 5v14",
  next: "M5 5l10 7-10 7zM19 5v14",
  previous: "M19 5 9 12l10 7zM5 5v14",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  check: "M4.5 12.5l5 5 10-11",
  warning: "M12 4 21.5 20h-19zM12 10v4.5M12 17.3h.01",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20.5 20.5 16 16",
  bell: "M6 16.5v-6a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4",
  menu: "M4 6.5h16M4 12h16M4 17.5h16",
  chevron: "M9 5.5 15.500 12 9 18.500",
  mic: "M12 3a3 3 0 0 0-3 3v5.500a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21M8.500 21h7",
  refresh: "M19.500 8A8 8 0 1 0 20 12M20 4v4.500h-4.500",
  trash: "M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13M10 11v5M14 11v5",
  edit: "M4 20h4L19.500 8.500l-4-4L4 16zM13.500 6.500l4 4",
  speaker: "M4 9.500h3.500L12 5.500v13l-4.500-4H4zM15.500 9a4 4 0 0 1 0 6M18 6.500a7.500 7.500 0 0 1 0 11",
  pin: "M9 3.500h6l-1 6 3.500 3.500v1.500h-11V13L10 9.500zM12 14.500V21",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  phone: "M7 3h10v18H7zM11 18h2",
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 20.500a7.500 7.500 0 0 1 15 0",
  moon: "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400",
  target: "M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ? `shrink-0 ${className}` : "shrink-0"}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
