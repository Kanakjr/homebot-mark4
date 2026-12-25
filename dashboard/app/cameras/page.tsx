"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader } from "@/components/ui";
import { useEntities } from "@/lib/hooks/useEntities";
import { takeCameraSnapshot, getSnapshotUrl, executeEntityAction, toggleEntity } from "@/lib/api";
import { cn } from "@/lib/utils";
import WebRtcPlayer from "@/components/WebRtcPlayer";

interface CameraState {
  entityId: string;
  friendlyName: string;
  state: string;
  filename: string | null;
  loading: boolean;
  lastRefresh: number;
  imgError: boolean;
}

interface SnapshotItem {
  id: string;
  url: string;
  camName: string;
  entityId: string;
  timestamp: string;
}

const OVERLAY = "flex min-h-7 items-center gap-1.5 rounded-full bg-black/60 px-2.5 text-[13px] font-semibold text-white";
const CLOSE = "flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/30";

function CameraCard({
  cam,
  onRefresh,
  live,
  onToggleLive,
  onSnapshotSuccess,
  printerAttrs,
}: {
  cam: CameraState;
  onRefresh: () => void;
  live: boolean;
  onToggleLive: () => void;
  onSnapshotSuccess: (item: SnapshotItem) => void;
  printerAttrs?: Record<string, any>;
}) {
  const [fitCover, setFitCover] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [chamberLightOn, setChamberLightOn] = useState(
    printerAttrs?.chamber_light === "on"
  );
  const [togglingLight, setTogglingLight] = useState(false);
  // An offline printer reports zeros; those are not readings.
  const hud = printerAttrs?.is_online === false ? undefined : printerAttrs;

  const snapshotUrl = cam.filename
    ? `${getSnapshotUrl(cam.filename)}?t=${cam.lastRefresh}`
    : null;
  const isAvailable = cam.state !== "unavailable";
  const isPrinterCam =
    cam.entityId.toLowerCase().includes("printer") ||
    cam.entityId.toLowerCase().includes("bambu");

  const handleTakeSnapshot = async () => {
    try {
      const res = await takeCameraSnapshot(cam.entityId);
      const url = `${getSnapshotUrl(res.filename)}?t=${Date.now()}`;
      onSnapshotSuccess({
        id: `${cam.entityId}-${Date.now()}`,
        url,
        camName: cam.friendlyName,
        entityId: cam.entityId,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      });
      onRefresh();
    } catch (err) {
      console.error("Snapshot error:", err);
    }
  };

  const handleToggleChamberLight = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (togglingLight) return;
    setTogglingLight(true);
    try {
      await executeEntityAction("sensor.printer_status", "toggle_light");
      setChamberLightOn((prev) => !prev);
    } catch (err) {
      console.error("Chamber light error:", err);
    } finally {
      setTimeout(() => setTogglingLight(false), 400);
    }
  };

  return (
    <>
      <div className="card flex min-w-0 flex-col !p-2.5">
        {/* Video / Snapshot Container */}
        <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-tile bg-black">
          {live && isAvailable ? (
            <WebRtcPlayer streamId={cam.entityId} fitCover={fitCover} onSnapshot={handleTakeSnapshot} showControls={false} showBadge={false} />
          ) : snapshotUrl && !cam.imgError ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={snapshotUrl}
              alt={cam.friendlyName}
              className={cn("h-full w-full", fitCover ? "object-cover" : "object-contain")}
              onError={() => onRefresh()}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-[15px] text-white/80">
              <Icon name="camera" size={28} />
              {cam.loading ? "Getting a picture…" : "No picture yet"}
            </div>
          )}

          {cam.loading && !live && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/40">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-white border-t-transparent" />
            </div>
          )}

          {/* Top left: live or still, and the camera's state */}
          <div className="absolute left-2.5 top-2.5 z-10 flex items-center gap-1.5">
            <span className={OVERLAY}>
              <span className={cn("h-2 w-2 rounded-full", live && isAvailable ? "bg-danger" : "bg-white/60")} />
              {live && isAvailable ? "Live" : "Still"}
            </span>
            <span className={cn(OVERLAY, "capitalize")}>{cam.state}</span>
          </div>

          {/* Top right: show all of the picture, or fill the frame */}
          <button
            type="button"
            onClick={() => setFitCover((f) => !f)}
            title={fitCover ? "Show the whole picture" : "Fill the frame"}
            className="absolute right-1 top-1 z-10 flex min-h-11 min-w-11 items-center justify-center px-1.5"
          >
            <span className={OVERLAY}>{fitCover ? "Fit" : "Fill"}</span>
          </button>

          {/* Printer readings over its own camera */}
          {isPrinterCam && (
            <div className="absolute bottom-2.5 left-2.5 z-10 flex max-w-[calc(100%-1.25rem)] items-center gap-2 rounded-full bg-black/65 pl-3 text-[13px] text-white">
              <span className="flex flex-wrap gap-x-3 py-1 tabular-nums">
                <span>
                  Layer {hud?.current_layer ?? "—"}/{hud?.total_layers ?? "—"}
                </span>
                <span>Nozzle {hud?.nozzle_temp ?? "—"}&deg;</span>
                <span>Bed {hud?.bed_temp ?? "—"}&deg;</span>
              </span>
              <button
                type="button"
                onClick={handleToggleChamberLight}
                disabled={togglingLight}
                title={`Printer light: ${chamberLightOn ? "on" : "off"}`}
                aria-label="Printer light"
                aria-pressed={chamberLightOn}
                className={cn(
                  "flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full",
                  chamberLightOn ? "text-[var(--hb-now-top)]" : "text-white/70",
                )}
              >
                <Icon name="light" size={20} />
              </button>
            </div>
          )}
        </div>

        {/* Name and actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-1 pt-2.5">
          <div className="min-w-0 flex-1 basis-32">
            <h2 className="card-title truncate">{cam.friendlyName}</h2>
            <p className="truncate text-[13px] text-ink-muted">{cam.entityId}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={() => setFullscreen(true)} title="Make bigger" aria-label={`Make ${cam.friendlyName} bigger`} className="btn !px-0">
              <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </svg>
            </button>

            {isAvailable && (
              <button type="button" onClick={onToggleLive} aria-pressed={live} className={cn("btn !px-4", live && "!text-ok")}>
                {live ? "Live" : "Still"}
              </button>
            )}

            <button type="button" onClick={handleTakeSnapshot} disabled={cam.loading} className="btn-main !px-4">
              Snapshot
            </button>
          </div>
        </div>
      </div>

      {/* Lightbox Modal */}
      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={cam.friendlyName}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 sm:p-8"
          onClick={() => setFullscreen(false)}
        >
          <div className="w-full max-w-5xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3 text-white">
              <span className="card-title truncate">{cam.friendlyName}</span>
              <button type="button" onClick={() => setFullscreen(false)} aria-label="Close" className={CLOSE}>
                <Icon name="close" size={20} />
              </button>
            </div>
            <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-card bg-black">
              {live && isAvailable ? (
                <WebRtcPlayer streamId={cam.entityId} fitCover={false} onSnapshot={handleTakeSnapshot} showControls={true} showBadge={true} />
              ) : snapshotUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={snapshotUrl} alt={cam.friendlyName} className="h-full w-full object-contain" />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default function CamerasPage() {
  const { data, loading: entitiesLoading } = useEntities(60_000);
  const [cameras, setCameras] = useState<CameraState[]>([]);
  const [liveSet, setLiveSet] = useState<Set<string>>(new Set());
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [recentSnapshots, setRecentSnapshots] = useState<SnapshotItem[]>([]);
  const [selectedSnapshot, setSelectedSnapshot] = useState<SnapshotItem | null>(null);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  // Extract printer telemetry attributes for HUD
  const printerStatusEntity = data?.domains?.sensor?.entities?.find(
    (e) => e.entity_id === "sensor.printer_status"
  );
  const printerAttrs = printerStatusEntity?.attributes || {};

  useEffect(() => {
    if (!data?.domains?.camera) return;
    setCameras((prev) => {
      const existing = new Map(prev.map((c) => [c.entityId, c]));
      return (data.domains.camera.entities || []).map((e) => {
        const ex = existing.get(e.entity_id);
        return {
          entityId: e.entity_id,
          friendlyName: e.friendly_name,
          state: e.state,
          filename: ex?.filename ?? null,
          loading: ex?.loading ?? false,
          lastRefresh: ex?.lastRefresh ?? 0,
          imgError: ex?.imgError ?? false,
        };
      });
    });

    if (data.domains.camera.entities) {
      setLiveSet((prev) => {
        const next = new Set(prev);
        for (const e of data.domains.camera.entities) {
          if (e.state !== "unavailable") next.add(e.entity_id);
        }
        return next;
      });
    }
  }, [data]);

  const refreshCamera = useCallback(async (entityId: string) => {
    setCameras((prev) =>
      prev.map((c) => (c.entityId === entityId ? { ...c, loading: true, imgError: false } : c))
    );
    try {
      const result = await takeCameraSnapshot(entityId);
      const url = `${getSnapshotUrl(result.filename)}?t=${Date.now()}`;
      setCameras((prev) =>
        prev.map((c) =>
          c.entityId === entityId
            ? { ...c, filename: result.filename, loading: false, lastRefresh: Date.now(), imgError: false }
            : c
        )
      );

      const friendly =
        cameras.find((c) => c.entityId === entityId)?.friendlyName || entityId;
      setRecentSnapshots((prev) => [
        {
          id: `${entityId}-${Date.now()}`,
          url,
          camName: friendly,
          entityId,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
        ...prev.slice(0, 7),
      ]);
    } catch {
      setCameras((prev) =>
        prev.map((c) => (c.entityId === entityId ? { ...c, loading: false, imgError: true } : c))
      );
    }
  }, [cameras]);

  const refreshAll = useCallback(() => {
    cameras.forEach((c) => {
      if (c.state !== "unavailable" && !liveSet.has(c.entityId)) refreshCamera(c.entityId);
    });
  }, [cameras, liveSet, refreshCamera]);

  useEffect(() => {
    if (cameras.length > 0 && cameras.every((c) => !c.filename && !c.loading)) {
      refreshAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameras.length]);

  // If all cameras are live, snapshot auto-refresh is disabled
  const allLive = cameras.length > 0 && cameras.every((c) => liveSet.has(c.entityId));

  useEffect(() => {
    if (autoRefresh && !allLive) {
      intervalRef.current = setInterval(refreshAll, 15_000);
    } else if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [autoRefresh, allLive, refreshAll]);

  const toggleLive = useCallback((entityId: string) => {
    setLiveSet((prev) => {
      const next = new Set(prev);
      if (next.has(entityId)) next.delete(entityId);
      else next.add(entityId);
      return next;
    });
  }, []);

  const handleSnapshotSuccess = (item: SnapshotItem) => {
    setRecentSnapshots((prev) => [item, ...prev.filter((p) => p.id !== item.id).slice(0, 7)]);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Cameras"
        sub={cameras.length === 0 && !entitiesLoading ? "No cameras found" : `${cameras.length} camera${cameras.length !== 1 ? "s" : ""}`}
        right={
          <>
            {allLive ? (
              <span className="chip">
                <span className="h-2 w-2 rounded-full bg-ok" />
                All live
              </span>
            ) : (
              <label className="chip !min-h-11 cursor-pointer select-none">
                <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} className="h-4 w-4 cursor-pointer accent-[var(--hb-accent)]" />
                Refresh every 15 s
              </label>
            )}
            <button type="button" onClick={refreshAll} className="btn">
              <Icon name="refresh" size={18} />
              Refresh all
            </button>
          </>
        }
      />

      {entitiesLoading && cameras.length === 0 && <Empty message="Loading cameras…" />}

      {/* Camera grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {cameras.map((cam) => (
          <CameraCard
            key={cam.entityId}
            cam={cam}
            onRefresh={() => refreshCamera(cam.entityId)}
            live={liveSet.has(cam.entityId)}
            onToggleLive={() => toggleLive(cam.entityId)}
            onSnapshotSuccess={handleSnapshotSuccess}
            printerAttrs={printerAttrs}
          />
        ))}
      </div>

      {/* Snapshots taken on this visit */}
      {recentSnapshots.length > 0 && (
        <Card>
          <CardTitle right={<span className="tabular-nums">{recentSnapshots.length}</span>}>Snapshots</CardTitle>
          <div className="flex items-center gap-3 overflow-x-auto pb-1">
            {recentSnapshots.map((item) => (
              <button type="button" key={item.id} onClick={() => setSelectedSnapshot(item)} className="w-36 shrink-0 text-left sm:w-44">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.url} alt={item.camName} className="aspect-video w-full rounded-tile bg-black object-cover" />
                <span className="mt-1 flex justify-between gap-2 text-[13px] text-ink-muted">
                  <span className="truncate">{item.camName}</span>
                  <span className="shrink-0 tabular-nums">{item.timestamp}</span>
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* Snapshot Lightbox Modal */}
      {selectedSnapshot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selectedSnapshot.camName}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 sm:p-8"
          onClick={() => setSelectedSnapshot(null)}
        >
          <div className="w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-3 text-white">
              <span className="min-w-0 truncate">
                <span className="card-title">{selectedSnapshot.camName}</span>
                <span className="ml-2 text-sm text-white/80">{selectedSnapshot.timestamp}</span>
              </span>
              <button type="button" onClick={() => setSelectedSnapshot(null)} aria-label="Close" className={CLOSE}>
                <Icon name="close" size={20} />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={selectedSnapshot.url} alt={selectedSnapshot.camName} className="aspect-video w-full rounded-card bg-black object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
