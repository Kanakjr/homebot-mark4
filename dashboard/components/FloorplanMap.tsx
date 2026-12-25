"use client";

import { DEVICE_ICONS, placed, SAMPLE_ROOMS, stateOf } from "@/lib/floorplan";
import type { EntityInfo, FloorplanConfig, FloorplanDevice } from "@/lib/types";

interface FloorplanMapProps {
  config: FloorplanConfig;
  entities: Record<string, EntityInfo>;
  onDeviceClick: (svgId: string) => void;
  selectedDevice: string | null;
  /** A protected plug: shown with a lock and never switched. */
  isLocked: (device: FloorplanDevice) => boolean;
}

/** Neighbours on the drawing are close together; the full name is in the title and the list. */
const shortLabel = (label: string) => (label.length > 15 ? `${label.slice(0, 13).trimEnd()}…` : label);

export default function FloorplanMap({ config, entities, onDeviceClick, selectedDevice, isLocked }: FloorplanMapProps) {
  const rooms = config.rooms?.length ? config.rooms : SAMPLE_ROOMS;

  return (
    <svg viewBox="0 0 1000 500" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" className="max-w-4xl mx-auto">
      {rooms.map((room) => (
        <g key={room.name}>
          <rect
            x={room.x}
            y={room.y}
            width={room.width}
            height={room.height}
            rx={22}
            fill="var(--hb-track)"
            stroke="var(--hb-line)"
            strokeWidth={1.5}
          />
          <text x={room.x + 20} y={room.y + 32} fill="var(--hb-muted)" fontSize={15} fontWeight={600}>
            {room.name}
          </text>
        </g>
      ))}

      {placed(config.devices).map((device) => {
        const { isOn, text } = stateOf(entities[device.entity_id], device.type);
        const pick = () => onDeviceClick(device.svg_id);
        const lamp = device.type === "light";
        const selected = selectedDevice === device.svg_id;
        const locked = isLocked(device);
        const says = locked ? `${text}, protected` : text;
        return (
          <g
            key={device.svg_id}
            transform={`translate(${device.x}, ${device.y})`}
            role={locked ? "img" : "button"}
            tabIndex={locked ? undefined : 0}
            aria-label={`${device.label}: ${says}`}
            onClick={locked ? undefined : pick}
            onKeyDown={(e) => {
              if (!locked && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                pick();
              }
            }}
            style={{ cursor: locked ? "default" : "pointer" }}
          >
            <title>{`${device.label}: ${says}`}</title>
            <circle
              r={26}
              fill={isOn ? (lamp ? "var(--hb-now-bottom)" : "var(--hb-accent)") : "var(--card-surface)"}
              stroke={selected ? "var(--hb-accent)" : "var(--hb-line)"}
              strokeWidth={selected ? 4 : 1.5}
            />
            <path
              d={DEVICE_ICONS[device.type] ?? DEVICE_ICONS.sensor}
              fill="none"
              stroke={isOn ? (lamp ? "white" : "rgb(var(--hb-on-accent-rgb))") : "var(--hb-ink)"}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              transform="translate(-12, -12)"
            />
            {locked && (
              <g transform="translate(18, -18)" aria-hidden="true">
                <circle r={12} fill="var(--card-surface)" stroke="var(--hb-line)" strokeWidth={1.5} />
                <path
                  d="M6 10.500h12V20H6zM8.500 10.500V7.500a3.500 3.500 0 0 1 7 0v3"
                  fill="none"
                  stroke="var(--hb-ink)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  transform="scale(0.7) translate(-12, -12)"
                />
              </g>
            )}
            <text y={46} textAnchor="middle" fill="var(--hb-ink)" fontSize={14} fontWeight={600}>
              {shortLabel(device.type === "sensor" ? text : device.label)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
