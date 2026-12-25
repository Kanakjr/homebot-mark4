"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { getCameraStreamUrl, getSnapshotUrl, takeCameraSnapshot } from "@/lib/api";
import type { HomeCamera } from "@/lib/home";
import { cn } from "@/lib/utils";
import WebRtcPlayer from "@/components/WebRtcPlayer";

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
  const [voiceActive, setVoiceActive] = useState(false);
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

  return (
    <div className={cn("col-span-12 xl:col-span-7 h-[360px] relative rounded-[28px] overflow-hidden border border-border bg-card shadow-xl group", className)}>
      {/* Video / Snapshot Media */}
      <div className="w-full h-full relative bg-black/60 flex items-center justify-center overflow-hidden">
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
          <img
            src={snapshotUrl}
            alt={`${activeCamLabel} snapshot`}
            className={cn(
              "w-full h-full transition-all duration-300",
              fitCover ? "object-cover" : "object-contain",
            )}
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 text-center p-6">
            <div className="w-12 h-12 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-muted-taupe">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-6 h-6">
                <path strokeLinecap="round" strokeLinejoin="round" d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z" />
              </svg>
            </div>
            <p className="text-sm font-medium text-white">{activeCamLabel}</p>
            <p className="text-xs text-muted-taupe">Stream paused or connecting to feed...</p>
            <button
              onClick={() => {
                setImgError(false);
                setIsLive(true);
              }}
              className="mt-2 px-3 py-1.5 rounded-full bg-[#F27A24] text-white text-xs font-medium hover:brightness-110"
            >
              Resume Stream
            </button>
          </div>
        )}

        {/* Shutter Flash Animation */}
        {snapshotSuccess && (
          <div className="absolute inset-0 bg-white/40 pointer-events-none animate-out fade-out duration-500" />
        )}
      </div>

      {/* Top-Left: Live Status Pill */}
      <div className="absolute top-4 left-4 z-10 flex items-center gap-2">
        <div className="bg-black/40 backdrop-blur-md px-3.5 py-1.5 rounded-full flex items-center gap-2 border border-white/10 shadow-lg">
          <span
            className={cn(
              "w-2.5 h-2.5 rounded-full transition-colors",
              isLive ? "bg-[#FF3B30] animate-pulse" : "bg-[#8E8279]",
            )}
          />
          <span className="text-xs font-medium text-white tracking-wide">
            {isLive ? "Live" : "Standby"}
          </span>
        </div>

        {snapshotSuccess && (
          <div className="bg-emerald-500/80 backdrop-blur-md px-3 py-1 rounded-full text-[11px] font-medium text-white shadow animate-in fade-in slide-in-from-left-2">
            Snapshot saved!
          </div>
        )}
      </div>

      {/* Top-Right: Camera Selector Dropdown */}
      <div className="absolute top-4 right-4 z-10" ref={dropdownRef}>
        <button
          onClick={() => setDropdownOpen((v) => !v)}
          className="bg-white/15 backdrop-blur-md px-3.5 py-1.5 rounded-full text-xs font-medium text-white flex items-center gap-2 border border-white/20 shadow-lg hover:bg-white/25 transition-all"
        >
          <span>{activeCamLabel}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
          </svg>
        </button>

        {dropdownOpen && (
          <div className="absolute right-0 mt-2 w-48 rounded-[20px] bg-card border border-border p-1.5 shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-100">
            {cameras.map((cam) => (
              <button
                key={cam.entity_id}
                onClick={() => {
                  setSelectedCam(cam.entity_id);
                  setImgError(false);
                  setIsLive(true);
                  setDropdownOpen(false);
                }}
                className={cn(
                  "w-full text-left px-3 py-2 rounded-full text-xs font-medium flex items-center justify-between transition-colors",
                  selectedCam === cam.entity_id
                    ? "bg-foreground text-canvas font-semibold"
                    : "text-foreground/80 hover:bg-elevated hover:text-foreground",
                )}
              >
                <span>{cam.name}</span>
                <span className="text-[10px] opacity-70">{cam.kind === "printer" ? "Printer" : room}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bottom-Center: 5 Circular Glass Controls */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2.5">
        {/* Button 1: Snapshot / Shutter */}
        <button
          onClick={handleTakeSnapshot}
          disabled={takingSnapshot}
          title="Take Snapshot"
          className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 hover:bg-black/65 hover:scale-105 active:scale-95 flex items-center justify-center transition-all shadow-lg"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM18.75 10.5h.008v.008h-.008V10.5Z" />
          </svg>
        </button>

        {/* Button 2: Fullscreen Lightbox */}
        <button
          onClick={() => setFullscreen(true)}
          title="Fullscreen Lightbox"
          className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 hover:bg-black/65 hover:scale-105 active:scale-95 flex items-center justify-center transition-all shadow-lg"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
          </svg>
        </button>

        {/* Button 3: Microphone / Voice */}
        <button
          onClick={() => setVoiceActive((v) => !v)}
          title="Voice Command"
          className={cn(
            "w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition-all shadow-lg",
            voiceActive
              ? "bg-[#F27A24] text-white border-white/30 scale-105"
              : "bg-black/45 border-white/15 text-white/90 hover:bg-black/65 hover:scale-105 active:scale-95",
          )}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
          </svg>
        </button>

        {/* Button 4: Pan / View Mode Toggle */}
        <button
          onClick={() => setFitCover((v) => !v)}
          title={fitCover ? "Fit to frame" : "Fill frame"}
          className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 hover:bg-black/65 hover:scale-105 active:scale-95 flex items-center justify-center transition-all shadow-lg"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="w-5 h-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 3.75H6A2.25 2.25 0 0 0 3.75 6v1.5m0 9V18A2.25 2.25 0 0 0 6 20.25h1.5m9 0H18A2.25 2.25 0 0 0 20.25 18v-1.5m0-9V6A2.25 2.25 0 0 0 18 3.75h-1.5" />
          </svg>
        </button>

        {/* Button 5: Pause / Resume Stream */}
        <button
          onClick={() => setIsLive((v) => !v)}
          title={isLive ? "Pause Live Stream" : "Resume Live Stream"}
          className={cn(
            "w-11 h-11 rounded-full shadow-xl flex items-center justify-center hover:brightness-110 active:scale-95 transition-all border",
            isLive
              ? "bg-black/55 border-white/20 text-white hover:bg-black/75"
              : "bg-[#F27A24] border-[#F27A24] text-white"
          )}
        >
          {isLive ? (
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
              <path fillRule="evenodd" d="M6.75 5.25a.75.75 0 0 1 .75.75v12a.75.75 0 0 1-1.5 0v-12a.75.75 0 0 1 .75-.75Zm10.5 0a.75.75 0 0 1 .75.75v12a.75.75 0 0 1-1.5 0v-12a.75.75 0 0 1 .75-.75Z" clipRule="evenodd" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
              <path fillRule="evenodd" d="M4.5 5.653c0-1.427 1.529-2.33 2.779-1.643l11.54 6.347c1.295.712 1.295 2.573 0 3.286L7.28 19.99c-1.25.687-2.779-.217-2.779-1.643V5.653Z" clipRule="evenodd" />
            </svg>
          )}
        </button>
      </div>

      {/* Lightbox Modal */}
      {fullscreen && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-8"
          onClick={() => setFullscreen(false)}
        >
          <div
            className="relative w-full max-w-5xl rounded-[28px] overflow-hidden border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-4 right-4 z-20">
              <button
                onClick={() => setFullscreen(false)}
                className="w-10 h-10 rounded-full bg-black/60 border border-white/20 text-white flex items-center justify-center hover:bg-black"
              >
                ✕
              </button>
            </div>
            <div className="aspect-video w-full bg-black flex items-center justify-center">
              <img
                src={streamUrl}
                alt={activeCamLabel}
                className="w-full h-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
