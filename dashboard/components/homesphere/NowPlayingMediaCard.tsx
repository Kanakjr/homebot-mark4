"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { executeEntityAction, getSpotifyDevices, transferSpotifyPlayback } from "@/lib/api";
import type { SpotifyDevice } from "@/lib/types";

interface NowPlayingMediaCardProps {
  entities?: any[];
}

interface PlaybackDeviceItem {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
  isSpotify: boolean;
  entityId?: string;
}

function formatTime(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function getMediaState(entity?: any): string {
  if (!entity) return "idle";
  const attrState = (entity.attributes?.state || "").toLowerCase();
  const rawState = (entity.state || "").toLowerCase();
  if (attrState === "playing" || rawState === "playing") return "playing";
  if (attrState === "paused" || rawState === "paused") return "paused";
  if (rawState === "on" && attrState !== "paused" && attrState !== "idle") return "playing";
  return attrState || rawState || "idle";
}

function getDeviceIcon(type?: string) {
  const t = (type || "").toLowerCase();
  if (t.includes("smartphone") || t.includes("phone")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 shrink-0">
        <rect x="5" y="2" width="14" height="20" rx="2" />
        <line x1="12" y1="18" x2="12.01" y2="18" strokeWidth={3} strokeLinecap="round" />
      </svg>
    );
  }
  if (t.includes("speaker") || t.includes("echo") || t.includes("audio")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 shrink-0">
        <rect x="4" y="2" width="16" height="20" rx="3" />
        <circle cx="12" cy="14" r="4" />
        <line x1="12" y1="6" x2="12.01" y2="6" strokeWidth={3} strokeLinecap="round" />
      </svg>
    );
  }
  if (t.includes("computer") || t.includes("laptop") || t.includes("desktop")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 shrink-0">
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <line x1="2" y1="20" x2="22" y2="20" />
        <line x1="12" y1="16" x2="12" y2="20" />
      </svg>
    );
  }
  if (t.includes("watch")) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 shrink-0">
        <rect x="6" y="7" width="12" height="10" rx="3" />
        <path d="M9 7V3h6v4m-6 10v4h6v-4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5 shrink-0">
      <path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
      <line x1="2" y1="20" x2="2.01" y2="20" strokeWidth={3} strokeLinecap="round" />
    </svg>
  );
}

export default function NowPlayingMediaCard({ entities }: NowPlayingMediaCardProps) {
  // 1. Look for currently playing media player (Spotify, Alexa, etc.)
  const playingEntity = entities?.find((e: any) => {
    if (!e.entity_id?.startsWith("media_player.")) return false;
    return getMediaState(e) === "playing";
  });

  // 2. Look for Spotify entity specifically
  const spotifyEntity = entities?.find((e: any) => e.entity_id === "media_player.spotify");

  // 3. Look for any media player entity with active media_title
  const titledEntity = entities?.find((e: any) => {
    if (!e.entity_id?.startsWith("media_player.")) return false;
    return Boolean(e.attributes?.media_title);
  });

  // Priority: Any currently playing player > Spotify entity (if registered) > Titled player
  const activeMediaEntity = playingEntity || (spotifyEntity?.state !== "unavailable" ? spotifyEntity : null) || titledEntity;
  const isSpotify = activeMediaEntity?.entity_id === "media_player.spotify";

  const entityAttrs = activeMediaEntity?.attributes || {};
  const isEntityPlaying = getMediaState(activeMediaEntity) === "playing";

  const [localPlaying, setLocalPlaying] = useState(true);
  const [optimisticPlaying, setOptimisticPlaying] = useState<boolean | null>(null);
  const [isFavorite, setIsFavorite] = useState(false);
  const [progressPct, setProgressPct] = useState(0);

  const prevEntityPlayingRef = useRef(isEntityPlaying);
  useEffect(() => {
    if (prevEntityPlayingRef.current !== isEntityPlaying) {
      prevEntityPlayingRef.current = isEntityPlaying;
      setOptimisticPlaying(null);
    }
  }, [isEntityPlaying]);

  const isLiveEntity = Boolean(activeMediaEntity);
  const isPlaying = optimisticPlaying !== null ? optimisticPlaying : (isLiveEntity ? isEntityPlaying : localPlaying);

  const hasTrack = Boolean(entityAttrs.media_title);

  const title = entityAttrs.media_title
    ? entityAttrs.media_title
    : isSpotify
    ? "Spotify"
    : "Media Player";

  const subtitle = entityAttrs.media_artist
    ? `${entityAttrs.media_artist}${entityAttrs.media_album_name ? ` · ${entityAttrs.media_album_name}` : ""}`
    : isSpotify
    ? entityAttrs.device_name
      ? `Connected · ${entityAttrs.device_name}`
      : "Ready to stream · Tap play"
    : "No media currently playing";

  const albumArt = entityAttrs.entity_picture;
  const durationSec = entityAttrs.media_duration;
  const positionSec = entityAttrs.media_position;
  const deviceName = entityAttrs.device_name;

  const [showDevicePicker, setShowDevicePicker] = useState(false);
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [switchingDeviceId, setSwitchingDeviceId] = useState<string | null>(null);
  const [optimisticDeviceName, setOptimisticDeviceName] = useState<string | null>(null);

  useEffect(() => {
    setOptimisticDeviceName(null);
  }, [entityAttrs.device_name]);

  const displayDeviceName = optimisticDeviceName || deviceName || (isSpotify ? "Connect" : "Device");

  const fetchDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const res = await getSpotifyDevices();
      setDevices(res.devices || []);
    } catch (err) {
      console.error("Failed to fetch Spotify devices:", err);
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  const handleOpenDevicePicker = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowDevicePicker((v) => {
      const next = !v;
      if (next) fetchDevices();
      return next;
    });
  };

  const handleRefreshDevices = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    fetchDevices();
  };

  const availableDevices: PlaybackDeviceItem[] = useMemo(() => {
    const list: PlaybackDeviceItem[] = [];

    // 1. Devices from Spotify Connect API
    for (const d of devices) {
      list.push({
        id: d.id,
        name: d.name,
        type: d.type,
        isActive: Boolean(d.is_active),
        isSpotify: true,
      });
    }

    // 2. Fallback if current deviceName isn't in the list
    if (deviceName && !list.some((d) => d.name.toLowerCase() === deviceName.toLowerCase())) {
      list.unshift({
        id: "current",
        name: deviceName,
        type: entityAttrs.device_type || "Speaker",
        isActive: true,
        isSpotify: isSpotify,
      });
    }

    // 3. Other media_player entities registered on StateBus (e.g. Echo Dots, WH-1000XM4)
    if (entities && entities.length > 0) {
      for (const e of entities) {
        if (!e.entity_id?.startsWith("media_player.") || e.entity_id === "media_player.spotify") continue;
        const fn = e.friendly_name || e.attributes?.friendly_name || e.entity_id.replace("media_player.", "");
        if (!list.some((item) => item.name.toLowerCase() === fn.toLowerCase())) {
          list.push({
            id: e.entity_id,
            name: fn,
            type: e.attributes?.device_family === "ECHO" ? "Speaker" : "Audio Player",
            isActive: e.entity_id === activeMediaEntity?.entity_id,
            isSpotify: false,
            entityId: e.entity_id,
          });
        }
      }
    }

    return list;
  }, [devices, deviceName, entityAttrs.device_type, isSpotify, entities, activeMediaEntity?.entity_id]);

  const handleTransferDevice = async (e: React.MouseEvent, item: PlaybackDeviceItem) => {
    e.preventDefault();
    e.stopPropagation();
    setSwitchingDeviceId(item.id);
    setOptimisticDeviceName(item.name);

    try {
      if (item.isSpotify) {
        await transferSpotifyPlayback(item.id, isPlaying, item.name);
      } else if (item.entityId) {
        await executeEntityAction(item.entityId, isPlaying ? "play" : "pause");
      }
      setTimeout(() => {
        setShowDevicePicker(false);
        setSwitchingDeviceId(null);
      }, 400);
    } catch (err) {
      console.error("Device transfer failed:", err);
      setSwitchingDeviceId(null);
    }
  };

  const [currentPosition, setCurrentPosition] = useState<number>(positionSec || 0);

  useEffect(() => {
    setCurrentPosition(positionSec || 0);
  }, [positionSec]);

  useEffect(() => {
    if (!isPlaying || !durationSec) return;
    const interval = setInterval(() => {
      setCurrentPosition((pos) => {
        if (pos >= durationSec) return pos;
        return pos + 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [isPlaying, durationSec]);

  const curPosFormatted = formatTime(currentPosition);
  const curDurFormatted = durationSec ? formatTime(durationSec) : "--:--";

  const computedPct =
    durationSec && currentPosition
      ? Math.min(100, Math.max(0, Math.round((currentPosition / durationSec) * 100)))
      : progressPct;

  const handlePlayPause = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (activeMediaEntity) {
      const willPlay = !isPlaying;
      setOptimisticPlaying(willPlay);
      const act = willPlay ? "play" : "pause";
      try {
        await executeEntityAction(activeMediaEntity.entity_id, act);
      } catch (err) {
        console.error("Media play/pause error:", err);
        setOptimisticPlaying(null);
      }
    } else {
      setLocalPlaying((v) => !v);
    }
  };

  const handleNext = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (activeMediaEntity) {
      try {
        await executeEntityAction(activeMediaEntity.entity_id, "next");
      } catch (err) {
        console.error("Media next error:", err);
      }
    }
  };

  const handlePrevious = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (activeMediaEntity) {
      try {
        await executeEntityAction(activeMediaEntity.entity_id, "previous");
      } catch (err) {
        console.error("Media prev error:", err);
      }
    }
  };

  const handleSeek = async (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!durationSec || !activeMediaEntity) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = Math.round(pct * durationSec);
    setProgressPct(Math.round(pct * 100));

    try {
      await executeEntityAction(activeMediaEntity.entity_id, "seek", { position: targetSec });
    } catch (err) {
      console.error("Media seek error:", err);
    }
  };

  const handleToggleFavorite = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsFavorite((v) => !v);
  };

  return (
    <Link
      href="/media"
      className="w-full h-[170px] rounded-[28px] bg-card border border-border p-3.5 flex items-center gap-4 shadow-lg group hover:border-[#1DB954]/40 transition-all relative overflow-hidden"
    >
      {/* Background Subtle Accent Glow */}
      {isSpotify && (
        <div className="absolute top-0 right-0 w-32 h-32 bg-[#1DB954]/5 rounded-full blur-2xl pointer-events-none" />
      )}

      {/* Left: Cover Art (136x136, rounded-[20px]) */}
      <div className="w-[136px] h-[136px] rounded-[20px] overflow-hidden shrink-0 relative bg-gradient-to-tr from-[#121212] via-[#181818] to-[#282828] shadow-inner flex items-center justify-center border border-white/5">
        {albumArt ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={albumArt}
            alt={title}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          /* Stylized Spotify Vinyl Illustration */
          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#121212] via-[#191414] to-[#0A0A0A]">
            {/* Vinyl Record Outer Rim */}
            <div className="w-26 h-26 rounded-full border border-white/10 flex items-center justify-center bg-[#111111] shadow-2xl relative">
              {/* Subtle Vinyl Grooves */}
              <div className="w-20 h-20 rounded-full border border-white/5 flex items-center justify-center">
                <div className="w-14 h-14 rounded-full border border-white/5 flex items-center justify-center bg-gradient-to-br from-[#1DB954]/30 to-[#191414]">
                  {/* Center Spotify Logo / Hub */}
                  <div className="w-7 h-7 rounded-full bg-[#1DB954] flex items-center justify-center shadow-md">
                    <svg viewBox="0 0 24 24" fill="black" className="w-4 h-4">
                      <path d="M12 2C6.477 2 2 6.477 2 12c0 5.524 4.477 10 10 10s10-4.476 10-10c0-5.523-4.477-10-10-10zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.434-5.308-1.758-8.793-.963-.335.077-.67-.133-.746-.469-.077-.334.132-.67.467-.747 3.808-.87 7.076-.506 9.722 1.116.294.18.386.564.207.856zm1.224-2.724c-.226.367-.706.482-1.072.257-2.69-1.653-6.79-2.133-9.97-1.168-.413.125-.85-.107-.975-.52-.125-.413.107-.85.52-.975 3.633-1.102 8.147-.568 11.24 1.334.366.226.481.706.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.128-1.168-.622-.15-.494.128-1.018.622-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.444-.838.59-1.281.327z" />
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Live Audio Waves Badge */}
        {isPlaying && (
          <div className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-md flex items-center gap-1 border border-[#1DB954]/40 shadow-sm">
            <span className="w-1 h-3 bg-[#1DB954] rounded-full animate-pulse" />
            <span className="w-1 h-2 bg-[#1ed760] rounded-full animate-pulse delay-75" />
            <span className="w-1 h-3.5 bg-[#1DB954] rounded-full animate-pulse delay-150" />
          </div>
        )}
      </div>

      {/* Right: Controls Column */}
      <div className="flex-1 flex flex-col justify-between h-full py-1 pr-1 overflow-hidden">
        {/* Top Row: Service Badge & Device Status */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              {isSpotify ? (
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#1DB954]/15 border border-[#1DB954]/30 text-[#1DB954] text-[10px] font-semibold tracking-wide">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-3 h-3">
                    <path d="M12 2C6.477 2 2 6.477 2 12c0 5.524 4.477 10 10 10s10-4.476 10-10c0-5.523-4.477-10-10-10zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.434-5.308-1.758-8.793-.963-.335.077-.67-.133-.746-.469-.077-.334.132-.67.467-.747 3.808-.87 7.076-.506 9.722 1.116.294.18.386.564.207.856zm1.224-2.724c-.226.367-.706.482-1.072.257-2.69-1.653-6.79-2.133-9.97-1.168-.413.125-.85-.107-.975-.52-.125-.413.107-.85.52-.975 3.633-1.102 8.147-.568 11.24 1.334.366.226.481.706.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.128-1.168-.622-.15-.494.128-1.018.622-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.444-.838.59-1.281.327z" />
                  </svg>
                  <span>Spotify</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-elevated border border-border text-muted-taupe text-[10px] font-semibold tracking-wide">
                  <span>Now Playing</span>
                </div>
              )}

              {/* Interactive Device Selector Pill */}
              <button
                type="button"
                onClick={handleOpenDevicePicker}
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono transition-all cursor-pointer border max-w-[140px]",
                  showDevicePicker
                    ? "bg-[#1DB954]/25 border-[#1DB954] text-[#1DB954] font-semibold"
                    : isSpotify
                    ? "bg-elevated hover:bg-[#1DB954]/15 border-border hover:border-[#1DB954]/40 text-muted-taupe hover:text-[#1DB954]"
                    : "bg-elevated hover:bg-hover border-border text-muted-taupe hover:text-foreground"
                )}
                title="Select playback device"
                aria-label="Select playback device"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-2.5 h-2.5 shrink-0">
                  <path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
                  <line x1="2" y1="20" x2="2.01" y2="20" strokeWidth={3} strokeLinecap="round" />
                </svg>
                <span className="truncate">{displayDeviceName}</span>
                <svg viewBox="0 0 20 20" fill="currentColor" className={cn("w-2.5 h-2.5 shrink-0 transition-transform", showDevicePicker && "rotate-180")}>
                  <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
                </svg>
              </button>
            </div>

            <h4 className="text-[14px] font-medium text-foreground truncate leading-tight group-hover:text-[#1DB954] transition-colors">
              {title}
            </h4>
            <p className="text-xs text-muted-taupe truncate mt-0.5 leading-tight">
              {subtitle}
            </p>
          </div>

          {/* Favorite Heart Button */}
          <button
            onClick={handleToggleFavorite}
            className={cn(
              "w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90",
              isFavorite
                ? "bg-[var(--status-heart-bg)] text-[#E04F5F]"
                : "bg-elevated text-muted-taupe hover:text-[#E04F5F]",
            )}
            title="Favorite"
            aria-label="Favorite"
          >
            <svg viewBox="0 0 24 24" fill={isFavorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z" />
            </svg>
          </button>
        </div>

        {/* Middle Scrubber Row */}
        <div className="flex items-center gap-2 my-auto">
          <span className="text-[10px] text-muted-taupe font-mono shrink-0">{curPosFormatted}</span>
          <div
            className="flex-1 h-1.5 bg-elevated rounded-full overflow-hidden relative cursor-pointer group/scrub"
            onClick={handleSeek}
            title={durationSec ? "Click to seek" : undefined}
          >
            <div
              className={cn(
                "h-full rounded-full transition-all",
                isSpotify ? "bg-[#1DB954] group-hover/scrub:bg-[#1ed760]" : "bg-foreground group-hover/scrub:bg-[#F27A24]"
              )}
              style={{ width: `${computedPct}%` }}
            />
          </div>
          <span className="text-[10px] text-muted-taupe font-mono shrink-0">{curDurFormatted}</span>
        </div>

        {/* Bottom Transport Row */}
        <div className="flex items-center justify-center gap-6">
          {/* Previous Track */}
          <button
            onClick={handlePrevious}
            className="text-subtle-taupe hover:text-foreground transition-colors active:scale-90"
            title="Previous track"
            aria-label="Previous track"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
              <path d="M9.53 11.47a.75.75 0 0 0 0 1.06l7.5 7.5a.75.75 0 0 0 1.22-.53V4.5a.75.75 0 0 0-1.22-.53l-7.5 7.5ZM5.25 4.5a.75.75 0 0 0-.75.75v13.5a.75.75 0 0 0 1.5 0V5.25a.75.75 0 0 0-.75-.75Z" />
            </svg>
          </button>

          {/* Play / Pause Button */}
          <button
            onClick={handlePlayPause}
            className={cn(
              "w-9 h-9 rounded-full flex items-center justify-center shadow-md hover:scale-105 active:scale-95 transition-all text-black",
              isSpotify ? "bg-[#1DB954] hover:bg-[#1ed760]" : "bg-foreground text-canvas"
            )}
            title={isPlaying ? "Pause" : "Play"}
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
                <path fillRule="evenodd" d="M6.75 5.25a.75.75 0 0 1 .75.75v12a.75.75 0 0 1-1.5 0V6a.75.75 0 0 1 .75-.75Zm10.5 0a.75.75 0 0 1 .75.75v12a.75.75 0 0 1-1.5 0V6a.75.75 0 0 1 .75-.75Z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4 ml-0.5">
                <path fillRule="evenodd" d="M4.5 5.653c0-1.427 1.529-2.33 2.779-1.643l11.54 6.347c1.295.712 1.295 2.573 0 3.286L7.28 19.99c-1.25.687-2.779-.217-2.779-1.643V5.653Z" clipRule="evenodd" />
              </svg>
            )}
          </button>

          {/* Next Track */}
          <button
            onClick={handleNext}
            className="text-subtle-taupe hover:text-foreground transition-colors active:scale-90"
            title="Next track"
            aria-label="Next track"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
              <path d="M14.47 11.47a.75.75 0 0 1 0 1.06l-7.5 7.5a.75.75 0 0 1-1.22-.53V4.5a.75.75 0 0 1 1.22-.53l7.5 7.5ZM18.75 4.5a.75.75 0 0 1 .75.75v13.5a.75.75 0 0 1-1.5 0V5.25a.75.75 0 0 1 .75-.75Z" />
            </svg>
          </button>
        </div>
      </div>

      {/* Device Picker Overlay */}
      {showDevicePicker && (
        <div
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="absolute inset-0 z-30 bg-[#0F0F0F]/95 backdrop-blur-md p-3.5 flex flex-col justify-between animate-in fade-in zoom-in-95 duration-150 rounded-[28px]"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between pb-2 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-full bg-[#1DB954]/20 flex items-center justify-center text-[#1DB954] shrink-0">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                  <path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
                </svg>
              </div>
              <div className="min-w-0">
                <h5 className="text-[12px] font-semibold text-foreground tracking-wide truncate leading-tight">
                  Connect to a Device
                </h5>
                <p className="text-[10px] text-muted-taupe truncate leading-tight">
                  Switch playback destination
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleRefreshDevices}
                disabled={loadingDevices}
                className="w-6 h-6 rounded-full flex items-center justify-center text-muted-taupe hover:text-foreground hover:bg-white/10 transition-colors cursor-pointer"
                title="Refresh devices"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={cn("w-3 h-3", loadingDevices && "animate-spin text-[#1DB954]")}>
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                  <path d="M16 21h5v-5" />
                </svg>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowDevicePicker(false);
                }}
                className="w-6 h-6 rounded-full flex items-center justify-center text-muted-taupe hover:text-foreground hover:bg-white/10 transition-colors cursor-pointer"
                title="Close"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Device List (scrollable) */}
          <div className="flex-1 overflow-y-auto my-1.5 space-y-1 pr-1 custom-scrollbar">
            {loadingDevices && devices.length === 0 ? (
              <div className="flex items-center justify-center h-full gap-2 text-xs text-muted-taupe">
                <div className="w-3.5 h-3.5 border-2 border-[#1DB954]/30 border-t-[#1DB954] rounded-full animate-spin" />
                <span>Scanning devices...</span>
              </div>
            ) : availableDevices.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center px-4">
                <p className="text-xs text-muted-taupe">No playback devices found.</p>
                <p className="text-[10px] text-subtle-taupe mt-0.5">Open Spotify on phone/PC or power on an Echo.</p>
              </div>
            ) : (
              availableDevices.map((dev) => {
                const isSelected = dev.isActive || dev.name.toLowerCase() === displayDeviceName.toLowerCase();
                const isSwitching = switchingDeviceId === dev.id;
                return (
                  <button
                    key={dev.id}
                    type="button"
                    disabled={isSwitching}
                    onClick={(e) => handleTransferDevice(e, dev)}
                    className={cn(
                      "w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-left text-xs transition-all cursor-pointer group/item",
                      isSelected
                        ? "bg-[#1DB954]/15 border border-[#1DB954]/40 text-[#1DB954] font-medium"
                        : "hover:bg-white/5 border border-transparent text-foreground"
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={cn(
                        "w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-colors",
                        isSelected ? "bg-[#1DB954]/20 text-[#1DB954]" : "bg-elevated text-muted-taupe group-hover/item:text-foreground"
                      )}>
                        {getDeviceIcon(dev.type)}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate font-medium leading-tight">{dev.name}</div>
                        <div className="text-[10px] text-muted-taupe capitalize leading-tight mt-0.5">
                          {dev.type}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 ml-2">
                      {isSwitching ? (
                        <div className="w-3.5 h-3.5 border-2 border-[#1DB954]/30 border-t-[#1DB954] rounded-full animate-spin" />
                      ) : isSelected ? (
                        <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#1DB954]/20 text-[10px] text-[#1DB954] font-semibold">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#1DB954] animate-pulse" />
                          <span>Active</span>
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer note */}
          <div className="flex items-center justify-between pt-1 border-t border-white/5 text-[10px] text-muted-taupe font-mono shrink-0">
            <span>Spotify Connect & Echo Speakers</span>
            <span className="text-[9px] opacity-60">Tap to transfer</span>
          </div>
        </div>
      )}
    </Link>
  );
}
