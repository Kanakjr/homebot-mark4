"use client";

import { useState } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import EntityCard from "@/components/EntityCard";
import { useEntities } from "@/lib/hooks/useEntities";
import { cn } from "@/lib/utils";

const PRIORITY_DOMAINS = [
  "light",
  "switch",
  "fan",
  "climate",
  "media_player",
  "sensor",
  "binary_sensor",
  "camera",
  "automation",
  "person",
  "weather",
];

export default function DevicesPage() {
  const { data, error, loading, refresh } = useEntities();
  const [search, setSearch] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string | null>(null);

  const domains = data?.domains
    ? Object.entries(data.domains).sort(([a], [b]) => {
        const ai = PRIORITY_DOMAINS.indexOf(a);
        const bi = PRIORITY_DOMAINS.indexOf(b);
        const aRank = ai === -1 ? 999 : ai;
        const bRank = bi === -1 ? 999 : bi;
        return aRank - bRank;
      })
    : [];

  const filteredDomains = domains
    .filter(([d]) => !selectedDomain || d === selectedDomain)
    .map(([domain, group]) => ({
      domain,
      entities: (group?.entities ?? []).filter(
        (e) =>
          !search ||
          e.friendly_name.toLowerCase().includes(search.toLowerCase()) ||
          e.entity_id.toLowerCase().includes(search.toLowerCase())
      ),
    }))
    .filter((d) => d.entities.length > 0);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto pb-28">
      <BlurFade delay={0}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-border">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight">
              Devices
            </h1>
            <p className="text-sm text-subtle-taupe mt-1">
              {data?.domains
                ? `${data.total} entities across ${Object.keys(data.domains).length} domains`
                : "Loading..."}
            </p>
          </div>
          <button
            onClick={refresh}
            className="self-start sm:self-auto rounded-full border border-border bg-card px-4 py-1.5 text-xs text-subtle-taupe hover:text-foreground font-medium shadow-xs transition-colors"
          >
            Refresh
          </button>
        </div>
      </BlurFade>

      <BlurFade delay={0.05}>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search entities by name or entity_id..."
          className="w-full max-w-md rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 shadow-xs transition-all"
        />
      </BlurFade>

      <BlurFade delay={0.1}>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setSelectedDomain(null)}
            className={cn(
              "rounded-full px-3.5 py-1 text-xs font-medium transition-all shadow-xs",
              !selectedDomain
                ? "bg-[#F27A24] text-white font-semibold"
                : "bg-card border border-border text-subtle-taupe hover:text-foreground hover:bg-hover"
            )}
          >
            All
          </button>
          {domains.map(([domain, group]) => (
            <button
              key={domain}
              onClick={() =>
                setSelectedDomain(selectedDomain === domain ? null : domain)
              }
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium transition-all shadow-xs",
                selectedDomain === domain
                  ? "bg-[#F27A24] text-white font-semibold"
                  : "bg-card border border-border text-subtle-taupe hover:text-foreground hover:bg-hover"
              )}
            >
              {domain} <span className="opacity-70 font-mono text-[11px]">({group.count})</span>
            </button>
          ))}
        </div>
      </BlurFade>

      {loading && (
        <div className="flex items-center justify-center py-20 text-muted-taupe text-sm animate-pulse">
          Loading entities...
        </div>
      )}
      {error && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-500 text-sm font-medium">
          Error: {error}
        </div>
      )}

      {filteredDomains.map(({ domain, entities }, i) => (
        <BlurFade key={domain} delay={0.15 + i * 0.03}>
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground tracking-tight flex items-center gap-2">
              <span className="capitalize">{domain}</span>
              <span className="text-muted-taupe font-mono text-xs font-normal">({entities.length})</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {entities.map((entity) => (
                <EntityCard
                  key={entity.entity_id}
                  entity={entity}
                  domain={domain}
                  onToggled={refresh}
                />
              ))}
            </div>
          </div>
        </BlurFade>
      ))}
    </div>
  );
}
