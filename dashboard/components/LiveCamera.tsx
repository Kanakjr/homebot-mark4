"use client";

import { useEffect, useRef, useState } from "react";
import { CameraStills, CameraTag } from "@/components/HomeCards";
import { Icon } from "@/components/ui";
import { HIDDEN_GRACE, retryWait } from "@/lib/camera";
import type { HomeCamera } from "@/lib/home";
import { useLingering, useLooking } from "@/lib/hooks/useLooking";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

/** The room camera, live when it can be and a picture twice a second until then. */
export function LiveCamera({ camera, className }: { camera: HomeCamera; className?: string }) {
  const { frozen } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const failures = useRef(0);
  const looking = useLooking(box);
  const wanted = useLingering(looking, HIDDEN_GRACE);

  // Looked at again while waiting to retry: try now, and start the waits over.
  useEffect(() => {
    if (!looking || failures.current === 0) return;
    failures.current = 0;
    setAttempt((n) => n + 1);
  }, [looking]);

  useEffect(() => {
    const el = video.current;
    if (frozen || !wanted || !el || !("RTCPeerConnection" in window)) return;
    let over = false;
    let playing = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const pc = new RTCPeerConnection();
    const end = () => {
      over = true;
      el.onplaying = null;
      pc.close();
      // A closed stream left in the player would report itself as playing.
      el.srcObject = null;
      setLive(false);
    };
    const lost = () => {
      if (over) return;
      end();
      clearTimeout(slow);
      again = setTimeout(() => setAttempt((n) => n + 1), retryWait(failures.current++));
    };
    const slow = setTimeout(() => playing || lost(), 8000);
    el.onplaying = () => {
      if (over) return;
      playing = true;
      failures.current = 0;
      setLive(true);
    };
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.ontrack = (e) => {
      if (over) return;
      el.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      el.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => ["failed", "disconnected"].includes(pc.connectionState) && lost();
    void (async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      // The dashboard's own address: the key is added on the server, never here.
      const r = await fetch(`/api/webrtc?src=${encodeURIComponent(camera.entity_id)}`, { method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(String(r.status));
      const sdp = await r.text();
      if (!over) await pc.setRemoteDescription({ type: "answer", sdp });
    })().catch(lost);
    return () => {
      clearTimeout(slow);
      clearTimeout(again);
      end();
    };
  }, [camera.entity_id, frozen, wanted, attempt]);

  return (
    <div ref={box} className={cn("relative isolate overflow-hidden rounded-card", className)}>
      <CameraStills camera={camera.entity_id} every={live ? 30_000 : 500} />
      <video ref={video} autoPlay muted playsInline aria-label={`${camera.name}, live video`} className={cn("absolute inset-0 h-full w-full object-cover", !live && "opacity-0")} />
      <CameraTag live={live}>{live ? `${camera.name}, live` : camera.name}</CameraTag>
      <button type="button" aria-label="Full screen" title="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen?.().catch(() => {}))} className="press absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-full bg-[rgba(15,23,48,0.78)] text-white">
        <Icon name="expand" size={20} />
      </button>
    </div>
  );
}
