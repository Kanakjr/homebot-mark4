"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { getCameraStreamUrl, getSnapshotUrl, takeCameraSnapshot } from "@/lib/api";
import type { HomeCamera } from "@/lib/home";
import { cn } from "@/lib/utils";
import WebRtcPlayer from "@/components/WebRtcPlayer";
import { Icon } from "@/components/ui";

/** `cameras` is never empty: a home without one leaves the card out. */
export default function LiveCameraHeroCard({ cameras, room, className }: { cameras: HomeCamera[]; room: string; className?: string }) {
  const [picked, setSelectedCam] = useState(cameras[0].entity_id);
  const selected = cameras.find((c) => c.entity_id === picked) ?? cameras[0];
  const selectedCam = selected.entity_id;
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [isLive, setIsLive] = useState(true);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [takingSnapshot, setTakingSnapshot] = useState(false);
  const [snapshotSuccess, setSnapshotSuccess] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fitCover, setFitCover] = useState(true);
  const [imgError, setImgError] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const streamUrl = getCameraStreamUrl(selectedCam);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleTakeSnapshot = useCallback(async () => {
    setTakingSnapshot(true);
    setSnapshotSuccess(false);
    try {
      const res = await takeCameraSnapshot(selectedCam);
      setSnapshotUrl(`${getSnapshotUrl(res.filename)}?t=${Date.now()}`);
      setSnapshotSuccess(true);
      setTimeout(() => setSnapshotSuccess(false), 2500);
    } catch (err) {
      console.error("Snapshot error:", err);
    } finally {
      setTakingSnapshot(false);
    }
  }, [selectedCam]);

  const activeCamLabel = selected.name;
  const control = "flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/75 disabled:opacity-45";

  return (
    <div className={cn("relative col-span-12 min-h-[300px] overflow-hidden rounded-card bg-card shadow-soft @2xl:min-h-[360px] @4xl:col-span-7", className)}>
      {/* Video / Snapshot Media */}
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden bg-black/60">
        {isLive ? (
          <WebRtcPlayer
            key={selectedCam}
            streamId={selectedCam}
            fitCover={fitCover}
            onSnapshot={handleTakeSnapshot}
            showControls={false}
            showBadge={false}
          />
        ) : snapshotUrl ? (
          <img src={snapshotUrl} alt={`${activeCamLabel} snapshot`} className={cn("h-full w-full", fitCover ? "object-cover" : "object-contain")} />
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
            <Icon name="camera" size={32} />
            <p className="text-[15px]">Stream paused</p>
            <button
              type="button"
              onClick={() => {
                setImgError(false);
                setIsLive(true);
              }}
              className="btn-main"
            >
              Resume stream
            </button>
          </div>
        )}

        {snapshotSuccess && <div className="pointer-events-none absolute inset-0 bg-white/40 duration-500 animate-out fade-out" />}
      </div>

      {snapshotSuccess && (
        <div className="chip absolute left-3 top-16 z-10" role="status">
          <Icon name="check" size={16} className="text-ok" />
          Snapshot saved
        </div>
      )}

      {/* Controls along the top */}
      <div className="absolute right-3 top-3 z-10 flex flex-wrap justify-end gap-1.5">
        <button type="button" onClick={handleTakeSnapshot} disabled={takingSnapshot} title="Take snapshot" aria-label="Take snapshot" className={control}>
          <Line d="M4 8h3l1.5-2.5h7L17 8h3v11H4zM12 10.500a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />
        </button>
        <button type="button" onClick={() => setFullscreen(true)} title="Full screen" aria-label="Full screen" className={control}>
          <Line d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
        </button>
        <button type="button" onClick={() => setFitCover((v) => !v)} title={fitCover ? "Fit to frame" : "Fill frame"} aria-label={fitCover ? "Fit to frame" : "Fill frame"} className={control}>
          <Line d={fitCover ? "M4 6h16v12H4zM9 9.5h6v5H9z" : "M4 6h16v12H4zM7 9h10v6H7z"} />
        </button>
        <button type="button" onClick={() => setIsLive((v) => !v)} title={isLive ? "Pause live stream" : "Resume live stream"} aria-label={isLive ? "Pause live stream" : "Resume live stream"} className={control}>
          <Icon name={isLive ? "pause" : "play"} />
        </button>
      </div>

      {/* The camera's name, which also picks the camera */}
      <div className="absolute bottom-3 left-3 z-20 max-w-[calc(100%-1.5rem)]" ref={dropdownRef}>
        {dropdownOpen && (
          <div className="absolute bottom-full left-0 mb-2 max-h-56 w-60 max-w-[80vw] overflow-y-auto rounded-tile border border-border bg-card p-1.5 shadow-pop">
            {cameras.map((cam) => (
              <button
                key={cam.entity_id}
                type="button"
                aria-pressed={selectedCam === cam.entity_id}
                onClick={() => {
                  setSelectedCam(cam.entity_id);
                  setImgError(false);
                  setIsLive(true);
                  setDropdownOpen(false);
                }}
                className={cn(
                  "flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-[15px]",
                  selectedCam === cam.entity_id ? "bg-track font-semibold" : "hover:bg-track",
                )}
              >
                <span className="truncate">{cam.name}</span>
                <span className="shrink-0 text-[13px] text-ink-muted">{cam.kind === "printer" ? "Printer" : room}</span>
              </button>
            ))}
          </div>
        )}
        <button type="button" onClick={() => setDropdownOpen((v) => !v)} aria-expanded={dropdownOpen} className="chip !min-h-11 max-w-full">
          <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", isLive ? "bg-ok" : "bg-ink-muted")} />
          <span className="truncate">{activeCamLabel}</span>
          <span className="font-normal text-ink-muted">{isLive ? "Live" : "Paused"}</span>
          <Icon name="chevron" size={14} className={dropdownOpen ? "-rotate-90" : "rotate-90"} />
        </button>
      </div>

      {/* Lightbox Modal */}
      {/* In the body, so that it covers the window and not just the grid (which is a size container) */}
      {fullscreen && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 sm:p-8" onClick={() => setFullscreen(false)}>
          <div className="relative w-full max-w-5xl overflow-hidden rounded-card bg-black" onClick={(e) => e.stopPropagation()}>
            <div className="absolute right-3 top-3 z-20">
              <button type="button" onClick={() => setFullscreen(false)} aria-label="Close" className={control}>
                <Icon name="close" />
              </button>
            </div>
            <div className="flex aspect-video w-full items-center justify-center">
              <img src={streamUrl} alt={activeCamLabel} className="h-full w-full object-contain" />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** A thin line icon the shared set does not have. */
function Line({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
