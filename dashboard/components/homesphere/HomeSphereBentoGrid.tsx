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
      <p className="px-1 py-16 text-center text-[15px] text-ink-muted" role="status">
        {failed ? "HomeBot did not say which devices this home has. Trying again…" : "Loading your home…"}
      </p>
    );
  }

  const { sensors } = home;
  const camera = home.cameras.length > 0;
  const climate = Boolean(sensors.temperature || sensors.humidity || sensors.air_temperature || sensors.air_dust);
  const music = home.parts.includes("music") || allEntities.some((e) => e.entity_id.startsWith("media_player."));
  const status = [wifi, climate].filter(Boolean).length;

  // The cards that are there share the row. The breakpoints follow the grid's own width, not the window's,
  // because the sidebar takes part of it.
  const cards = [home.lamps.length > 0, hasPrinter(home), Boolean(home.purifier)].filter(Boolean).length;
  const span =
    cards === 1 ? "@2xl:col-span-12 @4xl:col-span-12" : cards === 2 ? "@2xl:col-span-6 @4xl:col-span-6" : undefined;
  const side = status > 0 || music;
  // A single small card has too little to stand beside the camera: it goes underneath instead.
  const beside = camera && (music || status === 2);

  if (!camera && !status && !music && !cards) {
    return (
      <p className="px-1 py-16 text-center text-[15px] text-ink-muted">
        No devices are set up yet. Add them to config/plugins.yaml and config/home_devices.yaml.
      </p>
    );
  }

  return (
    <div className="@container w-full">
      <div className="grid grid-cols-12 gap-4">
        {camera && (
          <LiveCameraHeroCard cameras={home.cameras} room={home.room} className={!beside ? cn("@4xl:col-span-12", !side && "@4xl:min-h-[440px]") : undefined} />
        )}

        {/* Beside the camera, or across the page without one */}
        {side && (
          <div className={cn("col-span-12 flex min-w-0 flex-col gap-4", beside ? "@4xl:col-span-5" : status > 0 && music && "@4xl:grid @4xl:grid-cols-2")}>
            {status > 0 && (
              <div
                className={cn(
                  "grid gap-4",
                  // without music the stat cards share the height beside the camera
                  beside && !music ? "grid-cols-1 @md:grid-cols-2 @4xl:flex-1 @4xl:grid-cols-1" : status === 2 ? "grid-cols-1 @xs:grid-cols-2" : "grid-cols-1",
                )}
              >
                {wifi && (
                  <WifiStatusCard
                    downSpeedKbps={networkData?.stale ? undefined : networkData?.total_down_kbps}
                    upSpeedKbps={networkData?.stale ? undefined : networkData?.total_up_kbps}
                  />
                )}
                {climate && <TemperatureCard entities={allEntities} home={home} />}
              </div>
            )}
            {music && <NowPlayingMediaCard entities={allEntities} />}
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
