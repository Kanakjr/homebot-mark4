"use client";

import { useState, useCallback, useEffect } from "react";
import { takeCameraSnapshot, getSnapshotUrl, getCameraStreamUrl } from "@/lib/api";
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
      <div className="relative aspect-video overflow-hidden rounded-tile bg-track">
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
          <div className="flex h-full items-center justify-center text-ink-muted text-[13px]">
            {loading ? "Loading..." : "No snapshot"}
          </div>
        )}
        {loading && !live && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-tint border-t-transparent" />
          </div>
        )}
        <button
          onClick={(e) => { e.stopPropagation(); setLive((v) => !v); }}
          aria-pressed={live}
          className="chip absolute right-2 top-2 z-10 !min-h-11"
        >
          {live && <span className="h-2 w-2 rounded-full bg-ok" />}
          {live ? "Live" : "Paused"}
        </button>
      </div>
      <button
        onClick={refresh}
        disabled={loading}
        className="btn w-full"
      >
        New picture
      </button>
    </div>
  );
}
