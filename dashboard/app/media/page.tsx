"use client";

import { useCallback, useEffect, useState } from "react";
import { addMediaDownload, getMediaDownloads, mediaDownloadAction } from "@/lib/api";
import { useUiConfig } from "@/lib/hooks/useUiConfig";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

const ORDER: Record<string, number> = { downloading: 0, queued_download: 1, seeding: 2, stopped: 3 };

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
    <div className="p-4 sm:p-6 lg:p-8 space-y-4 max-w-4xl mx-auto pb-28">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-border">
        <h1 className="text-xl sm:text-2xl font-bold text-foreground">Downloads</h1>
        {cinema_url && (
          <a href={cinema_url} target="_blank" rel="noreferrer" className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-foreground hover:bg-elevated">
            Open Cinema
          </a>
        )}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) run(addMediaDownload(link.trim()).then(() => setLink("")));
        }}
      >
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Magnet or torrent link" className="flex-1 min-w-0 rounded-full border border-border bg-card px-4 py-2 text-sm text-foreground" />
        <button type="submit" className="rounded-full border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-elevated">Add</button>
      </form>

      {error && <p className="text-sm text-red-500">{error}</p>}
      {sorted.length === 0 && !error && <p className="py-10 text-center text-sm text-muted-taupe">No active torrents.</p>}

      {sorted.map((t) => {
        const active = t.status === "downloading" || t.status === "seeding";
        return (
          <div key={t.id} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{t.name}</p>
                <p className="mt-1 text-[11px] font-mono text-muted-taupe">
                  {t.status} · {formatBytes(t.size)}
                  {t.download_speed > 0 && ` · ${formatBytes(t.download_speed)}/s down`}
                  {t.upload_speed > 0 && ` · ${formatBytes(t.upload_speed)}/s up`}
                  {t.eta > 0 && ` · ETA ${formatEta(t.eta)}`}
                </p>
              </div>
              <button onClick={() => run(mediaDownloadAction(t.id, active ? "pause" : "resume"))} className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-semibold text-foreground hover:bg-elevated">
                {active ? "Pause" : "Resume"}
              </button>
            </div>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-elevated">
              <div className={cn("h-full rounded-full", t.progress >= 100 ? "bg-green-500" : "bg-[#F27A24]")} style={{ width: `${Math.min(t.progress, 100)}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
