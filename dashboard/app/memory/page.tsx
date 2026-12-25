"use client";

import { useState, useEffect, useCallback } from "react";
import { getMemory, addMemory, deleteMemory } from "@/lib/api";
import type { MemoryFact } from "@/lib/types";
import { Card, Empty, Icon, PageHeader } from "@/components/ui";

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

  const field = "mt-1 min-h-11 w-full min-w-0 rounded-tile bg-track px-3.5 text-[15px] text-ink placeholder:text-ink-muted";

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Memory"
        sub={`${facts.length} thing${facts.length !== 1 ? "s" : ""} HomeBot remembers`}
        right={
          <>
            <button type="button" onClick={refresh} className="btn">
              <Icon name="refresh" size={18} />
              Refresh
            </button>
            {!showAdd && (
              <button type="button" onClick={() => setShowAdd(true)} className="btn-main">
                <Icon name="plus" size={16} />
                Add fact
              </button>
            )}
          </>
        }
      />

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-tile bg-danger/10 py-1 pl-4 pr-1 text-danger">
          <p className="min-w-0 text-[15px] [overflow-wrap:anywhere]">{error}</p>
          <button type="button" onClick={() => setError(null)} className="btn-quiet shrink-0 !text-danger">
            Dismiss
          </button>
        </div>
      )}

      {showAdd && (
        <Card className="space-y-3">
          <h2 className="card-title">Add a fact</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[13px] text-ink-muted">
              Name
              <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="preferred_night_temp" className={field} />
            </label>
            <label className="block text-[13px] text-ink-muted">
              What to remember
              <input value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder="22 degrees with the fan on low" className={field} />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAdd(false);
                setNewKey("");
                setNewValue("");
              }}
              className="btn-quiet"
            >
              Cancel
            </button>
            <button type="button" onClick={handleAdd} disabled={saving || !newKey.trim() || !newValue.trim()} className="btn-main">
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </Card>
      )}

      <Card>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search"
          aria-label="Search memory"
          className={`${field} !mt-0`}
        />

        {loading && <Empty message="Loading memory…" />}

        {!loading && filtered.length === 0 && (
          <Empty message={facts.length === 0 ? "Nothing remembered yet." : "Nothing matches your search."}>
            <p className="max-w-md text-[13px] text-ink-muted">HomeBot saves preferences from your conversations, and you can add facts here.</p>
          </Empty>
        )}

        {filtered.length > 0 && (
          <ul className="mt-1 divide-y divide-border">
            {filtered.map((fact) => (
              <li key={fact.key} className="group flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-[15px] [overflow-wrap:anywhere]">{fact.value}</p>
                  <p className="text-[13px] text-ink-muted [overflow-wrap:anywhere]">{fact.key}</p>
                </div>
                {confirmDelete === fact.key ? (
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <button type="button" onClick={() => handleDelete(fact.key)} className="btn !bg-danger/10 !text-danger">
                      Delete
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(null)} className="btn-quiet">
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(fact.key)}
                    className="btn-quiet ml-auto shrink-0 !p-0 lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100"
                    aria-label={`Delete ${fact.key}`}
                    title="Delete fact"
                  >
                    <Icon name="trash" size={18} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
