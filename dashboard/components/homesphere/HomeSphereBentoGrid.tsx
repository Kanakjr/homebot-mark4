"use client";

import { useEffect, useState, useCallback } from "react";
import LiveCameraHeroCard from "./LiveCameraHeroCard";
import WifiStatusCard from "./WifiStatusCard";
import TemperatureCard from "./TemperatureCard";
import NowPlayingMediaCard from "./NowPlayingMediaCard";
import SmartLightingCard from "./SmartLightingCard";
import DeviceTelemetryCard from "./DeviceTelemetryCard";
import ClimatePurifierCard from "./ClimatePurifierCard";
import { useEntities } from "@/lib/hooks/useEntities";
import { useStateBus } from "@/lib/hooks/use-state-bus";
import { useHome } from "@/lib/hooks/useHome";
import { hasPrinter } from "@/lib/home";
import { getNetwork } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { NetworkResponse } from "@/lib/types";

export default function HomeSphereBentoGrid() {
  const { data: entitiesData, refresh: refreshEntities } = useEntities(30_000);
  const { entities: wsEntities, refresh: refreshWs } = useStateBus();
  const [networkData, setNetworkData] = useState<NetworkResponse | null>(null);

  const { home, failed } = useHome();
  const wifi = home?.parts.includes("wifi") ?? false;

  const fetchAuxData = useCallback(async () => {
    try {
      setNetworkData(await getNetwork(6));
    } catch {
      // background polling
    }
  }, []);

  useEffect(() => {
    if (!wifi) return;
    fetchAuxData();
    const interval = setInterval(fetchAuxData, 15_000);
    return () => clearInterval(interval);
  }, [wifi, fetchAuxData]);

  const allEntities = wsEntities.length > 0
    ? wsEntities
    : entitiesData?.domains
    ? Object.values(entitiesData.domains).flatMap((d) => d?.entities ?? [])
    : [];

  const handleRefresh = useCallback(() => {
    refreshEntities();
    refreshWs();
  }, [refreshEntities, refreshWs]);

  if (!home) {
    return (
      <p className="px-1 py-16 text-center text-sm text-muted-taupe" role="status">
        {failed ? "HomeBot did not say which devices this home has. Trying again…" : "Loading your home…"}
      </p>
    );
  }

  const { sensors } = home;
  const camera = home.cameras.length > 0;
  const climate = Boolean(sensors.temperature || sensors.humidity || sensors.air_temperature || sensors.air_dust);
  const music = home.parts.includes("music") || allEntities.some((e) => e.entity_id.startsWith("media_player."));
  const status = [wifi, climate].filter(Boolean).length;

  // The cards that are there share the row.
  const cards = [home.lamps.length > 0, hasPrinter(home), Boolean(home.purifier)].filter(Boolean).length;
  const span = cards === 1 ? "md:col-span-12 xl:col-span-12" : cards === 2 ? "md:col-span-6 xl:col-span-6" : undefined;

  if (!camera && !status && !music && !cards) {
    return (
      <p className="px-1 py-16 text-center text-sm text-muted-taupe">
        No devices are set up yet. Add them to config/plugins.yaml and config/home_devices.yaml.
      </p>
    );
  }

  return (
    <div className="w-full max-w-[1600px] 2xl:max-w-[1800px] mx-auto space-y-5 pb-8 animate-in fade-in duration-300">
      {/* 12-Column Responsive Bento Grid */}
      <div className="grid grid-cols-12 gap-5">
        {camera && (
          <LiveCameraHeroCard
            cameras={home.cameras}
            room={home.room}
            className={!status && !music ? "xl:col-span-12" : undefined}
          />
        )}

        {/* Beside the camera (h-[360px] split into 2 rows), or across the page without one */}
        {(status > 0 || music) && (
          <div className={cn("col-span-12 flex flex-col justify-between gap-5 h-auto", camera && "xl:col-span-5 xl:h-[360px]")}>
            {status > 0 && (
              <div className={cn("grid grid-cols-1 gap-5 h-auto", status === 2 && "sm:grid-cols-2", music ? "xl:h-[170px]" : "xl:h-full")}>
                {wifi && (
                  <WifiStatusCard
                    downSpeedKbps={networkData?.stale ? undefined : networkData?.total_down_kbps}
                    upSpeedKbps={networkData?.stale ? undefined : networkData?.total_up_kbps}
                  />
                )}
                {climate && <TemperatureCard entities={allEntities} home={home} />}
              </div>
            )}
            {music && (
              <div className={cn("w-full h-auto", status > 0 ? "xl:h-[170px]" : "xl:h-full")}>
                <NowPlayingMediaCard entities={allEntities} />
              </div>
            )}
          </div>
        )}

        {home.lamps.length > 0 && (
          <SmartLightingCard home={home} entities={allEntities} onRefresh={handleRefresh} className={span} />
        )}
        {hasPrinter(home) && <DeviceTelemetryCard entities={allEntities} onRefresh={handleRefresh} className={span} />}
        {home.purifier && (
          <ClimatePurifierCard
            purifier={home.purifier}
            sensors={sensors}
            entities={allEntities}
            onRefresh={handleRefresh}
            className={span}
          />
        )}
      </div>
    </div>
  );
}
