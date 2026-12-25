"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { getCameraFrameUrl } from "@/lib/api";
import { Icon } from "@/components/ui";

const CONTROL = "flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80";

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
      className={cn("relative w-full h-full bg-black flex items-center justify-center overflow-hidden", className)}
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
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/40">
          <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-white border-t-transparent" />
          <span className="text-[13px] font-semibold text-white">Connecting to the camera…</span>
        </div>
      )}

      {/* Status & Latency Badges */}
      {renderBadge && (
        <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-2">
          <div className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-black/60 px-3 text-[13px] font-semibold text-white">
            {!useFallback && status === "connected" ? (
              <>
                <span className="h-2 w-2 rounded-full bg-ok" />
                <span>Live video</span>
              </>
            ) : (
              <>
                <span className="h-2 w-2 rounded-full bg-warn" />
                <span>{isMjpegOnly ? "Printer camera, live" : "Live pictures"}</span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Controls Overlay */}
      {showControls && (
        <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5">
          {onSnapshot && (
            <button type="button" onClick={onSnapshot} className={CONTROL} title="Take a snapshot" aria-label="Take a snapshot">
              <Icon name="camera" size={18} />
            </button>
          )}

          {!isMjpegOnly && (
            <button
              type="button"
              onClick={() => {
                if (useFallback) {
                  startWebRtc();
                } else {
                  clearFallbackTimer();
                  setUseFallback(true);
                }
              }}
              className={cn(CONTROL, "px-4 text-[13px] font-semibold")}
              title="Switch between video and pictures"
            >
              {useFallback ? "Try video" : "Use pictures"}
            </button>
          )}

          <button type="button" onClick={toggleFullscreen} className={CONTROL} title="Full screen" aria-label={isFullscreen ? "Leave full screen" : "Full screen"}>
            <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={isFullscreen ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
