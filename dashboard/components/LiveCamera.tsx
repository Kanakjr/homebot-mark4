"use client";

import { useEffect, useRef, useState } from "react";
import { CameraStills, CameraTag } from "@/components/HomeCards";
import { Icon } from "@/components/ui";
import type { HomeCamera } from "@/lib/home";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

/** The room camera, live when it can be and a picture twice a second until then. */
export function LiveCamera({ camera, className }: { camera: HomeCamera; className?: string }) {
  const { frozen } = useStore();
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (frozen || !("RTCPeerConnection" in window)) return;
    let over = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const pc = new RTCPeerConnection();
    const lost = () => {
      if (over) return;
      over = true;
      setLive(false);
      pc.close();
      again = setTimeout(() => setAttempt((n) => n + 1), 6000);
    };
    const slow = setTimeout(() => video.current?.readyState || lost(), 8000);
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.ontrack = (e) => {
      if (over || !video.current) return;
      video.current.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      video.current.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => ["failed", "disconnected"].includes(pc.connectionState) && lost();
    void (async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      // The dashboard's own address: the key is added on the server, never here.
      const r = await fetch(`/api/webrtc?src=${encodeURIComponent(camera.entity_id)}`, { method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp });
      if (!r.ok) throw new Error(String(r.status));
      const sdp = await r.text();
      if (!over) await pc.setRemoteDescription({ type: "answer", sdp });
    })().catch(lost);
    return () => {
      over = true;
      clearTimeout(slow);
      clearTimeout(again);
      pc.close();
      setLive(false);
    };
  }, [camera.entity_id, frozen, attempt]);

  return (
    <div ref={box} className={cn("relative isolate overflow-hidden rounded-card", className)}>
      <CameraStills camera={camera.entity_id} every={live ? 30_000 : 500} />
      <video ref={video} autoPlay muted playsInline onPlaying={() => setLive(true)} aria-label={`${camera.name}, live video`} className={cn("absolute inset-0 h-full w-full object-cover", !live && "opacity-0")} />
      <CameraTag live={live}>{live ? `${camera.name}, live` : camera.name}</CameraTag>
      <button type="button" aria-label="Full screen" title="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen?.().catch(() => {}))} className="press absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-full bg-[rgba(15,23,48,0.78)] text-white">
        <Icon name="expand" size={20} />
      </button>
    </div>
  );
}
