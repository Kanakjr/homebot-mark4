"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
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
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm transition-all duration-200 hover:border-border/80 flex flex-col">
        {/* Video / Snapshot Container */}
        <div className="relative aspect-video bg-neutral-950 flex items-center justify-center overflow-hidden group">
          {live && isAvailable ? (
            <WebRtcPlayer
              streamId={cam.entityId}
              fitCover={fitCover}
              onSnapshot={handleTakeSnapshot}
              showControls={false}
              showBadge={false}
            />
          ) : snapshotUrl && !cam.imgError ? (
            <img
              src={snapshotUrl}
              alt={cam.friendlyName}
              className={cn(
                "h-full w-full transition-all duration-300",
                fitCover ? "object-cover" : "object-contain"
              )}
              onError={() => onRefresh()}
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-muted-taupe text-sm p-6 text-center">
              <span className="text-xl mb-1">📹</span>
              {cam.loading ? "Fetching live keyframe..." : "Feed on standby or connecting..."}
            </div>
          )}

          {cam.loading && !live && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/40 backdrop-blur-xs">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#F27A24] border-t-transparent" />
            </div>
          )}

          {/* Top-Left Overlay: Clean Unified Badges (LIVE + Status) */}
          <div className="absolute top-3 left-3 flex items-center gap-2 z-10">
            {live && isAvailable ? (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-500/80 backdrop-blur-md text-white text-[10px] font-semibold tracking-wide uppercase shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                LIVE
              </div>
            ) : (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-md text-neutral-300 border border-white/10 text-[10px] font-mono tracking-wide uppercase">
                <span className="w-1.5 h-1.5 rounded-full bg-neutral-400" />
                STANDBY
              </div>
            )}

            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-md text-neutral-200 border border-white/10 uppercase">
              {cam.state}
            </span>
          </div>

          {/* Top-Right Overlay: Fit / Fill Toggle */}
          <div className="absolute top-3 right-3 flex items-center gap-1.5 z-10 opacity-80 group-hover:opacity-100 transition-opacity">
            <button
              onClick={() => setFitCover((f) => !f)}
              title={fitCover ? "Fit to aspect ratio (un-cropped)" : "Fill frame (edge-to-edge)"}
              className="px-2.5 py-1 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md text-white text-[10px] font-mono font-medium border border-white/15 transition-all cursor-pointer shadow-sm"
            >
              {fitCover ? "⤢ Fit" : "⤡ Fill"}
            </button>
          </div>

          {/* 3D Printer Chamber Telemetry HUD Overlay */}
          {isPrinterCam && (
            <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 bg-black/65 backdrop-blur-md px-3 py-1.5 rounded-xl border border-white/15 shadow-lg select-none">
              <span className="text-sm">🖨️</span>
              <div className="flex items-center gap-2 text-[11px] font-mono text-white/90">
                <span>
                  L {hud?.current_layer ?? "—"}/{hud?.total_layers ?? "—"}
                </span>
                <span className="text-white/40">•</span>
                <span>🔥 {hud?.nozzle_temp ?? "—"}&deg;C</span>
                <span className="text-white/40">•</span>
                <span>♨️ {hud?.bed_temp ?? "—"}&deg;C</span>
              </div>
              <div className="w-[1px] h-3 bg-white/20 mx-0.5" />
              <button
                onClick={handleToggleChamberLight}
                disabled={togglingLight}
                title={`Chamber light: ${chamberLightOn ? "ON" : "OFF"}`}
                className={cn(
                  "p-1 rounded-lg text-xs transition-colors cursor-pointer",
                  chamberLightOn ? "text-[#F5B027] bg-[#F5B027]/20" : "text-white/60 hover:text-white"
                )}
              >
                💡
              </button>
            </div>
          )}
        </div>

        {/* Bottom Footer: Dedicated Exclusively to Interactive Actions */}
        <div className="flex items-center justify-between px-4 py-3 bg-card border-t border-border/50">
          <div className="min-w-0 pr-2">
            <p className="text-sm font-semibold text-foreground truncate">
              {cam.friendlyName}
            </p>
            <p className="text-xs text-muted-taupe font-mono truncate">
              {cam.entityId}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Fullscreen Button */}
            <button
              onClick={() => setFullscreen(true)}
              title="Fullscreen Lightbox"
              className="p-1.5 rounded-full bg-elevated hover:bg-elevated/80 border border-border text-muted-taupe hover:text-foreground transition-all cursor-pointer"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
              </svg>
            </button>

            {/* Live Toggle Button */}
            {isAvailable && (
              <button
                onClick={onToggleLive}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors border cursor-pointer",
                  live
                    ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/25"
                    : "bg-elevated text-subtle-taupe hover:text-foreground border-border hover:bg-hover"
                )}
              >
                {live ? "Live" : "Standby"}
              </button>
            )}

            {/* Snapshot Trigger */}
            <button
              onClick={handleTakeSnapshot}
              disabled={cam.loading}
              className="rounded-full bg-[#F27A24]/10 hover:bg-[#F27A24]/20 text-[#F27A24] border border-[#F27A24]/20 px-3 py-1 text-xs font-semibold disabled:opacity-50 transition-colors cursor-pointer active:scale-95"
            >
              Snapshot
            </button>
          </div>
        </div>
      </div>

      {/* Lightbox Modal */}
      {fullscreen && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 animate-in fade-in"
          onClick={() => setFullscreen(false)}
        >
          <div
            className="relative w-full max-w-5xl rounded-[28px] overflow-hidden border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-4 right-4 z-20">
              <button
                onClick={() => setFullscreen(false)}
                className="w-10 h-10 rounded-full bg-black/60 border border-white/20 text-white flex items-center justify-center hover:bg-black cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="aspect-video w-full bg-black flex items-center justify-center">
              {live && isAvailable ? (
                <WebRtcPlayer
                  streamId={cam.entityId}
                  fitCover={false}
                  onSnapshot={handleTakeSnapshot}
                  showControls={true}
                  showBadge={true}
                />
              ) : snapshotUrl ? (
                <img
                  src={snapshotUrl}
                  alt={cam.friendlyName}
                  className="w-full h-full object-contain"
                />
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
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl mx-auto pb-28">
      {/* 1. Page Header */}
      <BlurFade delay={0}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-border">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight">Cameras</h1>
            <p className="text-sm text-subtle-taupe mt-1">
              {cameras.length === 0 && !entitiesLoading
                ? "No cameras found"
                : `${cameras.length} camera${cameras.length !== 1 ? "s" : ""} connected • Low-latency WebRTC enabled`}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {allLive ? (
              <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-xs font-mono font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live Streams Active
              </span>
            ) : (
              <label className="flex items-center gap-2 text-xs text-subtle-taupe cursor-pointer select-none bg-elevated px-3 py-1.5 rounded-full border border-border">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="accent-[#F27A24] cursor-pointer"
                />
                Auto-refresh (15s)
              </label>
            )}

            <button
              onClick={refreshAll}
              className="rounded-full bg-[#F27A24] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm transition-all cursor-pointer"
            >
              Refresh All
            </button>
          </div>
        </div>
      </BlurFade>

      {entitiesLoading && cameras.length === 0 && (
        <div className="flex items-center justify-center p-12 text-muted-taupe text-sm animate-pulse">
          Loading camera feeds...
        </div>
      )}

      {/* 2. Primary Camera Grid */}
      <div className="grid gap-5 sm:grid-cols-1 lg:grid-cols-2">
        {cameras.map((cam, i) => (
          <BlurFade key={cam.entityId} delay={0.08 + i * 0.05}>
            <CameraCard
              cam={cam}
              onRefresh={() => refreshCamera(cam.entityId)}
              live={liveSet.has(cam.entityId)}
              onToggleLive={() => toggleLive(cam.entityId)}
              onSnapshotSuccess={handleSnapshotSuccess}
              printerAttrs={printerAttrs}
            />
          </BlurFade>
        ))}
      </div>

      {/* 3. Recent Captures & Timelapses Filmstrip */}
      {recentSnapshots.length > 0 && (
        <BlurFade delay={0.2}>
          <div className="rounded-2xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">📸</span>
                <h3 className="text-sm font-semibold text-foreground">Recent Captures & Timelapses</h3>
                <span className="text-[10px] font-mono text-muted-taupe bg-elevated px-2 py-0.5 rounded-full border border-border">
                  {recentSnapshots.length} frames
                </span>
              </div>
              <span className="text-xs text-muted-taupe font-mono">Click frame to expand</span>
            </div>

            <div className="flex items-center gap-3 overflow-x-auto pb-1 scrollbar-none">
              {recentSnapshots.map((item) => (
                <div
                  key={item.id}
                  onClick={() => setSelectedSnapshot(item)}
                  className="group relative w-36 sm:w-44 aspect-video shrink-0 rounded-xl overflow-hidden border border-border bg-black cursor-pointer hover:border-[#F27A24] transition-all shadow-xs"
                >
                  <img
                    src={item.url}
                    alt={item.camName}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-1.5 flex items-center justify-between text-[10px] text-white/90 font-mono">
                    <span className="truncate max-w-[80px]">{item.camName}</span>
                    <span>{item.timestamp}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </BlurFade>
      )}

      {/* Snapshot Lightbox Modal */}
      {selectedSnapshot && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 animate-in fade-in"
          onClick={() => setSelectedSnapshot(null)}
        >
          <div
            className="relative w-full max-w-4xl rounded-2xl overflow-hidden border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-card">
              <div className="flex items-center gap-2 font-mono text-xs">
                <span className="font-semibold text-foreground">{selectedSnapshot.camName}</span>
                <span className="text-muted-taupe">•</span>
                <span className="text-muted-taupe">{selectedSnapshot.timestamp}</span>
              </div>
              <button
                onClick={() => setSelectedSnapshot(null)}
                className="w-7 h-7 rounded-full bg-elevated text-muted-taupe hover:text-foreground flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="aspect-video w-full bg-black flex items-center justify-center">
              <img
                src={selectedSnapshot.url}
                alt={selectedSnapshot.camName}
                className="w-full h-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
