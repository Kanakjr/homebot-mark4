"use client";

import { useState } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader } from "@/components/ui";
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

const GROUP_NAMES: Record<string, string> = {
  light: "Lights",
  switch: "Switches",
  fan: "Fans",
  climate: "Climate",
  media_player: "Media players",
  sensor: "Sensors",
  binary_sensor: "On or off sensors",
  camera: "Cameras",
  automation: "Automations",
  person: "People",
  weather: "Weather",
};

function groupName(domain: string): string {
  const plain = domain.replace(/_/g, " ");
  return GROUP_NAMES[domain] ?? plain.charAt(0).toUpperCase() + plain.slice(1);
}

const FILTER = "chip !min-h-11 !px-4";
const PICKED = "bg-grad-selection !text-white";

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
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Devices"
        sub={data?.domains ? `${data.total} in ${Object.keys(data.domains).length} groups` : loading ? "Loading…" : undefined}
        right={
          <button type="button" onClick={refresh} className="btn">
            <Icon name="refresh" size={18} />
            Refresh
          </button>
        }
      />

      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by name or id"
        aria-label="Search devices"
        className="card block min-h-11 w-full max-w-md !rounded-full !px-4 !py-2 text-[15px] placeholder:text-ink-muted"
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Show group">
        <button type="button" onClick={() => setSelectedDomain(null)} aria-pressed={!selectedDomain} className={cn(FILTER, !selectedDomain && PICKED)}>
          All
        </button>
        {domains.map(([domain, group]) => (
          <button
            key={domain}
            type="button"
            onClick={() => setSelectedDomain(selectedDomain === domain ? null : domain)}
            aria-pressed={selectedDomain === domain}
            className={cn(FILTER, selectedDomain === domain && PICKED)}
          >
            {groupName(domain)}
            <span className="tabular-nums opacity-80">{group.count}</span>
          </button>
        ))}
      </div>

      {loading && <Empty message="Loading devices…" />}
      {error && (
        <p role="alert" className="card text-danger">
          Error: {error}
        </p>
      )}
      {!loading && !error && data && filteredDomains.length === 0 && <Empty message="Nothing matches" />}

      {filteredDomains.map(({ domain, entities }) => (
        <Card key={domain}>
          <CardTitle right={<span className="tabular-nums">{entities.length}</span>}>{groupName(domain)}</CardTitle>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
            {entities.map((entity) => (
              <EntityCard key={entity.entity_id} entity={entity} domain={domain} onToggled={refresh} />
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}
