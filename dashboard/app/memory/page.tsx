"use client";

import { useState, useEffect, useCallback } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import { getMemory, addMemory, deleteMemory } from "@/lib/api";
import type { MemoryFact } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function MemoryPage() {
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const refresh = useCallback(() => {
    setLoading(true);
    getMemory()
      .then((data) => {
        setFacts(data.facts);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleAdd = async () => {
    if (!newKey.trim() || !newValue.trim()) return;
    setSaving(true);
    try {
      await addMemory(newKey.trim(), newValue.trim());
      setNewKey("");
      setNewValue("");
      setShowAdd(false);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (key: string) => {
    try {
      await deleteMemory(key);
      setConfirmDelete(null);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const filtered = facts.filter((f) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return f.key.toLowerCase().includes(q) || f.value.toLowerCase().includes(q);
  });

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-5xl mx-auto pb-28">
      <BlurFade delay={0.05}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-border">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">AI Long-Term Memory</h1>
            <p className="text-sm text-subtle-taupe mt-1">
              {facts.length} stored preference{facts.length !== 1 ? "s" : ""}, habit rules, and household facts
            </p>
          </div>
          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            <button
              onClick={refresh}
              className="text-xs font-medium text-subtle-taupe hover:text-foreground px-3 py-1.5 rounded-xl bg-card border border-border hover:bg-hover transition-colors"
            >
              Refresh
            </button>
            {!showAdd && (
              <button
                onClick={() => setShowAdd(true)}
                className="rounded-xl bg-[#F27A24] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#F27A24]/90 transition shadow-xs"
              >
                + Add Fact
              </button>
            )}
          </div>
        </div>
      </BlurFade>

      {error && (
        <div className="flex items-center justify-between rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3">
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          <button
            onClick={() => setError(null)}
            className="text-xs font-semibold text-red-600 dark:text-red-400/80 hover:text-red-500 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {showAdd && (
        <BlurFade delay={0.05}>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-semibold text-foreground">
              Add New Knowledge Fact
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-subtle-taupe block mb-1">Key / Identifier</label>
                <input
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="e.g. preferred_night_temp"
                  className="w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:ring-2 focus:ring-[#F27A24]/40 font-mono transition"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-subtle-taupe block mb-1">Value / Fact Content</label>
                <input
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  placeholder="e.g. 22 degrees Celsius with fan on low"
                  className="w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:ring-2 focus:ring-[#F27A24]/40 transition"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
              <button
                onClick={() => {
                  setShowAdd(false);
                  setNewKey("");
                  setNewValue("");
                }}
                className="rounded-xl px-3.5 py-1.5 text-xs font-medium text-subtle-taupe hover:text-foreground hover:bg-hover transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleAdd}
                disabled={saving || !newKey.trim() || !newValue.trim()}
                className="rounded-xl bg-[#F27A24] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#F27A24]/90 disabled:opacity-40 transition shadow-xs"
              >
                {saving ? "Saving..." : "Save Fact"}
              </button>
            </div>
          </div>
        </BlurFade>
      )}

      <BlurFade delay={0.1}>
        <div className="relative max-w-md">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter facts and preferences..."
            className="w-full rounded-2xl border border-border bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:ring-2 focus:ring-[#F27A24]/40 shadow-xs transition"
          />
        </div>
      </BlurFade>

      {loading && (
        <div className="flex items-center gap-2 py-8 justify-center text-subtle-taupe text-sm">
          <div className="w-5 h-5 border-2 border-[#F27A24] border-t-transparent rounded-full animate-spin" />
          <span>Loading memory knowledge base...</span>
        </div>
      )}

      {!loading && filtered.length === 0 && (
        <BlurFade delay={0.15}>
          <div className="rounded-2xl border border-dashed border-border bg-card/50 p-12 text-center">
            <p className="text-foreground font-medium">
              {facts.length === 0
                ? "No memory facts stored yet."
                : "No facts match your search filter."}
            </p>
            <p className="mt-1.5 text-xs text-subtle-taupe max-w-md mx-auto">
              HomeBot automatically learns and updates user preferences from voice/chat conversations, or you can register explicit facts manually.
            </p>
          </div>
        </BlurFade>
      )}

      <div className="space-y-3">
        {filtered.map((fact, i) => (
          <BlurFade key={fact.key} delay={0.12 + Math.min(i * 0.02, 0.4)}>
            <div className="group flex items-start justify-between gap-4 rounded-2xl border border-border bg-card p-4.5 shadow-xs transition-all hover:border-[#F27A24]/30">
              <div className="flex-1 min-w-0">
                <span className="text-xs font-mono font-bold text-[#F27A24] bg-[#F27A24]/10 border border-[#F27A24]/20 px-2.5 py-0.5 rounded-lg inline-block">
                  {fact.key}
                </span>
                <p className="mt-2 text-sm text-foreground font-medium break-words leading-relaxed">
                  {fact.value}
                </p>
              </div>
              <div className="shrink-0 pt-0.5">
                {confirmDelete === fact.key ? (
                  <div className="flex items-center gap-2 bg-elevated border border-border rounded-xl p-1.5">
                    <button
                      onClick={() => handleDelete(fact.key)}
                      className="text-xs font-semibold text-white bg-red-600 hover:bg-red-700 px-2.5 py-1 rounded-lg transition"
                    >
                      Delete
                    </button>
                    <button
                      onClick={() => setConfirmDelete(null)}
                      className="text-xs font-medium text-subtle-taupe hover:text-foreground px-2 py-1 transition"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmDelete(fact.key)}
                    className="rounded-xl p-2 text-subtle-taupe opacity-0 group-hover:opacity-100 hover:text-red-500 hover:bg-red-500/10 transition-all"
                    title="Delete fact"
                  >
                    <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
                      <path
                        fillRule="evenodd"
                        d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 1 0 .23 1.482l.149-.022.841 10.518A2.75 2.75 0 0 0 7.596 19h4.807a2.75 2.75 0 0 0 2.742-2.53l.841-10.519.149.023a.75.75 0 0 0 .23-1.482A41.03 41.03 0 0 0 14 4.193V3.75A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4ZM8.58 7.72a.75.75 0 0 0-1.5.06l.3 7.5a.75.75 0 1 0 1.5-.06l-.3-7.5Zm4.34.06a.75.75 0 1 0-1.5-.06l-.3 7.5a.75.75 0 1 0 1.5.06l.3-7.5Z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </BlurFade>
        ))}
      </div>
    </div>
  );
}
