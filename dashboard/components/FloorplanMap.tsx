"use client";

import { DEVICE_ICONS, placed, SAMPLE_ROOMS, stateOf } from "@/lib/floorplan";
import type { EntityInfo, FloorplanConfig } from "@/lib/types";

interface FloorplanMapProps {
  config: FloorplanConfig;
  entities: Record<string, EntityInfo>;
  onDeviceClick: (svgId: string) => void;
  selectedDevice: string | null;
}

export default function FloorplanMap({ config, entities, onDeviceClick, selectedDevice }: FloorplanMapProps) {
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
            fill="var(--elevated)"
            stroke="var(--border-subtle)"
            strokeWidth={1.5}
          />
          <text x={room.x + 20} y={room.y + 32} fill="var(--muted-taupe, #888)" fontSize={15} fontWeight={600}>
            {room.name}
          </text>
        </g>
      ))}

      {placed(config.devices).map((device) => {
        const { isOn, text } = stateOf(entities[device.entity_id], device.type);
        const pick = () => onDeviceClick(device.svg_id);
        return (
          <g
            key={device.svg_id}
            transform={`translate(${device.x}, ${device.y})`}
            role="button"
            tabIndex={0}
            aria-label={`${device.label}: ${text}`}
            onClick={pick}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                pick();
              }
            }}
            style={{ cursor: "pointer" }}
          >
            <title>{`${device.label}: ${text}`}</title>
            <circle
              r={26}
              fill={isOn ? "#F27A24" : "var(--card-surface)"}
              stroke={selectedDevice === device.svg_id ? "#F27A24" : "var(--border-subtle)"}
              strokeWidth={selectedDevice === device.svg_id ? 3 : 1.5}
            />
            <path
              d={DEVICE_ICONS[device.type] ?? DEVICE_ICONS.sensor}
              fill="none"
              stroke={isOn ? "#fff" : "currentColor"}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              transform="translate(-12, -12)"
            />
            <text y={46} textAnchor="middle" fill="currentColor" fontSize={13} fontWeight={600}>
              {device.type === "sensor" ? text : device.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
