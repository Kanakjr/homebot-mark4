"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { executeEntityAction, getSpotifyDevices, transferSpotifyPlayback } from "@/lib/api";
import type { SpotifyDevice } from "@/lib/types";
import { Card, Icon, type IconName } from "@/components/ui";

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

function getDeviceIcon(type?: string): IconName {
  const t = (type || "").toLowerCase();
  if (t.includes("phone")) return "phone";
  if (t.includes("computer") || t.includes("laptop") || t.includes("desktop")) return "devices";
  return "speaker";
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
    : "Music";

  const subtitle = entityAttrs.media_artist
    ? `${entityAttrs.media_artist}${entityAttrs.media_album_name ? ` · ${entityAttrs.media_album_name}` : ""}`
    : isSpotify
    ? entityAttrs.device_name
      ? `Connected · ${entityAttrs.device_name}`
      : "Ready to play"
    : "Nothing playing";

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

  const round = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full";

  return (
    <Card className="relative flex w-full flex-1 flex-col justify-center gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Link href="/media" aria-label="Open music" className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-tile bg-track text-ink-muted">
          {albumArt ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={albumArt} alt="" className="h-full w-full object-cover" />
          ) : (
            <Icon name="music" size={28} />
          )}
        </Link>

        <div className="min-w-0 flex-1">
          <h2 className="card-title truncate">
            <Link href="/media">{title}</Link>
          </h2>
          <p className="truncate text-[13px] text-ink-muted">{subtitle}</p>
          {isSpotify && (
            <p className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-muted">
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 text-[#1DB954]" aria-hidden="true">
                <path d="M12 2C6.477 2 2 6.477 2 12c0 5.524 4.477 10 10 10s10-4.476 10-10c0-5.523-4.477-10-10-10zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.434-5.308-1.758-8.793-.963-.335.077-.67-.133-.746-.469-.077-.334.132-.67.467-.747 3.808-.87 7.076-.506 9.722 1.116.294.18.386.564.207.856zm1.224-2.724c-.226.367-.706.482-1.072.257-2.69-1.653-6.79-2.133-9.97-1.168-.413.125-.85-.107-.975-.52-.125-.413.107-.85.52-.975 3.633-1.102 8.147-.568 11.24 1.334.366.226.481.706.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.018-.128-1.168-.622-.15-.494.128-1.018.622-1.168 3.532-1.073 9.404-.866 13.115 1.337.445.264.59.838.327 1.282-.264.444-.838.59-1.281.327z" />
              </svg>
              Spotify
            </p>
          )}
        </div>
      </div>

      {Boolean(durationSec) && (
        <div className="flex items-center gap-2 text-[13px] tabular-nums text-ink-muted">
          <span>{curPosFormatted}</span>
          <div className="group flex h-6 flex-1 cursor-pointer items-center" onClick={handleSeek} title="Click to seek">
            <div className="h-2 w-full overflow-hidden rounded-full bg-track">
              <div className="h-full rounded-full bg-grad-selection" style={{ width: `${computedPct}%` }} />
            </div>
          </div>
          <span>{curDurFormatted}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleOpenDevicePicker}
          aria-label={`Playback device: ${displayDeviceName}`}
          aria-expanded={showDevicePicker}
          title="Select playback device"
          className="btn min-w-0 max-w-[10rem] !px-3 !text-[13px]"
        >
          <Icon name="speaker" size={16} />
          <span className="truncate">{displayDeviceName}</span>
        </button>

        <div className="ml-auto flex items-center gap-1">
          <button type="button" onClick={handlePrevious} aria-label="Previous track" title="Previous track" className={round}>
            <Icon name="previous" />
          </button>
          <button
            type="button"
            onClick={handlePlayPause}
            aria-label={isPlaying ? "Pause" : "Play"}
            title={isPlaying ? "Pause" : "Play"}
            className={cn(round, "!h-12 !w-12 bg-grad-selection text-white shadow-soft")}
          >
            <Icon name={isPlaying ? "pause" : "play"} />
          </button>
          <button type="button" onClick={handleNext} aria-label="Next track" title="Next track" className={round}>
            <Icon name="next" />
          </button>
        </div>
      </div>

      {showDevicePicker && (
        <div className="absolute inset-x-0 top-0 z-30 flex h-[320px] flex-col rounded-card border border-border bg-card p-3 shadow-pop">
          <div className="flex shrink-0 items-center gap-1">
            <p className="card-title min-w-0 flex-1 truncate pl-1">Play on</p>
            <button type="button" onClick={handleRefreshDevices} disabled={loadingDevices} aria-label="Refresh devices" title="Refresh devices" className={cn(round, "text-ink-muted disabled:opacity-45")}>
              <Icon name="refresh" className={loadingDevices ? "animate-spin" : undefined} />
            </button>
            <button type="button" onClick={() => setShowDevicePicker(false)} aria-label="Close" title="Close" className={cn(round, "text-ink-muted")}>
              <Icon name="close" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {loadingDevices && devices.length === 0 ? (
              <p className="py-8 text-center text-[15px] text-ink-muted" role="status">Looking for devices…</p>
            ) : availableDevices.length === 0 ? (
              <p className="px-4 py-8 text-center text-[15px] text-ink-muted">
                No playback devices found. Open Spotify on a phone or computer, or switch on a speaker.
              </p>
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
                    aria-pressed={isSelected}
                    className={cn("flex min-h-12 w-full items-center gap-3 rounded-tile px-3 py-1.5 text-left", isSelected ? "bg-track" : "hover:bg-track")}
                  >
                    <Icon name={getDeviceIcon(dev.type)} className="text-ink-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{dev.name}</span>
                      <span className="block truncate text-[13px] capitalize text-ink-muted">{dev.type}</span>
                    </span>
                    {isSwitching ? (
                      <Icon name="refresh" size={18} className="animate-spin text-tint" />
                    ) : isSelected ? (
                      <Icon name="check" size={18} className="text-tint" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
