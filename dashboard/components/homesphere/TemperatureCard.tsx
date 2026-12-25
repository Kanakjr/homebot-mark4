"use client";

import type { EntityInfo } from "@/lib/types";
import type { HomeLayout } from "@/lib/home";
import { numericState } from "@/lib/readings";
import { Card, CardTitle } from "@/components/ui";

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

  const humidity =
    hum === null
      ? "Humidity: no reading"
      : `${Math.round(hum.value)}% humid${hum.fromPurifier && !temp?.fromPurifier && temp !== null ? " (purifier)" : ""}`;

  return (
    <Card className="flex h-full flex-col justify-between gap-1">
      <CardTitle className="!mb-0">Temperature</CardTitle>
      <div>
        <p className={temp === null ? "text-xl font-semibold text-ink-muted" : "big-number"}>
          {temp === null ? "No reading" : <>{Math.round(temp.value)}&deg;C</>}
        </p>
        <p className="text-[13px] text-ink-muted">{[comfort, humidity].filter(Boolean).join(" · ")}</p>
        <p className="text-[13px] text-ink-muted">
          {source}
          {pm25 !== null && (
            <>
              {" · "}
              <span className={aqiClean ? "text-ok" : "text-warn"}>{aqiClean ? "Air clean" : `Fine dust ${Math.round(pm25)}`}</span>
            </>
          )}
        </p>
      </div>
    </Card>
  );
}
