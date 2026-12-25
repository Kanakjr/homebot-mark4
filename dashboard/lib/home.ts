/** What this home has, from GET /api/home-layout. Nothing in the dashboard names a device of one home. */

export interface HomeLamp {
  role: "main_light" | "bedside_light" | "accent_light";
  entity_id: string;
  name: string;
  /** false for a lamp that is only on or off, such as one on a plug */
  dims: boolean;
}

export interface HomePlug {
  entity_id: string;
  name: string;
  /** must never go off */
  protected: boolean;
}

export interface HomeCamera {
  kind: "room" | "printer";
  entity_id: string;
  name: string;
}

export interface HomeSensors {
  temperature?: string;
  humidity?: string;
  door?: string;
  motion?: string;
  presence?: string;
  air_dust?: string;
  air_temperature?: string;
  air_humidity?: string;
}

export interface HomeLayout {
  room: string;
  lamps: HomeLamp[];
  purifier: string | null;
  plugs: HomePlug[];
  sensors: HomeSensors;
  cameras: HomeCamera[];
  /** printer, wifi, monitor, music, downloads, cinema */
  parts: string[];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Every row with an id and a name. A missing list means a broken reply, which is not the same as an empty home. */
function rows(value: unknown, what: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error(`The reply held no ${what}`);
  return value.map(record).filter((row) => text(row.entity_id) && text(row.name));
}

export function parseHome(reply: unknown): HomeLayout {
  const body = record(reply);
  if (!Array.isArray(body.parts)) throw new Error("The reply held no parts");
  const sensors = Object.entries(record(body.sensors)).filter(([, id]) => text(id));
  return {
    room: text(body.room) || "Room",
    lamps: rows(body.lamps, "lamps").map((l) => ({
      role: text(l.role) as HomeLamp["role"],
      entity_id: text(l.entity_id),
      name: text(l.name),
      dims: l.dims === true,
    })),
    purifier: text(body.purifier) || null,
    // Anything but a clear "no" keeps a plug locked.
    plugs: rows(body.plugs, "plugs").map((p) => ({
      entity_id: text(p.entity_id),
      name: text(p.name),
      protected: p.protected !== false,
    })),
    sensors: Object.fromEntries(sensors),
    cameras: rows(body.cameras, "cameras").map((c) => ({
      kind: c.kind === "printer" ? "printer" : "room",
      entity_id: text(c.entity_id),
      name: text(c.name),
    })),
    parts: body.parts.map(text).filter(Boolean),
  };
}

/** a, b and c */
export function listed(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
