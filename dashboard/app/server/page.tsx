"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader, Segmented } from "@/components/ui";
import {
  getServerContainers,
  getServerTunnel,
  getServerBackups,
  addTunnelRoute,
  removeTunnelRoute,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { readableWhen } from "@/lib/display";
import type { ServerContainer, TunnelRoute, BackupStatus, BackupArchive } from "@/lib/types";

type TabId = "containers" | "tunnel" | "backups";

const TABS: { id: TabId; label: string }[] = [
  { id: "containers", label: "Containers" },
  { id: "tunnel", label: "Tunnel" },
  { id: "backups", label: "Backups" },
];

function StatusDot({ status, health }: { status: string; health: string | null }) {
  let color = "bg-ink-muted";
  let title = status;

  if (status === "running") {
    color = "bg-ok";
    title = "running";
    if (health === "healthy") title = "healthy";
    else if (health === "unhealthy") {
      color = "bg-danger";
      title = "unhealthy";
    } else if (health === "starting") {
      color = "bg-warn animate-pulse";
      title = "starting";
    }
  } else if (status === "exited" || status === "dead") {
    color = "bg-danger";
  } else if (status === "paused") {
    color = "bg-warn";
  }

  return <span role="img" aria-label={title} title={title} className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-full", color)} />;
}

const linkClass = "inline-flex min-h-11 items-center gap-1.5 text-tint hover:underline";

function ContainerRow({ container, publicUrl }: { container: ServerContainer; publicUrl: string | null }) {
  const hostPorts = Object.values(container.ports).filter(Boolean);
  const imageName = container.image.split("/").pop()?.split(":")[0] || container.image;

  return (
    <li className="py-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <StatusDot status={container.status} health={container.health} />
          <span className="truncate text-[15px] font-semibold">{container.name}</span>
        </div>
        <span className={cn("shrink-0 text-[13px]", container.status === "running" && container.health !== "unhealthy" ? "text-ink-muted" : "text-danger")}>
          {container.status !== "running"
            ? container.status
            : [(container.health === "unhealthy" || container.health === "starting") && container.health, container.uptime].filter(Boolean).join(", ") || container.status}
        </span>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-3 pl-5 text-[13px]">
        <span className="min-w-0 truncate font-mono text-ink-muted">{imageName}</span>
        {hostPorts.map((p) => (
          <a key={p} href={`http://localhost:${p}`} target="_blank" rel="noopener noreferrer" className={cn(linkClass, "min-w-11 font-mono")}>
            :{p}
          </a>
        ))}
        {publicUrl && (
          <a href={publicUrl} target="_blank" rel="noopener noreferrer" className={cn(linkClass, "min-w-0 break-all font-mono")}>
            {publicUrl.replace("https://", "")}
            <Icon name="external" size={14} />
          </a>
        )}
      </div>
    </li>
  );
}

function TunnelRouteRow({
  route,
  domain,
  onRemove,
  removing,
}: {
  route: TunnelRoute;
  domain: string;
  onRemove: (sub: string) => void;
  removing: string | null;
}) {
  const sub = route.hostname.replace(`.${domain}`, "");
  const isRemoving = removing === sub;
  const [confirming, setConfirming] = useState(false);

  return (
    <li className="flex flex-wrap items-center gap-x-3 py-2">
      <div className="min-w-0 flex-1 basis-48">
        <a href={`https://${route.hostname}`} target="_blank" rel="noopener noreferrer" className={cn(linkClass, "max-w-full break-all font-mono text-sm font-semibold")}>
          {route.hostname}
        </a>
        <p className="truncate font-mono text-[13px] text-ink-muted">{route.service}</p>
      </div>
      {confirming && !isRemoving ? (
        <div role="group" aria-label={`Remove ${route.hostname}?`} className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
          <span className="min-w-0 break-all text-[13px]">Remove {route.hostname}?</span>
          <button
            type="button"
            onClick={() => {
              setConfirming(false);
              onRemove(sub);
            }}
            className="btn shrink-0 !bg-danger/10 !text-danger"
          >
            Remove
          </button>
          <button type="button" autoFocus onClick={() => setConfirming(false)} className="btn-quiet shrink-0">
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} disabled={isRemoving} aria-label={`Remove ${route.hostname}`} className="btn-quiet ml-auto shrink-0 !text-danger">
          {isRemoving ? "..." : "Remove"}
        </button>
      )}
    </li>
  );
}

const fieldClass = "h-11 w-full min-w-0 rounded-tile border border-border bg-track px-3 font-mono text-sm text-ink placeholder:text-ink-muted";

function AddRouteForm({
  domain,
  onAdd,
}: {
  domain: string;
  onAdd: (sub: string, svc: string) => Promise<void>;
}) {
  const [sub, setSub] = useState("");
  const [svc, setSvc] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");

  const handleAdd = async () => {
    if (!sub.trim() || !svc.trim()) return;
    setAdding(true);
    setError("");
    try {
      await onAdd(sub.trim(), svc.trim());
      setSub("");
      setSvc("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add route");
    } finally {
      setAdding(false);
    }
  };

  return (
    <Card>
      <CardTitle>Add a route</CardTitle>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input aria-label="Subdomain" value={sub} onChange={(e) => setSub(e.target.value)} placeholder="subdomain" className={fieldClass} />
          <span className="shrink-0 font-mono text-[13px] text-ink-muted">.{domain}</span>
        </div>
        <input aria-label="Service address" value={svc} onChange={(e) => setSvc(e.target.value)} placeholder="http://container:port" className={cn(fieldClass, "lg:flex-1")} />
        <button type="button" onClick={handleAdd} disabled={adding || !sub.trim() || !svc.trim()} className="btn-main shrink-0">
          {adding ? "Adding..." : "Add"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </Card>
  );
}

function BackupCard({
  title,
  lastRun,
  size,
  archives,
}: {
  title: string;
  lastRun: string | null;
  size?: string | null;
  archives?: BackupArchive[];
}) {
  return (
    <Card>
      <CardTitle right={size}>{title}</CardTitle>
      <p className="flex items-center gap-2.5 text-[15px]">
        <span aria-hidden="true" className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-full", lastRun ? "bg-ok" : "bg-ink-muted")} />
        <span className="min-w-0 break-words">{lastRun ? readableWhen(lastRun) : "Never run"}</span>
      </p>
      {archives && archives.length > 0 && (
        <ul className="mt-3 divide-y divide-border">
          {archives.map((a) => (
            <li key={a.name} className="py-2">
              <p className="truncate font-mono text-[13px]">{a.name}</p>
              <p className="text-[13px] text-ink-muted">
                {readableWhen(a.date)}, {a.size}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function ServerPage() {
  const [containers, setContainers] = useState<ServerContainer[]>([]);
  const [routes, setRoutes] = useState<TunnelRoute[]>([]);
  const [domain, setDomain] = useState("");
  const [backups, setBackups] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("containers");

  const fetchData = useCallback(async () => {
    try {
      const [cRes, tRes, bRes] = await Promise.all([
        getServerContainers(),
        getServerTunnel(),
        getServerBackups(),
      ]);
      setContainers(cRes.containers);
      setRoutes(tRes.routes);
      setDomain(tRes.domain);
      if ("last_updated" in bRes) {
        setBackups(bRes as BackupStatus);
      }
    } catch {
      /* silently fail on refresh */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 15_000);
    return () => clearInterval(interval);
  }, [fetchData]);

  const containerPublicUrls = new Map<string, string>();
  for (const r of routes) {
    const svcMatch = r.service.match(/:\/\/([^:/]+)/);
    const portMatch = r.service.match(/:(\d+)\s*$/);
    if (!svcMatch) continue;
    const svcHost = svcMatch[1];
    const svcPort = portMatch ? parseInt(portMatch[1]) : null;

    if (svcHost !== "host.docker.internal") {
      containerPublicUrls.set(svcHost, `https://${r.hostname}`);
    } else if (svcPort) {
      for (const c of containers) {
        if (Object.values(c.ports).includes(svcPort)) {
          containerPublicUrls.set(c.name, `https://${r.hostname}`);
          break;
        }
      }
    }
  }

  const handleRemoveRoute = async (sub: string) => {
    setRemoving(sub);
    try {
      await removeTunnelRoute(sub);
      await fetchData();
    } catch {
      /* ignore */
    } finally {
      setRemoving(null);
    }
  };

  const handleAddRoute = async (sub: string, svc: string) => {
    await addTunnelRoute(sub, svc);
    await fetchData();
  };

  const runningCount = containers.filter((c) => c.status === "running").length;
  const healthyCount = containers.filter((c) => c.health === "healthy").length;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <PageHeader
        title="Server"
        right={
          <Segmented
            label="Section"
            options={TABS.map((t) => ({ value: t.id, label: t.label }))}
            value={activeTab}
            onChange={setActiveTab}
            className="w-full sm:w-80"
          />
        }
      />

      {loading ? (
        <Empty message="Loading server status..." />
      ) : (
        <>
          {activeTab === "containers" && (
            <Card>
              <CardTitle right={`${healthyCount} healthy, ${runningCount} running, ${containers.length} in all`}>Containers</CardTitle>
              <ul className="divide-y divide-border">
                {containers.map((c) => (
                  <ContainerRow key={c.name} container={c} publicUrl={containerPublicUrls.get(c.name) || null} />
                ))}
              </ul>
            </Card>
          )}

          {activeTab === "tunnel" && (
            <>
              <Card>
                <CardTitle right={`${routes.length} published`}>Tunnel routes</CardTitle>
                <ul className="divide-y divide-border">
                  {routes.map((r) => (
                    <TunnelRouteRow key={r.hostname} route={r} domain={domain} onRemove={handleRemoveRoute} removing={removing} />
                  ))}
                </ul>
              </Card>
              <AddRouteForm domain={domain} onAdd={handleAddRoute} />
            </>
          )}

          {activeTab === "backups" && (
            <>
              {!backups ? (
                <Card>
                  <Empty message={<>No backup data yet. Run <code className="font-mono text-ink">homeserver backup</code> to make it.</>} />
                </Card>
              ) : (
                <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
                  <BackupCard title="Local archives" lastRun={backups.local.last_run} archives={backups.local.archives} />
                  <BackupCard title="Google Drive mirror" lastRun={backups.gdrive_mirror.last_sync} size={backups.gdrive_mirror.size} />
                  <BackupCard
                    title="Google Drive snapshots"
                    lastRun={backups.gdrive_snapshots.snapshots.length > 0 ? backups.gdrive_snapshots.snapshots[0].date : null}
                    archives={backups.gdrive_snapshots.snapshots}
                  />
                </div>
              )}
              <p className="text-[13px] text-ink-muted">
                {backups && `Updated ${readableWhen(backups.last_updated)}. `}
                Daily copy at 3:00 AM, weekly snapshot on Sunday at 2:00 AM. To run one by hand:{" "}
                <code className="font-mono text-ink">homeserver backup</code>
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
