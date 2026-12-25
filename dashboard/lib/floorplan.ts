import type { EntityInfo, FloorplanDevice, FloorplanRoom } from "./types";

/** A made-up home, drawn until this one saves its own rooms (PUT /api/floorplan/config). */
export const SAMPLE_ROOMS: FloorplanRoom[] = [
  { name: "Living room", x: 20, y: 20, width: 400, height: 280 },
  { name: "Kitchen", x: 20, y: 315, width: 260, height: 165 },
  { name: "Hall", x: 295, y: 315, width: 125, height: 165 },
  { name: "Bedroom", x: 435, y: 20, width: 545, height: 460 },
];

const PLACES: Record<string, [number, number]> = {
  light_bed: [520, 130],
  light_lamp: [890, 130],
  light_foyer: [357, 390],
  plug_desk: [770, 130],
  plug_printer: [890, 270],
  camera_living: [650, 130],
  device_air_purifier: [520, 270],
  device_3d_printer: [890, 400],
  sensor_foyer: [520, 400],
  router_hallway: [220, 160],
  router_bedroom: [700, 270],
};

/** 24 x 24 line icons. */
export const DEVICE_ICONS: Record<string, string> = {
  light: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z",
  switch: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4",
  fan: "M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7",
  camera: "M3 7h12v10H3ZM15 11l6-3v8l-6-3Z",
  sensor: "M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0Z",
  device_tracker: "M4 9a12 12 0 0 1 16 0M7 13a7 7 0 0 1 10 0M12 17v.01",
};

/** The devices that have a place on the drawing. */
export function placed(devices: FloorplanDevice[]): (FloorplanDevice & { x: number; y: number })[] {
  return devices.flatMap((device) => {
    const usual = PLACES[device.svg_id];
    const x = device.x ?? usual?.[0];
    const y = device.y ?? usual?.[1];
    return x === undefined || y === undefined ? [] : [{ ...device, x, y }];
  });
}

export function stateOf(entity: EntityInfo | undefined, type: string): { isOn: boolean; text: string } {
  if (!entity) return { isOn: false, text: "Not answering" };
  const { state } = entity;
  if (type === "sensor") {
    const value = Number(state);
    return { isOn: false, text: state !== "" && Number.isFinite(value) ? String(Math.round(value * 10) / 10) : state };
  }
  return { isOn: ["on", "home", "playing"].includes(state), text: state };
}
