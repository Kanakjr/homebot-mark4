"use client";

import type { EntityInfo } from "@/lib/types";
import type { HomeLayout } from "@/lib/home";
import { numericState } from "@/lib/readings";

interface TemperatureCardProps {
  entities: EntityInfo[];
  home: HomeLayout;
}

export default function TemperatureCard({ entities, home }: TemperatureCardProps) {
  const read = (id?: string) => (id ? numericState(entities.find((e) => e.entity_id === id)) : null);
  // Room sensor first; the air purifier only when the room sensor has no number.
  const pick = (roomId?: string, purifierId?: string) => {
    const room = read(roomId);
    if (room !== null) return { value: room, fromPurifier: false };
    const purifier = read(purifierId);
    return purifier === null ? null : { value: purifier, fromPurifier: true };
  };
  const temp = pick(home.sensors.temperature, home.sensors.air_temperature);
  const hum = pick(home.sensors.humidity, home.sensors.air_humidity);
  const pm25 = read(home.sensors.air_dust);
  const aqiClean = pm25 !== null && pm25 <= 25;
  const comfort = temp === null ? null : temp.value < 20 ? "Cool" : temp.value <= 27 ? "Comfortable" : "Warm";

  const source = temp?.fromPurifier
    ? "From air purifier"
    : temp === null && hum?.fromPurifier
      ? "Humidity from air purifier"
      : home.room;

  return (
    <div className="w-full h-full min-h-[170px] rounded-[28px] bg-card border border-border p-5 flex flex-col justify-between shadow-lg relative overflow-hidden group hover:border-foreground/20 transition-all">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-elevated flex items-center justify-center text-[#F5B027] group-hover:scale-105 transition-transform">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" />
            </svg>
          </div>
          <div>
            <h3 className="text-[15px] font-medium text-foreground leading-tight">Temperature</h3>
            <p className="text-xs text-muted-taupe leading-tight mt-0.5">{source}</p>
          </div>
        </div>

        {/* Comfort pill, only when there is a reading to judge */}
        {comfort && (
          <div
            className={`px-2.5 py-1 rounded-full bg-elevated text-[10px] font-medium border shrink-0 ${
              comfort === "Comfortable"
                ? "text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                : "text-amber-600 dark:text-amber-400 border-amber-500/20"
            }`}
          >
            {comfort}
          </div>
        )}
      </div>

      {/* Bottom Readout */}
      <div className="z-10">
        <div className="flex items-baseline gap-1">
          {temp === null ? (
            <span className="text-xl text-muted-taupe leading-none font-sans">No reading</span>
          ) : (
            <span className="text-[34px] font-normal tracking-tight text-foreground leading-none font-sans">
              {Math.round(temp.value)}&deg;C
            </span>
          )}
        </div>
        <p className="text-xs text-muted-taupe mt-1.5 flex flex-wrap items-center gap-x-2">
          <span>
            {hum === null
              ? "Humidity: no reading"
              : `${Math.round(hum.value)}% RH${hum.fromPurifier && !temp?.fromPurifier && temp !== null ? " (purifier)" : ""}`}
          </span>
          {pm25 !== null && (
            <>
              <span>&middot;</span>
              <span className={aqiClean ? "text-emerald-600 dark:text-emerald-400 font-medium" : "text-amber-600 dark:text-amber-400 font-medium"}>
                {aqiClean ? "PM2.5 Clean" : `PM2.5 ${Math.round(pm25)}`}
              </span>
            </>
          )}
        </p>
      </div>

      {/* Decorative Soft Warm Glow */}
      <div className="absolute -bottom-8 -right-8 w-28 h-28 rounded-full bg-gradient-to-tr from-[#F27A24]/10 to-[#F5B027]/15 blur-2xl pointer-events-none" />
    </div>
  );
}
