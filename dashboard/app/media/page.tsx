"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, Empty, Icon, PageHeader } from "@/components/ui";
import { addMediaDownload, getMediaDownloads, mediaDownloadAction } from "@/lib/api";
import { useUiConfig } from "@/lib/hooks/useUiConfig";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

const ORDER: Record<string, number> = { downloading: 0, queued_download: 1, seeding: 2, stopped: 3 };

const STATUS: Record<string, string> = { downloading: "Downloading", queued_download: "Waiting", seeding: "Sharing", stopped: "Paused" };

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function formatEta(eta: number): string {
  if (eta < 60) return `${eta}s`;
  if (eta < 3600) return `${Math.floor(eta / 60)}m`;
  return `${Math.floor(eta / 3600)}h${Math.floor((eta % 3600) / 60)}m`;
}

export default function DownloadsPage() {
  const { cinema_url } = useUiConfig();
  const [torrents, setTorrents] = useState<Torrent[]>([]);
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setTorrents((await getMediaDownloads()).torrents);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const run = async (work: Promise<unknown>) => {
    try {
      await work;
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const sorted = [...torrents].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Downloads"
        right={
          cinema_url && (
            <a href={cinema_url} target="_blank" rel="noreferrer" className="btn">
              <Icon name="film" size={18} />
              Open Cinema
            </a>
          )
        }
      />

      <form
        className="card flex gap-2 !p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) run(addMediaDownload(link.trim()).then(() => setLink("")));
        }}
      >
        <input
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder="Magnet or torrent link"
          aria-label="Magnet or torrent link"
          className="min-h-11 min-w-0 flex-1 rounded-full bg-track px-4 text-[15px] text-ink placeholder:text-ink-muted"
        />
        <button type="submit" className="btn-main">
          Add
        </button>
      </form>

      {error && (
        <p role="alert" className="card text-danger">
          {error}
        </p>
      )}
      {sorted.length === 0 && !error && <Empty message="Nothing is downloading" />}

      {sorted.length > 0 && (
        <Card className="!py-1">
          <ul className="divide-y divide-border">
            {sorted.map((t) => {
              const active = t.status === "downloading" || t.status === "seeding";
              const done = Math.min(t.progress, 100);
              return (
                <li key={t.id} className="py-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{t.name}</p>
                      <p className="text-[13px] tabular-nums text-ink-muted">
                        {STATUS[t.status] ?? t.status.replace(/_/g, " ")} · {Math.floor(done)}% · {formatBytes(t.size)}
                        {t.download_speed > 0 && ` · ${formatBytes(t.download_speed)}/s down`}
                        {t.upload_speed > 0 && ` · ${formatBytes(t.upload_speed)}/s up`}
                        {t.eta > 0 && ` · ${formatEta(t.eta)} left`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => run(mediaDownloadAction(t.id, active ? "pause" : "resume"))}
                      aria-label={`${active ? "Pause" : "Resume"} ${t.name}`}
                      className="btn shrink-0 !px-0 sm:!px-4"
                    >
                      <Icon name={active ? "pause" : "play"} size={16} />
                      <span className="hidden sm:inline">{active ? "Pause" : "Resume"}</span>
                    </button>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={t.name}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.floor(done)}
                    className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-track"
                  >
                    <div
                      className={cn("h-full rounded-full", done >= 100 ? "bg-grad-bars" : active ? "bg-tint" : "bg-[var(--hb-compare)]")}
                      style={{ width: `${done}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
