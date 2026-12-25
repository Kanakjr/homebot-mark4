"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import {
  getNotificationRules,
  updateNotificationRule,
  createNotificationRule,
  deleteNotificationRule,
  getDeviceAliases,
  setDeviceAlias,
  deleteDeviceAlias,
  getNetwork,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import type {
  NotificationRule,
  DeviceAlias,
  NetworkClient,
} from "@/lib/types";

/* ---------- Toggle Switch ---------- */

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer focus:outline-none",
        checked ? "bg-[#F27A24]" : "bg-neutral-300 dark:bg-neutral-700",
      )}
    >
      <div
        className={cn(
          "absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-xs transition-transform",
          checked ? "translate-x-[22px]" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/* ---------- Starter Rule Presets ---------- */

const STARTER_RULES = [
  {
    name: "Notify when 3D Print finishes",
    rule_type: "printer_progress",
    icon: "🖨️",
    desc: "Alerts via Telegram when the printer finishes printing and plate is ready.",
    config: { target_state: "FINISH", notify_telegram: true },
    cooldown_seconds: 60,
  },
  {
    name: "Alert if Server / Docker container stops",
    rule_type: "container_status",
    icon: "🖥️",
    desc: "Triggers instant warning if homebot-db or primary service stops unexpectedly.",
    config: { critical_only: true, notify_telegram: true },
    cooldown_seconds: 300,
  },
  {
    name: "Alert if Room Door opens while Owner is Away",
    rule_type: "presence_door_security",
    icon: "🚪",
    desc: "Security alert if door sensor detects opening while no presence device is home.",
    config: { presence_state: "away", notify_telegram: true },
    cooldown_seconds: 30,
  },
];

/* ---------- Notification Rule Card ---------- */

function RuleCard({
  rule,
  onToggle,
  onDelete,
}: {
  rule: NotificationRule;
  onToggle: (id: string, enabled: boolean) => void;
  onDelete: (id: string) => void;
}) {
  const getRuleIcon = (type: string) => {
    if (type.includes("print")) return "🖨️";
    if (type.includes("container") || type.includes("server")) return "🖥️";
    if (type.includes("door") || type.includes("presence")) return "🚪";
    if (type.includes("energy")) return "⚡";
    return "🔔";
  };

  return (
    <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all gap-3">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        <span className="text-xl mt-0.5 shrink-0">{getRuleIcon(rule.rule_type)}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground truncate">{rule.name}</p>
          <div className="flex items-center gap-2 mt-1 text-[11px] text-muted-taupe font-mono flex-wrap">
            <span className="px-2 py-0.5 rounded-full bg-elevated border border-border">
              {rule.rule_type}
            </span>
            <span>cooldown: {rule.cooldown_seconds}s</span>
            {rule.config && Object.keys(rule.config).length > 0 && (
              <span className="truncate max-w-[200px] text-subtle-taupe">
                {Object.entries(rule.config)
                  .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
                  .join(", ")}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <Toggle checked={rule.enabled} onChange={(v) => onToggle(rule.id, v)} />
        <button
          onClick={() => onDelete(rule.id)}
          className="text-muted-taupe hover:text-red-500 p-1 rounded-lg transition-colors"
          title="Delete Rule"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/* ---------- Device Alias Row ---------- */

function AliasRow({
  alias,
  client,
  onDelete,
  onTogglePresence,
}: {
  alias: DeviceAlias;
  client?: NetworkClient;
  onDelete: (mac: string) => void;
  onTogglePresence: (mac: string, val: boolean) => void;
}) {
  const getDeviceIcon = (name: string, type: string) => {
    const s = `${name} ${type}`.toLowerCase();
    if (s.includes("mac") || s.includes("pc") || s.includes("server")) return "🖥️";
    if (s.includes("pixel") || s.includes("iphone") || s.includes("ultra") || s.includes("phone")) return "📱";
    if (s.includes("light") || s.includes("bulb") || s.includes("lamp") || s.includes("wiz")) return "💡";
    if (s.includes("camera") || s.includes("c220")) return "📹";
    if (s.includes("print") || s.includes("bambu")) return "🖨️";
    if (s.includes("purifier") || s.includes("air")) return "🌀";
    if (s.includes("plug") || s.includes("tapo")) return "🔌";
    return "🌐";
  };

  const isOnline = client?.state === "home";

  return (
    <div className="flex items-center justify-between rounded-xl border border-border bg-card p-3.5 gap-3 shadow-xs hover:border-border/80 transition-all">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className="text-xl shrink-0">
          {alias.icon || getDeviceIcon(alias.alias, alias.device_type)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold text-foreground truncate">{alias.alias}</p>
            <span
              className={cn(
                "w-2 h-2 rounded-full shrink-0",
                isOnline ? "bg-emerald-500 shadow-xs" : "bg-neutral-400 dark:bg-neutral-600",
              )}
              title={isOnline ? "Client online" : "Client offline"}
            />
          </div>
          <p className="text-[11px] text-muted-taupe font-mono mt-0.5 truncate">
            {alias.mac}
            {client?.ip && <> • {client.ip}</>}
            {alias.device_type && <> • {alias.device_type}</>}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={() => onTogglePresence(alias.mac, !alias.is_presence)}
          className={cn(
            "rounded-full px-3 py-1 text-xs font-mono transition-all border font-medium flex items-center gap-1.5",
            alias.is_presence
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shadow-xs"
              : "border-border bg-elevated text-subtle-taupe hover:text-foreground",
          )}
          title={alias.is_presence ? "Click to disable presence tracking" : "Click to enable presence tracking"}
        >
          <span
            className={cn(
              "w-1.5 h-1.5 rounded-full",
              alias.is_presence ? "bg-emerald-500 animate-pulse" : "bg-neutral-400",
            )}
          />
          {alias.is_presence ? "Presence" : "No Presence"}
        </button>
        <button
          onClick={() => onDelete(alias.mac)}
          className="rounded-full p-1.5 text-muted-taupe hover:text-red-500 hover:bg-red-500/10 transition-colors"
          title="Remove Alias"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/* ---------- Client Dropdown ---------- */

function ClientDropdown({
  clients,
  aliasedMacs,
  onSelect,
}: {
  clients: NetworkClient[];
  aliasedMacs: Set<string>;
  onSelect: (client: NetworkClient) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const filtered = clients.filter((c) => {
    const q = search.toLowerCase();
    return (
      c.friendly_name.toLowerCase().includes(q) ||
      c.mac.toLowerCase().includes(q) ||
      c.ip.toLowerCase().includes(q)
    );
  });

  return (
    <div ref={ref} className="relative flex-1">
      <input
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Select or search client from Deco Mesh..."
        className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 shadow-xs transition-all font-mono"
      />
      {open && (
        <div className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-border bg-card shadow-2xl divide-y divide-border/40">
          {filtered.length === 0 ? (
            <p className="px-3.5 py-2.5 text-xs text-muted-taupe">No clients found</p>
          ) : (
            filtered.map((c) => {
              const isAliased = aliasedMacs.has(c.mac.toUpperCase());
              return (
                <button
                  key={c.mac}
                  onClick={() => {
                    onSelect(c);
                    setSearch("");
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-hover transition-colors",
                    isAliased ? "opacity-60 bg-elevated/40" : "",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-foreground font-medium truncate">{c.friendly_name}</p>
                    <p className="text-[10px] text-muted-taupe font-mono mt-0.5">
                      {c.mac} • {c.ip} • {c.connection_type}
                    </p>
                  </div>
                  {isAliased && (
                    <span className="ml-2 shrink-0 text-[10px] text-muted-taupe font-mono">
                      (aliased)
                    </span>
                  )}
                  <span
                    className={cn(
                      "ml-2.5 h-2 w-2 shrink-0 rounded-full",
                      c.state === "home" ? "bg-emerald-500 shadow-xs" : "bg-neutral-500",
                    )}
                  />
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Presence Summary Card ---------- */

function PresenceSummary({ aliases, clients }: { aliases: DeviceAlias[]; clients: NetworkClient[] }) {
  const tracked = aliases.filter((a) => a.is_presence);

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              Presence Tracking Automations
            </h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/30">
              {tracked.length} tracked
            </span>
          </div>
          <p className="mt-1 text-xs text-subtle-taupe leading-relaxed">
            Devices marked as &quot;presence&quot; trigger welcome routines and away automations when they connect or disconnect from Deco mesh.
          </p>
        </div>
      </div>

      {tracked.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-2.5">
          {tracked.map((a) => {
            const client = clients.find((c) => c.mac.toUpperCase() === a.mac.toUpperCase());
            const isOnline = client?.state === "home";
            return (
              <span
                key={a.mac}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-mono font-medium shadow-xs transition-all",
                  isOnline
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-border bg-elevated text-subtle-taupe",
                )}
              >
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    isOnline ? "bg-emerald-500 animate-pulse" : "bg-neutral-400",
                  )}
                />
                <span>{a.alias}</span>
                <span className="text-[10px] opacity-75">
                  ({isOnline ? "Home" : "Away"})
                </span>
              </span>
            );
          })}
        </div>
      ) : (
        <div className="mt-3.5 p-3 rounded-xl bg-elevated border border-border text-xs text-muted-taupe">
          No presence devices configured. Click &quot;Presence&quot; on any aliased device above to designate it as an owner tracking beacon.
        </div>
      )}
    </div>
  );
}

/* ---------- Main Settings Page Component ---------- */

export default function SettingsPage() {
  const [rules, setRules] = useState<NotificationRule[]>([]);
  const [aliases, setAliases] = useState<DeviceAlias[]>([]);
  const [clients, setClients] = useState<NetworkClient[]>([]);
  const [loading, setLoading] = useState(true);

  // New Alias Form state
  const [selectedClient, setSelectedClient] = useState<NetworkClient | null>(null);
  const [newAlias, setNewAlias] = useState("");
  const [newType, setNewType] = useState("");
  const [newPresence, setNewPresence] = useState(false);

  // New Rule Form state
  const [showNewRuleModal, setShowNewRuleModal] = useState(false);
  const [newRuleName, setNewRuleName] = useState("");
  const [newRuleType, setNewRuleType] = useState("printer_progress");
  const [newRuleCooldown, setNewRuleCooldown] = useState(60);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, aliasesRes, networkRes] = await Promise.all([
        getNotificationRules(),
        getDeviceAliases(),
        getNetwork(1),
      ]);
      setRules(rulesRes.rules || []);
      setAliases(aliasesRes.aliases || []);
      setClients(networkRes.clients || []);
    } catch (err) {
      console.error("Error fetching settings data:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleToggleRule = async (id: string, enabled: boolean) => {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled } : r)));
    await updateNotificationRule(id, { enabled });
  };

  const handleDeleteRule = async (id: string) => {
    setRules((prev) => prev.filter((r) => r.id !== id));
    await deleteNotificationRule(id);
  };

  const handleCreateRule = async (preset?: typeof STARTER_RULES[0]) => {
    const name = preset ? preset.name : newRuleName.trim();
    const rule_type = preset ? preset.rule_type : newRuleType;
    const cooldown_seconds = preset ? preset.cooldown_seconds : newRuleCooldown;
    const config = preset ? preset.config : { notify_telegram: true };

    if (!name) return;

    try {
      const created = await createNotificationRule({
        name,
        rule_type,
        enabled: true,
        cooldown_seconds,
        config,
      });
      setRules((prev) => [...prev, created]);
      setShowNewRuleModal(false);
      setNewRuleName("");
    } catch (err) {
      console.error("Failed to create rule:", err);
    }
  };

  const handleSelectClient = (client: NetworkClient) => {
    setSelectedClient(client);
    setNewAlias(client.friendly_name);
    setNewType(client.connection_type === "wireless" ? "wireless" : "wired");
  };

  const handleAddAlias = async () => {
    if (!selectedClient || !newAlias.trim()) return;
    await setDeviceAlias(
      selectedClient.mac,
      newAlias.trim(),
      newType.trim(),
      "",
      newPresence,
    );
    setSelectedClient(null);
    setNewAlias("");
    setNewType("");
    setNewPresence(false);
    fetchData();
  };

  const handleDeleteAlias = async (mac: string) => {
    setAliases((prev) => prev.filter((a) => a.mac !== mac));
    await deleteDeviceAlias(mac);
  };

  const handleTogglePresence = async (mac: string, val: boolean) => {
    setAliases((prev) =>
      prev.map((a) => (a.mac === mac ? { ...a, is_presence: val } : a)),
    );
    const existing = aliases.find((a) => a.mac === mac);
    if (existing) {
      await setDeviceAlias(
        mac,
        existing.alias,
        existing.device_type,
        existing.icon,
        val,
      );
    }
  };

  const aliasedMacs = new Set(aliases.map((a) => a.mac.toUpperCase()));

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl mx-auto pb-28">
      {/* Page Header */}
      <BlurFade delay={0}>
        <div className="pb-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight">
              Settings & Automations
            </h1>
            <p className="text-xs sm:text-sm text-subtle-taupe mt-1">
              Configure friendly device names, owner presence tracking, and system notification rules.
            </p>
          </div>
          <button
            onClick={() => fetchData()}
            className="self-start sm:self-auto px-3.5 py-1.5 rounded-full border border-border bg-card text-xs font-medium text-subtle-taupe hover:text-foreground hover:bg-elevated transition-colors flex items-center gap-2"
          >
            <span>🔄 Refresh</span>
          </button>
        </div>
      </BlurFade>

      {loading && !rules.length && !aliases.length ? (
        <div className="flex items-center justify-center py-24 text-muted-taupe text-sm animate-pulse">
          Loading configuration...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* ======================================================== */}
          {/* LEFT COLUMN: Device Aliases & Presence Tracking          */}
          {/* ======================================================== */}
          <div className="space-y-6">
            <BlurFade delay={0.05}>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-foreground tracking-tight">
                      Device Aliases
                    </h2>
                    <p className="text-xs text-subtle-taupe mt-0.5">
                      Assign friendly names and presence flags to Wi-Fi clients.
                    </p>
                  </div>
                  <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-elevated border border-border text-subtle-taupe">
                    {aliases.length} Configured
                  </span>
                </div>

                {/* Aliases List */}
                <div className="space-y-2">
                  {aliases.map((alias) => {
                    const client = clients.find(
                      (c) => c.mac.toUpperCase() === alias.mac.toUpperCase(),
                    );
                    return (
                      <AliasRow
                        key={alias.mac}
                        alias={alias}
                        client={client}
                        onDelete={handleDeleteAlias}
                        onTogglePresence={handleTogglePresence}
                      />
                    );
                  })}
                  {aliases.length === 0 && (
                    <div className="p-4 rounded-2xl border border-border bg-card text-center text-xs text-muted-taupe">
                      No device aliases configured. Select a client below to add one.
                    </div>
                  )}
                </div>

                {/* Add New Alias Card */}
                <div className="rounded-2xl border border-border bg-card p-4 shadow-sm space-y-3">
                  <p className="text-xs font-semibold text-foreground tracking-tight">
                    Add Device Alias
                  </p>
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <ClientDropdown
                      clients={clients}
                      aliasedMacs={aliasedMacs}
                      onSelect={handleSelectClient}
                    />
                    {selectedClient && (
                      <span className="self-center text-xs text-muted-taupe font-mono px-3 py-2 rounded-xl bg-elevated border border-border shrink-0">
                        {selectedClient.mac}
                      </span>
                    )}
                  </div>

                  {selectedClient && (
                    <div className="space-y-3 pt-1 border-t border-border/60">
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          value={newAlias}
                          onChange={(e) => setNewAlias(e.target.value)}
                          placeholder="Friendly name (e.g. My iPhone)"
                          className="flex-1 rounded-xl border border-border bg-elevated px-3.5 py-2 text-xs text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all"
                        />
                        <input
                          value={newType}
                          onChange={(e) => setNewType(e.target.value)}
                          placeholder="Type (phone, server, light)"
                          className="sm:w-36 rounded-xl border border-border bg-elevated px-3.5 py-2 text-xs text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all"
                        />
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <label className="flex items-center gap-2 cursor-pointer text-xs text-subtle-taupe">
                          <input
                            type="checkbox"
                            checked={newPresence}
                            onChange={(e) => setNewPresence(e.target.checked)}
                            className="rounded border-border text-[#F27A24] focus:ring-[#F27A24]"
                          />
                          <span>Track for Owner Presence</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={handleAddAlias}
                            className="rounded-full bg-[#F27A24] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm transition-all"
                          >
                            Save Alias
                          </button>
                          <button
                            onClick={() => {
                              setSelectedClient(null);
                              setNewAlias("");
                              setNewType("");
                              setNewPresence(false);
                            }}
                            className="rounded-full border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-subtle-taupe hover:text-foreground transition-colors"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </BlurFade>

            {/* Presence Summary Section */}
            <BlurFade delay={0.1}>
              <PresenceSummary aliases={aliases} clients={clients} />
            </BlurFade>
          </div>

          {/* ======================================================== */}
          {/* RIGHT COLUMN: Notification Rules & Automations           */}
          {/* ======================================================== */}
          <div className="space-y-6">
            <BlurFade delay={0.15}>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-foreground tracking-tight">
                      Notification Rules
                    </h2>
                    <p className="text-xs text-subtle-taupe mt-0.5">
                      Proactive background monitoring alerts delivered to Telegram.
                    </p>
                  </div>
                  <button
                    onClick={() => setShowNewRuleModal(true)}
                    className="px-3.5 py-1.5 rounded-full bg-[#F27A24] text-white text-xs font-semibold hover:bg-[#e06816] shadow-sm transition-all flex items-center gap-1.5"
                  >
                    <span>+ New Rule</span>
                  </button>
                </div>

                {/* Rules List */}
                <div className="space-y-2.5">
                  {rules.map((rule) => (
                    <RuleCard
                      key={rule.id}
                      rule={rule}
                      onToggle={handleToggleRule}
                      onDelete={handleDeleteRule}
                    />
                  ))}
                  {rules.length === 0 && (
                    <div className="p-5 rounded-2xl border border-dashed border-border bg-card text-center space-y-3">
                      <p className="text-xs text-muted-taupe">
                        No notification rules configured yet. Choose a starter template below:
                      </p>
                      <div className="grid grid-cols-1 gap-2 pt-2">
                        {STARTER_RULES.map((preset) => (
                          <button
                            key={preset.rule_type}
                            onClick={() => handleCreateRule(preset)}
                            className="flex items-start gap-3 p-3 rounded-xl border border-border bg-elevated hover:border-[#F27A24]/40 hover:bg-hover transition-all text-left"
                          >
                            <span className="text-xl shrink-0">{preset.icon}</span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-foreground">{preset.name}</p>
                              <p className="text-[11px] text-muted-taupe mt-0.5">{preset.desc}</p>
                            </div>
                            <span className="text-xs font-medium text-[#F27A24] self-center shrink-0">
                              + Add
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Starter Templates Picker when rules already exist */}
                {rules.length > 0 && (
                  <div className="rounded-2xl border border-border bg-card p-4 shadow-sm space-y-2.5">
                    <p className="text-xs font-semibold text-foreground tracking-tight">
                      Quick Starter Presets
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {STARTER_RULES.map((preset) => {
                        const alreadyExists = rules.some((r) => r.rule_type === preset.rule_type);
                        return (
                          <div
                            key={preset.rule_type}
                            className="flex items-center justify-between p-2.5 rounded-xl border border-border/70 bg-elevated/60 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 pr-2">
                              <span>{preset.icon}</span>
                              <span className="text-foreground font-medium truncate">{preset.name}</span>
                            </div>
                            <button
                              disabled={alreadyExists}
                              onClick={() => handleCreateRule(preset)}
                              className={cn(
                                "shrink-0 px-2.5 py-1 rounded-full text-[11px] font-medium transition-all",
                                alreadyExists
                                  ? "text-muted-taupe bg-transparent opacity-60 cursor-not-allowed"
                                  : "text-[#F27A24] hover:bg-[#F27A24]/10 border border-[#F27A24]/30",
                              )}
                            >
                              {alreadyExists ? "Added" : "+ Add"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </BlurFade>
          </div>
        </div>
      )}

      {/* New Rule Modal */}
      {showNewRuleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h3 className="text-sm font-semibold text-foreground">Create Notification Rule</h3>
              <button
                onClick={() => setShowNewRuleModal(false)}
                className="text-muted-taupe hover:text-foreground text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-subtle-taupe font-medium mb-1">Rule Name</label>
                <input
                  value={newRuleName}
                  onChange={(e) => setNewRuleName(e.target.value)}
                  placeholder="e.g. Notify when the door opens"
                  className="w-full rounded-xl border border-border bg-elevated px-3 py-2 text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20"
                />
              </div>

              <div>
                <label className="block text-subtle-taupe font-medium mb-1">Rule Trigger Type</label>
                <select
                  value={newRuleType}
                  onChange={(e) => setNewRuleType(e.target.value)}
                  className="w-full rounded-xl border border-border bg-elevated px-3 py-2 text-foreground outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20"
                >
                  <option value="printer_progress">3D Printer Progress / Finish</option>
                  <option value="container_status">Server / Docker Container Offline</option>
                  <option value="presence_door_security">Room Door / Security Sensor</option>
                  <option value="energy_threshold">High Energy Consumption Spike</option>
                  <option value="climate_aqi_alert">Air Quality / PM2.5 Spike</option>
                </select>
              </div>

              <div>
                <label className="block text-subtle-taupe font-medium mb-1">Cooldown (seconds)</label>
                <input
                  type="number"
                  value={newRuleCooldown}
                  onChange={(e) => setNewRuleCooldown(Number(e.target.value))}
                  min={10}
                  className="w-full rounded-xl border border-border bg-elevated px-3 py-2 text-foreground outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <button
                onClick={() => setShowNewRuleModal(false)}
                className="px-4 py-2 rounded-full border border-border text-xs text-subtle-taupe hover:text-foreground hover:bg-elevated transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => handleCreateRule()}
                disabled={!newRuleName.trim()}
                className="px-5 py-2 rounded-full bg-[#F27A24] text-white text-xs font-semibold hover:bg-[#e06816] transition-all disabled:opacity-50"
              >
                Create Rule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
