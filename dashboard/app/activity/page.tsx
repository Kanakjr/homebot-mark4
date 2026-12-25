"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader, Segmented } from "@/components/ui";
import { getEvents } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { EventLogEntry } from "@/lib/types";

const EVENT_DOT: Record<string, string> = {
  state_change: "bg-tint",
  skill_trigger: "bg-grad-selection",
  automation: "bg-warn",
  error: "bg-danger",
};

const EVENT_NAMES: Record<string, string> = {
  state_change: "Changed",
  skill_trigger: "Skill",
  automation: "Automation",
  error: "Error",
};

const FILTER = "chip !min-h-11 !px-4";
const PICKED = "bg-grad-selection !text-white";

const plain = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).replace(/_/g, " ");

function formatTs(ts: string): string {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatDate(ts: string): string {
  const d = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function groupByDate(events: EventLogEntry[]): Map<string, EventLogEntry[]> {
  const groups = new Map<string, EventLogEntry[]>();
  for (const ev of events) {
    const key = formatDate(ev.ts);
    const arr = groups.get(key) || [];
    arr.push(ev);
    groups.set(key, arr);
  }
  return groups;
}

function domainOf(entityId: string): string {
  return entityId.split(".")[0];
}

const HOUR_OPTIONS = [6, 12, 24, 48, 72];
const ALL_DOMAINS = [
  "light", "switch", "fan", "climate", "sensor", "binary_sensor",
  "media_player", "camera", "automation", "person",
];

export default function ActivityPage() {
  const [events, setEvents] = useState<EventLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hours, setHours] = useState(24);
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getEvents(hours, 500);
      setEvents(data.events);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [hours]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const filtered = events.filter((ev) => {
    if (domainFilter && domainOf(ev.entity_id) !== domainFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        ev.entity_id.toLowerCase().includes(q) ||
        ev.event_type.toLowerCase().includes(q) ||
        ev.details?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeDomains = [...new Set(events.map((e) => domainOf(e.entity_id)))].sort();
  const dateGroups = groupByDate(filtered);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Activity"
        sub={`${filtered.length} events in the last ${hours} hours`}
        right={
          <button type="button" onClick={refresh} className="btn">
            <Icon name="refresh" size={18} />
            Refresh
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="How far back"
          options={HOUR_OPTIONS.map((h) => ({ value: String(h), label: `${h} h` }))}
          value={String(hours)}
          onChange={(h) => setHours(Number(h))}
          className="w-full sm:w-auto sm:min-w-80"
        />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search events"
          aria-label="Search events"
          className="card block min-h-11 w-full !rounded-full !px-4 !py-2 text-[15px] placeholder:text-ink-muted sm:w-64"
        />
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Show group">
        <button type="button" onClick={() => setDomainFilter(null)} aria-pressed={!domainFilter} className={cn(FILTER, !domainFilter && PICKED)}>
          All
        </button>
        {activeDomains.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDomainFilter(domainFilter === d ? null : d)}
            aria-pressed={domainFilter === d}
            className={cn(FILTER, domainFilter === d && PICKED)}
          >
            {plain(d)}
          </button>
        ))}
      </div>

      {loading && <Empty message="Loading events…" />}
      {error && (
        <p role="alert" className="card text-danger">
          Error: {error}
        </p>
      )}

      {!loading && filtered.length === 0 && <Empty message="No events found. They show up as devices change." />}

      {[...dateGroups.entries()].map(([date, evts]) => (
        <Card key={date} className="!pb-1">
          <CardTitle className="!mb-0">{date}</CardTitle>
          <ul className="divide-y divide-border">
            {evts.map((ev, i) => (
              <li key={`${ev.ts}-${ev.entity_id}-${i}`} className="flex gap-3 py-2.5">
                <span aria-hidden="true" className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", EVENT_DOT[ev.event_type] ?? "bg-[var(--hb-compare)]")} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{ev.entity_id}</p>
                  <p className="break-words text-sm">
                    <span className="text-ink-muted">{ev.old_state}</span>
                    <span aria-label="to" role="img" className="mx-1.5 text-ink-muted">→</span>
                    <span className="font-semibold">{ev.new_state}</span>
                  </p>
                  {ev.details && <p className="truncate text-[13px] text-ink-muted">{ev.details}</p>}
                </div>
                <div className="shrink-0 text-right text-[13px] text-ink-muted">
                  <p className="tabular-nums">{formatTs(ev.ts)}</p>
                  <p>{EVENT_NAMES[ev.event_type] ?? plain(ev.event_type)}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
