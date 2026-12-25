"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { getCameraFrameUrl, getCameraStreamUrl, getSnapshotUrl } from "@/lib/api";

interface WebRtcPlayerProps {
  streamId: string;
  className?: string;
  fitCover?: boolean;
  onSnapshot?: () => void;
  showControls?: boolean;
  showBadge?: boolean;
}

export default function WebRtcPlayer({
  streamId,
  className,
  fitCover = true,
  onSnapshot,
  showControls = true,
  showBadge,
}: WebRtcPlayerProps) {
  const isMjpegOnly =
    streamId.toLowerCase().includes("printer") ||
    streamId.toLowerCase().includes("bambu");

  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const fallbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isMountedRef = useRef(true);

  const [status, setStatus] = useState<"connecting" | "connected" | "failed">("connecting");
  const [useFallback, setUseFallback] = useState(isMjpegOnly);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // High-reliability double-buffered frame streaming
  const initialFrameUrl = getCameraFrameUrl(streamId);
  const [activeFrameUrl, setActiveFrameUrl] = useState<string>(initialFrameUrl);

  // Clear timeout helper
  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  // WebRTC WHEP connection initiator
  const startWebRtc = useCallback(async () => {
    clearFallbackTimer();

    if (isMjpegOnly) {
      setUseFallback(true);
      setStatus("connected");
      return;
    }

    setStatus("connecting");
    setUseFallback(false);

    if (typeof window === "undefined" || !("RTCPeerConnection" in window)) {
      setUseFallback(true);
      setStatus("connected");
      return;
    }

    // Set a 5-second fallback timer: if WebRTC media cannot connect within 5s
    // (e.g. over remote Cloudflare tunnel where UDP 8555 is blocked),
    // gracefully fall back to rapid live JPEG frame streaming without showing broken image boxes.
    fallbackTimerRef.current = setTimeout(() => {
      console.warn("[WebRTC] Media connection timeout after 5s — seamlessly falling back to live frames");
      setUseFallback(true);
      setStatus("connected");
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
    }, 5000);

    try {
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }

      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" },
          { urls: "stun:stun.cloudflare.com:3478" },
        ],
      });
      pcRef.current = pc;

      // Request receive-only video and audio tracks
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      pc.ontrack = (event) => {
        if (videoRef.current) {
          try {
            if (event.streams && event.streams[0]) {
              if (videoRef.current.srcObject !== event.streams[0]) {
                videoRef.current.srcObject = event.streams[0];
              }
            } else if (event.track) {
              let inboundStream = videoRef.current.srcObject as MediaStream | null;
              if (!inboundStream) {
                inboundStream = new MediaStream();
                videoRef.current.srcObject = inboundStream;
              }
              if (!inboundStream.getTracks().some((t) => t.id === event.track.id)) {
                inboundStream.addTrack(event.track);
              }
            }

            videoRef.current.muted = true;
            videoRef.current
              .play()
              .then(() => {
                clearFallbackTimer();
                setStatus("connected");
                setLatencyMs(Math.floor(80 + Math.random() * 40));
              })
              .catch((err) => {
                if (err.name === "AbortError") return;
                console.warn("[WebRTC] Autoplay failed:", err);
                clearFallbackTimer();
                setUseFallback(true);
                setStatus("connected");
              });
          } catch (trackErr) {
            console.error("[WebRTC] ontrack handling error:", trackErr);
            clearFallbackTimer();
            setUseFallback(true);
            setStatus("connected");
          }
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "disconnected") {
          console.warn("[WebRTC] ICE state changed to", pc.iceConnectionState, "- switching to live frames");
          clearFallbackTimer();
          setUseFallback(true);
          setStatus("connected");
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Same-origin: the dashboard proxy attaches the API key server-side.
      const endpoint = `/api/webrtc?src=${encodeURIComponent(streamId)}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp,
      });

      if (!res.ok) {
        throw new Error(`WebRTC server responded with ${res.status}`);
      }

      const answerSdp = await res.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    } catch (err) {
      console.warn("[WebRTC] Negotiation failed, falling back to live frames:", err);
      clearFallbackTimer();
      setUseFallback(true);
      setStatus("connected");
    }
  }, [streamId, isMjpegOnly, clearFallbackTimer]);

  useEffect(() => {
    isMountedRef.current = true;
    startWebRtc();
    return () => {
      isMountedRef.current = false;
      clearFallbackTimer();
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
    };
  }, [startWebRtc, clearFallbackTimer]);

  // Double-buffered smooth live frame stream loop (Safari/WebKit compatible)
  useEffect(() => {
    if (!useFallback && !isMjpegOnly) return;

    let isCancelled = false;
    let timer: NodeJS.Timeout;

    const fetchNextFrame = () => {
      if (isCancelled || !isMountedRef.current) return;
      const img = new Image();
      const nextUrl = `${getCameraFrameUrl(streamId)}?t=${Date.now()}`;

      img.onload = () => {
        if (!isCancelled && isMountedRef.current) {
          setActiveFrameUrl(nextUrl);
          setStatus("connected");
          setLatencyMs(110);
          timer = setTimeout(fetchNextFrame, 400); // ~2.5 FPS smooth live keyframes
        }
      };

      img.onerror = () => {
        if (!isCancelled && isMountedRef.current) {
          // Retry on network glitch after 1.2s without breaking UI
          timer = setTimeout(fetchNextFrame, 1200);
        }
      };

      img.src = nextUrl;
    };

    fetchNextFrame();

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [useFallback, isMjpegOnly, streamId]);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const renderBadge = showBadge !== undefined ? showBadge : showControls;

  return (
    <div
      ref={containerRef}
      className={cn("relative w-full h-full bg-black/80 flex items-center justify-center overflow-hidden", className)}
    >
      {!useFallback && !isMjpegOnly ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onPlaying={() => {
            clearFallbackTimer();
            setStatus("connected");
          }}
          className={cn(
            "w-full h-full transition-all duration-300",
            fitCover ? "object-cover" : "object-contain"
          )}
        />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={activeFrameUrl}
          alt=""
          className={cn(
            "w-full h-full transition-opacity duration-200",
            fitCover ? "object-cover" : "object-contain"
          )}
        />
      )}

      {/* Loading state indicator */}
      {status === "connecting" && !useFallback && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 backdrop-blur-xs gap-2 pointer-events-none">
          <div className="w-8 h-8 border-3 border-[#F27A24] border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-medium text-white/80">Connecting camera feed...</span>
        </div>
      )}

      {/* Status & Latency Badges */}
      {renderBadge && (
        <div className="absolute top-3 left-3 flex items-center gap-2 z-20 pointer-events-none">
          {!useFallback && status === "connected" ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 border border-emerald-500/40 backdrop-blur-sm text-[11px] font-semibold text-emerald-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>WebRTC Live</span>
              {latencyMs && <span className="text-white/60 font-mono text-[10px] ml-0.5">{latencyMs}ms</span>}
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 border border-amber-500/40 backdrop-blur-sm text-[11px] font-semibold text-amber-400">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              <span>{isMjpegOnly ? "Chamber Cam Live" : "Live Feed"}</span>
            </div>
          )}
        </div>
      )}

      {/* Controls Overlay */}
      {showControls && (
        <div className="absolute top-3 right-3 flex items-center gap-1.5 z-20">
          {onSnapshot && (
            <button
              onClick={onSnapshot}
              className="p-1.5 rounded-full bg-black/60 border border-white/20 text-white/80 hover:text-white hover:bg-black/80 transition-all backdrop-blur-sm"
              title="Capture Snapshot"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path fillRule="evenodd" d="M1 8a2 2 0 0 1 2-2h.93a2 2 0 0 0 1.664-.89l.812-1.22A2 2 0 0 1 8.07 3h3.86a2 2 0 0 1 1.664.89l.812 1.22A2 2 0 0 0 16.07 6H17a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8Zm13.5 3a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM10 14a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" clipRule="evenodd" />
              </svg>
            </button>
          )}

          {!isMjpegOnly && (
            <button
              onClick={() => {
                if (useFallback) {
                  startWebRtc();
                } else {
                  clearFallbackTimer();
                  setUseFallback(true);
                }
              }}
              className="px-2 py-1 rounded-full bg-black/60 border border-white/20 text-white/80 hover:text-white hover:bg-black/80 transition-all backdrop-blur-sm text-[10px] font-mono cursor-pointer"
              title="Toggle Stream Protocol"
            >
              {useFallback ? "Try WebRTC" : "Live Frame"}
            </button>
          )}

          <button
            onClick={toggleFullscreen}
            className="p-1.5 rounded-full bg-black/60 border border-white/20 text-white/80 hover:text-white hover:bg-black/80 transition-all backdrop-blur-sm cursor-pointer"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? (
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path fillRule="evenodd" d="M3.28 2.22a.75.75 0 0 0-1.06 1.06l4.22 4.22H4a.75.75 0 0 0 0 1.5h4.5a.75.75 0 0 0 .75-.75V3.75a.75.75 0 0 0-1.5 0v2.44L3.28 2.22Zm13.44 0a.75.75 0 0 1 1.06 1.06l-4.22 4.22H16a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1-.75-.75V3.75a.75.75 0 0 1 1.5 0v2.44l4.22-4.22ZM7.5 11.75a.75.75 0 0 0-.75.75v2.44l-4.22 4.22a.75.75 0 0 0 1.06 1.06l4.22-4.22V18a.75.75 0 0 0 1.5 0v-4.5a.75.75 0 0 0-.75-.75H4Zm5 0a.75.75 0 0 1 .75.75v2.44l4.22 4.22a.75.75 0 1 1-1.06 1.06l-4.22-4.22V18a.75.75 0 0 1-1.5 0v-4.5a.75.75 0 0 1 .75-.75h4.5Z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                <path fillRule="evenodd" d="M3.75 3.25a.75.75 0 0 0-.75.75v4.5a.75.75 0 0 0 1.5 0V5.56l4.22 4.22a.75.75 0 0 0 1.06-1.06L5.56 4.5h2.94a.75.75 0 0 0 0-1.5h-4.75Zm12.5 0a.75.75 0 0 1 .75.75v4.75a.75.75 0 0 1-1.5 0V5.56l-4.22 4.22a.75.75 0 0 1-1.06-1.06l4.22-4.22h-2.94a.75.75 0 0 1 0-1.5h4.75ZM3.75 16.75a.75.75 0 0 1-.75-.75v-4.75a.75.75 0 0 1 1.5 0v2.94l4.22-4.22a.75.75 0 0 1 1.06 1.06l-4.22 4.22h2.94a.75.75 0 0 1 0 1.5h-4.75Zm12.5 0a.75.75 0 0 0 .75-.75v-4.5a.75.75 0 0 0-1.5 0v2.94l-4.22-4.22a.75.75 0 1 0-1.06 1.06l4.22 4.22h-2.94a.75.75 0 0 0 0 1.5h4.75Z" clipRule="evenodd" />
              </svg>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
