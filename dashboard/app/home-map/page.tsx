"use client";

import { useState, useEffect, useCallback, type ReactNode } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader } from "@/components/ui";
import { percentOf } from "@/lib/brightness";
import { useHome } from "@/lib/hooks/useHome";
import { placed, stateOf } from "@/lib/floorplan";
import { useEntities } from "@/lib/hooks/useEntities";
import { getFloorplanConfig, toggleEntity, takeCameraSnapshot, getSnapshotUrl } from "@/lib/api";
import type { FloorplanConfig, FloorplanDevice, EntityInfo } from "@/lib/types";
import FloorplanMap from "@/components/FloorplanMap";

export default function HomeMapPage() {
  const { home } = useHome();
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

  // Until the home is known, no switch can be told apart from a protected plug.
  const isLocked = useCallback(
    (device: FloorplanDevice) =>
      device.type === "switch" && (!home || home.plugs.some((p) => p.entity_id === device.entity_id && p.protected)),
    [home],
  );

  const handleDeviceClick = useCallback(
    async (svgId: string) => {
      if (!floorplanConfig) return;
      const mapping = floorplanConfig.devices.find((d) => d.svg_id === svgId);
      if (!mapping || isLocked(mapping)) return;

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
    [floorplanConfig, selectedDevice, isLocked],
  );

  const loading = entitiesLoading || configLoading;

  const selectedMapping = floorplanConfig?.devices.find((d) => d.svg_id === selectedDevice);
  const selectedEntity = selectedMapping ? flatEntities[selectedMapping.entity_id] : null;

  const canToggle = selectedMapping && ["light", "switch", "fan"].includes(selectedMapping.type);
  const close = () => {
    setSelectedDevice(null);
    setSnapshotUrl(null);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Home map" sub="Tap a device to see it or switch it" />

      {error && (
        <div role="alert" className="card flex items-center justify-between gap-3">
          <p className="min-w-0 text-danger">{error}</p>
          <button type="button" onClick={() => setError(null)} className="btn-quiet">
            Dismiss
          </button>
        </div>
      )}

      {loading && <Empty message="Loading floor plan…" />}

      {!loading && floorplanConfig && (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Card className="flex-1 !p-3 sm:!p-6">
            <FloorplanMap
              config={floorplanConfig}
              entities={flatEntities}
              onDeviceClick={handleDeviceClick}
              selectedDevice={selectedDevice}
              isLocked={isLocked}
            />
          </Card>

          {selectedDevice && selectedMapping && (
            <Card className="w-full shrink-0 space-y-3 lg:w-80">
              <h2 className="card-title">{selectedMapping.label}</h2>

              <dl className="tile space-y-2 text-sm">
                <Row name="Type">
                  <span className="capitalize">{selectedMapping.type.replace(/_/g, " ")}</span>
                </Row>
                <Row name="Id">{selectedMapping.entity_id}</Row>
                {selectedEntity && <Row name="State">{selectedEntity.state.replace(/_/g, " ")}</Row>}
                {selectedEntity?.brightness != null && <Row name="Brightness">{percentOf(selectedEntity)}%</Row>}
              </dl>

              {selectedMapping.type === "camera" && snapshotUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={snapshotUrl} alt="Camera snapshot" className="aspect-video w-full rounded-tile object-cover" />
              )}

              <div className="flex flex-col gap-2">
                {canToggle && (
                  <button type="button" onClick={() => handleDeviceClick(selectedDevice)} className="btn-main">
                    Toggle {selectedMapping.label}
                  </button>
                )}
                <button type="button" onClick={close} className="btn">
                  Close
                </button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* On a narrow screen the drawing is too small to tap, so the same devices are listed under it. */}
      {!loading && floorplanConfig && (
        <Card className="sm:hidden">
          <CardTitle>On the map</CardTitle>
          <ul className="space-y-2">
            {placed(floorplanConfig.devices).map((device) => {
              const locked = isLocked(device);
              const row = (
                <>
                  <span className="min-w-0 truncate font-semibold">{device.label}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-sm text-ink-muted">
                    {locked && <Icon name="lock" size={16} />}
                    {stateOf(flatEntities[device.entity_id], device.type).text}
                  </span>
                </>
              );
              const shape = "tile flex min-h-11 w-full items-center justify-between gap-3 !py-2.5 text-left";
              return (
                <li key={device.svg_id}>
                  {locked ? (
                    <div className={shape} title="Protected plug: it always stays on">
                      {row}
                    </div>
                  ) : (
                    <button type="button" onClick={() => handleDeviceClick(device.svg_id)} className={shape}>
                      {row}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-ink-muted">{name}</dt>
      <dd className="min-w-0 truncate font-semibold">{children}</dd>
    </div>
  );
}
