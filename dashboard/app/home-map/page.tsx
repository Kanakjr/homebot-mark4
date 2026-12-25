"use client";

import { useState, useEffect, useCallback } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import { useEntities } from "@/lib/hooks/useEntities";
import { getFloorplanConfig, toggleEntity, takeCameraSnapshot, getSnapshotUrl } from "@/lib/api";
import type { FloorplanConfig, EntityInfo } from "@/lib/types";
import FloorplanMap from "@/components/FloorplanMap";

export default function HomeMapPage() {
  const { data: entities, loading: entitiesLoading } = useEntities(10_000);
  const [floorplanConfig, setFloorplanConfig] = useState<FloorplanConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<string | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);

  useEffect(() => {
    getFloorplanConfig()
      .then(setFloorplanConfig)
      .catch((err) => setError(err.message))
      .finally(() => setConfigLoading(false));
  }, []);

  const flatEntities: Record<string, EntityInfo> = {};
  if (entities) {
    for (const group of Object.values(entities.domains)) {
      for (const e of group.entities) {
        flatEntities[e.entity_id] = e;
      }
    }
  }

  const handleDeviceClick = useCallback(
    async (svgId: string) => {
      if (!floorplanConfig) return;
      const mapping = floorplanConfig.devices.find((d) => d.svg_id === svgId);
      if (!mapping) return;

      const { entity_id, type } = mapping;

      if (type === "light" || type === "switch" || type === "fan") {
        try {
          await toggleEntity(entity_id);
        } catch (err) {
          setError((err as Error).message);
        }
      } else if (type === "camera") {
        try {
          const res = await takeCameraSnapshot(entity_id);
          setSnapshotUrl(getSnapshotUrl(res.filename));
          setSelectedDevice(svgId);
        } catch (err) {
          setError((err as Error).message);
        }
      } else {
        setSelectedDevice(svgId === selectedDevice ? null : svgId);
      }
    },
    [floorplanConfig, selectedDevice],
  );

  const loading = entitiesLoading || configLoading;

  const selectedMapping = floorplanConfig?.devices.find((d) => d.svg_id === selectedDevice);
  const selectedEntity = selectedMapping ? flatEntities[selectedMapping.entity_id] : null;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto pb-28">
      <BlurFade delay={0}>
        <div className="pb-3 border-b border-border">
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Home Map</h1>
          <p className="text-xs sm:text-sm text-subtle-taupe">
            Interactive floor plan with live device states and controls
          </p>
        </div>
      </BlurFade>

      {error && (
        <div className="flex items-center justify-between rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3">
          <p className="text-sm text-red-500 font-medium">{error}</p>
          <button onClick={() => setError(null)} className="text-xs text-red-500/80 hover:text-red-500 underline font-semibold">dismiss</button>
        </div>
      )}

      {loading && (
        <div className="flex items-center justify-center py-20 text-muted-taupe font-mono text-sm animate-pulse">
          Loading floor plan...
        </div>
      )}

      {!loading && floorplanConfig && (
        <BlurFade delay={0.1}>
          <div className="flex flex-col lg:flex-row gap-6">
            <div className="flex-1 rounded-2xl border border-border bg-card p-6 overflow-auto shadow-xs">
              <FloorplanMap
                config={floorplanConfig}
                entities={flatEntities}
                onDeviceClick={handleDeviceClick}
                selectedDevice={selectedDevice}
              />
            </div>

            {selectedDevice && selectedMapping && (
              <div className="w-full lg:w-80 shrink-0 rounded-2xl border border-border bg-card p-5 space-y-4 shadow-sm h-fit">
                <div className="border-b border-border pb-3">
                  <h3 className="text-base font-bold text-foreground">{selectedMapping.label}</h3>
                  <span className="text-[11px] font-mono text-muted-taupe uppercase tracking-wider">{selectedMapping.type}</span>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-subtle-taupe font-medium">Entity</span>
                    <span className="text-xs text-foreground font-mono truncate max-w-[170px]" title={selectedMapping.entity_id}>
                      {selectedMapping.entity_id}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-subtle-taupe font-medium">Type</span>
                    <span className="text-xs text-foreground font-mono capitalize">{selectedMapping.type}</span>
                  </div>
                  {selectedEntity && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-subtle-taupe font-medium">State</span>
                        <span className={`text-xs font-mono font-semibold px-2 py-0.5 rounded-full ${
                          selectedEntity.state === "on" || selectedEntity.state === "home" || selectedEntity.state === "playing"
                            ? "bg-green-500/10 text-green-500"
                            : "bg-elevated text-subtle-taupe"
                        }`}>
                          {selectedEntity.state}
                        </span>
                      </div>
                      {selectedEntity.brightness != null && (
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-subtle-taupe font-medium">Brightness</span>
                          <span className="text-xs text-foreground font-mono font-semibold">
                            {Math.round((selectedEntity.brightness / 255) * 100)}%
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {selectedMapping.type === "camera" && snapshotUrl && (
                  <div className="mt-3">
                    <img src={snapshotUrl} alt="Camera snapshot" className="w-full rounded-xl border border-border shadow-xs object-cover aspect-video" />
                  </div>
                )}

                <div className="pt-2 space-y-2">
                  {(selectedMapping.type === "light" || selectedMapping.type === "switch" || selectedMapping.type === "fan") && (
                    <button
                      onClick={() => handleDeviceClick(selectedDevice)}
                      className="w-full rounded-full bg-[#F27A24] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm transition-all"
                    >
                      Toggle {selectedMapping.label}
                    </button>
                  )}

                  <button
                    onClick={() => { setSelectedDevice(null); setSnapshotUrl(null); }}
                    className="w-full rounded-full border border-border bg-card px-4 py-2 text-xs font-medium text-subtle-taupe hover:text-foreground hover:bg-hover transition-colors shadow-xs"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </BlurFade>
      )}
    </div>
  );
}
