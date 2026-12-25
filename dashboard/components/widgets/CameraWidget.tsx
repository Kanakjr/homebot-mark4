"use client";

import { useState, useCallback, useEffect } from "react";
import { takeCameraSnapshot, getSnapshotUrl, getCameraStreamUrl } from "@/lib/api";
import { cn } from "@/lib/utils";
import WebRtcPlayer from "@/components/WebRtcPlayer";

interface CameraWidgetProps {
  config: { entity_id: string };
}

export default function CameraWidget({ config }: CameraWidgetProps) {
  const [filename, setFilename] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ts, setTs] = useState(0);
  const [live, setLive] = useState(true);
  const [imgError, setImgError] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setImgError(false);
    try {
      const result = await takeCameraSnapshot(config.entity_id);
      setFilename(result.filename);
      setTs(Date.now());
    } catch {
      setImgError(true);
    } finally {
      setLoading(false);
    }
  }, [config.entity_id]);

  useEffect(() => {
    if (!live) refresh();
  }, [refresh, live]);

  const imgUrl = filename ? `${getSnapshotUrl(filename)}?t=${ts}` : null;
  const streamUrl = getCameraStreamUrl(config.entity_id);

  return (
    <div className="space-y-2">
      <div className="relative aspect-video rounded-lg bg-black/40 overflow-hidden group">
        {live ? (
          <WebRtcPlayer
            streamId={config.entity_id}
            fitCover={false}
            onSnapshot={refresh}
            showControls={false}
          />
        ) : imgUrl && !imgError ? (
          <img
            src={imgUrl}
            alt={config.entity_id}
            className="h-full w-full object-contain"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-neutral-500 text-xs">
            {loading ? "Loading..." : "No snapshot"}
          </div>
        )}
        {loading && !live && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#F27A24] border-t-transparent" />
          </div>
        )}
        <button
          onClick={(e) => { e.stopPropagation(); setLive((v) => !v); }}
          className={cn(
            "absolute top-2 right-2 flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition-colors z-10",
            live
              ? "bg-emerald-500/25 text-emerald-400 border border-emerald-500/40"
              : "bg-black/60 text-white/80 hover:text-white border border-white/20 backdrop-blur-xs",
          )}
        >
          {live && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />}
          {live ? "LIVE" : "PAUSED"}
        </button>
      </div>
      <button
        onClick={refresh}
        disabled={loading}
        className={cn(
          "w-full rounded-xl bg-elevated border border-border py-2 text-xs font-semibold text-subtle-taupe hover:text-foreground hover:bg-hover transition-colors shadow-2xs",
          loading && "opacity-50",
        )}
      >
        Refresh Snapshot
      </button>
    </div>
  );
}
