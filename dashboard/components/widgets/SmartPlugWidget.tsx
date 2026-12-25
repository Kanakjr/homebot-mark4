"use client";

import { Switch } from "@/components/ui/Switch";
import { useState } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { toggleEntity } from "@/lib/api";
import type { EntityInfo } from "@/lib/types";

interface SmartPlugWidgetProps {
  config: {
    switch_entity: string;
    power_entity: string;
    today_entity: string;
    month_entity: string;
    voltage_entity: string;
    current_entity: string;
    overheated_entity?: string;
    overloaded_entity?: string;
  };
  entities: EntityInfo[];
  onRefresh?: () => void;
}

function MiniGauge({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = Math.min(value / max, 1);
  return (
    <div className="h-1.5 w-full rounded-full bg-track overflow-hidden">
      <motion.div
        className="h-full rounded-full"
        style={{ backgroundColor: color }}
        initial={{ width: 0 }}
        animate={{ width: `${pct * 100}%` }}
        transition={{ duration: 0.8, ease: "easeOut" }}
      />
    </div>
  );
}

export default function SmartPlugWidget({ config, entities, onRefresh }: SmartPlugWidgetProps) {
  const [toggling, setToggling] = useState(false);

  const find = (eid: string) => entities.find((e) => e.entity_id === eid);
  const num = (eid: string) => {
    const v = parseFloat(find(eid)?.state ?? "");
    return isNaN(v) ? 0 : v;
  };

  const switchEntity = find(config.switch_entity);
  const isOn = switchEntity?.state === "on";
  const power = num(config.power_entity);
  const todayKwh = num(config.today_entity);
  const monthKwh = num(config.month_entity);
  const voltage = num(config.voltage_entity);
  const current = num(config.current_entity);
  const overheated = config.overheated_entity ? find(config.overheated_entity)?.state === "on" : false;
  const overloaded = config.overloaded_entity ? find(config.overloaded_entity)?.state === "on" : false;

  const powerColor = power > 500 ? "rgb(var(--hb-danger-rgb))" : power > 100 ? "var(--hb-warn)" : power > 10 ? "var(--hb-ok)" : "var(--hb-muted)";
  const hasWarning = overheated || overloaded;

  const handleToggle = async () => {
    setToggling(true);
    try {
      await toggleEntity(config.switch_entity);
      onRefresh?.();
    } finally {
      setTimeout(() => setToggling(false), 600);
    }
  };

  return (
    <div className="space-y-3">
      {/* Toggle + warnings */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {hasWarning && (
            <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[13px] font-semibold text-danger">
              {overheated ? "HOT" : "OVERLOAD"}
            </span>
          )}
          <span className={cn(
            "text-[13px] font-semibold capitalize",
            isOn ? "text-ok" : "text-ink-muted",
          )}>
            {isOn ? "Active (On)" : "Standby (Off)"}
          </span>
        </div>
        <Switch checked={isOn} onChange={handleToggle} label="Plug power" disabled={toggling} />
      </div>

      {/* Power draw */}
      <div>
        <div className="flex items-baseline gap-1">
          <span className="text-3xl font-bold tabular-nums" style={{ color: isOn ? powerColor : "var(--hb-muted)" }}>
            {isOn ? (power >= 1 ? power.toFixed(1) : power.toFixed(2)) : "--"}
          </span>
          <span className="text-[13px] text-ink-muted font-medium">W</span>
        </div>
        {isOn && <MiniGauge value={power} max={1000} color={powerColor} />}
      </div>

      {/* Consumption */}
      <div className="flex items-center justify-between">
        <div>
          <span className="text-[13px] text-ink-muted block font-medium">Today</span>
          <span className="text-sm tabular-nums font-semibold text-foreground">{todayKwh.toFixed(3)}</span>
          <span className="text-[13px] text-ink-muted ml-0.5">kWh</span>
        </div>
        <div className="text-right">
          <span className="text-[13px] text-ink-muted block font-medium">Month</span>
          <span className="text-sm tabular-nums font-semibold text-foreground">{monthKwh.toFixed(2)}</span>
          <span className="text-[13px] text-ink-muted ml-0.5">kWh</span>
        </div>
      </div>

      {/* Voltage / Current */}
      <div className="flex items-center justify-between pt-2 border-t border-border">
        <span className="text-[13px] tabular-nums text-ink-muted">{voltage.toFixed(1)} V</span>
        <span className="text-[13px] tabular-nums text-ink-muted">{current.toFixed(2)} A</span>
      </div>
    </div>
  );
}
