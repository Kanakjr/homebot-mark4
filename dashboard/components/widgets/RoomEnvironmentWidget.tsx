"use client";

import { numericState } from "@/lib/readings";
import { motion } from "framer-motion";
import type { EntityInfo } from "@/lib/types";

interface RoomEnvironmentWidgetProps {
  config: {
    temperature_entity: string;
    humidity_entity: string;
    temp_thresholds?: { warn: number; critical: number };
    humidity_thresholds?: { warn: number; critical: number };
  };
  entities: EntityInfo[];
}

function MiniArc({
  value,
  min,
  max,
  color,
  size = 56,
}: {
  value: number;
  min: number;
  max: number;
  color: string;
  size?: number;
}) {
  const pct = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const r = (size - 8) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = Math.PI * r;
  const offset = circumference * (1 - pct);

  return (
    <svg width={size} height={size / 2 + 4} viewBox={`0 0 ${size} ${size / 2 + 4}`}>
      <path
        d={`M 4 ${cy} A ${r} ${r} 0 0 1 ${size - 4} ${cy}`}
        fill="none"
        stroke="var(--hb-track)"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <motion.path
        d={`M 4 ${cy} A ${r} ${r} 0 0 1 ${size - 4} ${cy}`}
        fill="none"
        stroke={color}
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        initial={{ strokeDashoffset: circumference }}
        animate={{ strokeDashoffset: offset }}
        transition={{ duration: 1, ease: "easeOut" }}
      />
    </svg>
  );
}

function getColor(
  value: number,
  thresholds: { warn: number; critical: number },
): string {
  if (value >= thresholds.critical) return "rgb(var(--hb-danger-rgb))";
  if (value >= thresholds.warn) return "var(--hb-warn)";
  return "var(--hb-ok)";
}

export default function RoomEnvironmentWidget({
  config,
  entities,
}: RoomEnvironmentWidgetProps) {
  const tempEntity = entities.find((e) => e.entity_id === config.temperature_entity);
  const humEntity = entities.find((e) => e.entity_id === config.humidity_entity);

  const temp = numericState(tempEntity) ?? NaN;
  const hum = numericState(humEntity) ?? NaN;
  const tempThresh = config.temp_thresholds ?? { warn: 32, critical: 38 };
  const humThresh = config.humidity_thresholds ?? { warn: 60, critical: 80 };
  const tempColor = getColor(temp, tempThresh);
  const humColor = getColor(hum, humThresh);

  return (
    <div className="flex items-center justify-around py-2">
      <div className="flex flex-col items-center">
        <MiniArc value={isNaN(temp) ? 15 : temp} min={15} max={45} color={tempColor} />
        <span
          className="text-2xl font-bold tabular-nums -mt-1"
          style={{ color: tempColor }}
        >
          {isNaN(temp) ? "--" : temp.toFixed(1)}
        </span>
        <span className="text-[13px] text-ink-muted font-medium mt-0.5">°C</span>
      </div>

      <div className="h-12 w-px bg-border" />

      <div className="flex flex-col items-center">
        <MiniArc value={isNaN(hum) ? 0 : hum} min={0} max={100} color={humColor} />
        <span
          className="text-2xl font-bold tabular-nums -mt-1"
          style={{ color: humColor }}
        >
          {isNaN(hum) ? "--" : Math.round(hum)}
        </span>
        <span className="text-[13px] text-ink-muted font-medium mt-0.5">% RH</span>
      </div>
    </div>
  );
}
