"use client";

import { useEffect, useState, useCallback } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import { AutoRoutines } from "@/components/AutoRoutines";
import MagicCard from "@/components/magicui/magic-card";
import {
  getSkills,
  createSkill,
  updateSkill,
  deleteSkill,
  toggleSkill,
  executeSkill,
  getScenes,
  createScene as apiCreateScene,
  activateScene,
  deleteScene as apiDeleteScene,
  getEntities,
  getModels,
} from "@/lib/api";
import type { SkillDetail, SkillCreate, SkillUpdate, Scene, EntitiesResponse, ModelInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

function TriggerBadge({ type }: { type: string }) {
  const colors: Record<string, string> = {
    manual: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
    schedule: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
    state_change: "bg-[#F27A24]/10 text-[#F27A24] border-[#F27A24]/20",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-mono border",
        colors[type] || "bg-elevated text-subtle-taupe border-border",
      )}
    >
      {type}
    </span>
  );
}

const EMPTY_FORM: SkillCreate = {
  id: "",
  name: "",
  description: "",
  trigger: { type: "manual" },
  mode: "static",
  ai_prompt: "",
  actions: [],
  notify: false,
  model: null,
};

function SkillForm({
  initial,
  onSave,
  onCancel,
  saving,
  availableModels,
}: {
  initial: SkillCreate;
  onSave: (data: SkillCreate) => void;
  onCancel: () => void;
  saving: boolean;
  availableModels: ModelInfo[];
}) {
  const [form, setForm] = useState<SkillCreate>(initial);
  const isNew = !initial.id;

  const set = (key: keyof SkillCreate, value: unknown) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-sm">
      <h3 className="text-base font-bold text-foreground font-sans tracking-tight">
        {isNew ? "Create Skill" : "Edit Skill"}
      </h3>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="text-xs font-medium text-subtle-taupe">ID (slug)</label>
          <input
            value={form.id}
            onChange={(e) => set("id", e.target.value.replace(/\s+/g, "_").toLowerCase())}
            disabled={!isNew}
            placeholder="my_skill"
            className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 disabled:opacity-50 transition-all"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-subtle-taupe">Name</label>
          <input
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="My Skill"
            className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all"
          />
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-subtle-taupe">Description</label>
        <textarea
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
          rows={2}
          placeholder="What does this skill do?"
          className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 resize-none transition-all"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="text-xs font-medium text-subtle-taupe">Trigger type</label>
          <select
            value={(form.trigger as Record<string, string>)?.type || "manual"}
            onChange={(e) => set("trigger", { type: e.target.value })}
            className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground outline-none focus:border-[#F27A24] transition-all"
          >
            <option value="manual">manual</option>
            <option value="schedule">schedule</option>
            <option value="state_change">state_change</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-subtle-taupe">Mode</label>
          <select
            value={form.mode}
            onChange={(e) => set("mode", e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground outline-none focus:border-[#F27A24] transition-all"
          >
            <option value="static">static</option>
            <option value="ai">ai</option>
          </select>
        </div>
        <div className="flex items-end">
          <label className="flex items-center gap-2 text-xs font-medium text-subtle-taupe cursor-pointer pb-2">
            <input
              type="checkbox"
              checked={form.notify}
              onChange={(e) => set("notify", e.target.checked)}
              className="accent-[#F27A24] cursor-pointer"
            />
            Notify on trigger
          </label>
        </div>
      </div>

      <div>
        <label className="text-xs font-medium text-subtle-taupe">AI Prompt (for AI mode)</label>
        <textarea
          value={form.ai_prompt}
          onChange={(e) => set("ai_prompt", e.target.value)}
          rows={3}
          placeholder="Instructions for the AI when this skill is triggered..."
          className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-xs text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 resize-none font-mono transition-all"
        />
      </div>

      {form.mode === "ai" && (
        <div>
          <label className="text-xs font-medium text-subtle-taupe">Model override (optional)</label>
          <select
            value={form.model || ""}
            onChange={(e) => set("model", e.target.value || null)}
            className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground outline-none focus:border-[#F27A24] transition-all"
          >
            <option value="">System default</option>
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.provider})
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-muted-taupe">
            Leave as default to use the system model, or pick a specific model for this skill.
          </p>
        </div>
      )}

      <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border/50">
        <button
          onClick={onCancel}
          className="rounded-full px-4 py-1.5 text-xs font-medium text-subtle-taupe hover:text-foreground hover:bg-hover border border-border transition-colors"
        >
          Cancel
        </button>
        <button
          onClick={() => onSave(form)}
          disabled={saving || !form.id || !form.name}
          className="rounded-full bg-[#F27A24] px-5 py-1.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm disabled:opacity-40 transition-colors"
        >
          {saving ? "Saving..." : isNew ? "Create" : "Update"}
        </button>
      </div>
    </div>
  );
}

function ScenesSection() {
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [sceneName, setSceneName] = useState("");
  const [selectedEntities, setSelectedEntities] = useState<string[]>([]);
  const [entitySearch, setEntitySearch] = useState("");
  const [allEntities, setAllEntities] = useState<EntitiesResponse | null>(null);
  const [saving, setSaving] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    getScenes()
      .then(setScenes)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const openCreate = async () => {
    setShowCreate(true);
    if (!allEntities) {
      try {
        const ents = await getEntities();
        setAllEntities(ents);
      } catch (err) {
        setError((err as Error).message);
      }
    }
  };

  const controllableDomains = ["light", "switch", "fan", "climate"];
  const flatEntities = allEntities
    ? Object.entries(allEntities.domains)
        .filter(([d]) => controllableDomains.includes(d))
        .flatMap(([, g]) => g.entities)
        .filter((e) =>
          !entitySearch ||
          e.friendly_name.toLowerCase().includes(entitySearch.toLowerCase()) ||
          e.entity_id.toLowerCase().includes(entitySearch.toLowerCase())
        )
    : [];

  const toggleEntitySelect = (eid: string) => {
    setSelectedEntities((prev) =>
      prev.includes(eid) ? prev.filter((e) => e !== eid) : [...prev, eid]
    );
  };

  const handleCreate = async () => {
    if (!sceneName || selectedEntities.length === 0) return;
    setSaving(true);
    try {
      await apiCreateScene({ name: sceneName, entity_ids: selectedEntities });
      setShowCreate(false);
      setSceneName("");
      setSelectedEntities([]);
      setEntitySearch("");
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (id: string) => {
    setActivatingId(id);
    try {
      await activateScene(id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActivatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiDeleteScene(id);
      setConfirmDelete(null);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-foreground font-sans tracking-tight">Scenes</h2>
          <p className="text-xs text-subtle-taupe mt-0.5">
            Snapshot and restore device states.
          </p>
        </div>
        {!showCreate && (
          <button
            onClick={openCreate}
            className="rounded-full bg-[#F27A24] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm transition-all"
          >
            + Create Scene
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-2.5">
          <p className="text-sm font-medium text-red-500">{error}</p>
          <button onClick={() => setError(null)} className="text-xs text-red-500/70 hover:text-red-500 font-medium">dismiss</button>
        </div>
      )}

      {showCreate && (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-sm">
          <h3 className="text-base font-bold text-foreground font-sans tracking-tight">Create Scene</h3>
          <div>
            <label className="text-xs font-medium text-subtle-taupe">Scene Name</label>
            <input
              value={sceneName}
              onChange={(e) => setSceneName(e.target.value)}
              placeholder="Movie Night"
              className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-subtle-taupe">
              Select entities to snapshot ({selectedEntities.length} selected)
            </label>
            <input
              value={entitySearch}
              onChange={(e) => setEntitySearch(e.target.value)}
              placeholder="Search entities..."
              className="mt-1.5 w-full rounded-xl border border-border bg-elevated px-3 py-2 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all"
            />
            <div className="mt-2.5 max-h-48 overflow-y-auto rounded-xl border border-border bg-elevated divide-y divide-border/50">
              {flatEntities.slice(0, 50).map((e) => (
                <button
                  key={e.entity_id}
                  onClick={() => toggleEntitySelect(e.entity_id)}
                  className={cn(
                    "flex w-full items-center justify-between px-3.5 py-2 text-left text-xs transition-colors hover:bg-hover",
                    selectedEntities.includes(e.entity_id) ? "text-[#F27A24] bg-[#F27A24]/10 font-medium" : "text-subtle-taupe"
                  )}
                >
                  <span className="truncate">{e.friendly_name}</span>
                  <span className="ml-2 shrink-0 font-mono text-[11px] text-muted-taupe">{e.state}</span>
                </button>
              ))}
              {flatEntities.length === 0 && (
                <p className="p-3 text-xs text-muted-taupe">Loading entities...</p>
              )}
            </div>
          </div>
          <p className="text-xs text-muted-taupe">
            The current state of selected entities will be saved. Activating the scene restores them.
          </p>
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border/50">
            <button
              onClick={() => { setShowCreate(false); setSelectedEntities([]); setEntitySearch(""); }}
              className="rounded-full px-4 py-1.5 text-xs font-medium text-subtle-taupe hover:text-foreground hover:bg-hover border border-border transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleCreate}
              disabled={saving || !sceneName || selectedEntities.length === 0}
              className="rounded-full bg-[#F27A24] px-5 py-1.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm disabled:opacity-40 transition-colors"
            >
              {saving ? "Saving..." : "Snapshot & Save"}
            </button>
          </div>
        </div>
      )}

      {loading && <p className="text-sm text-muted-taupe animate-pulse">Loading scenes...</p>}

      {!loading && scenes.length === 0 && !showCreate && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center bg-card/40">
          <p className="text-muted-taupe text-sm">No scenes saved yet.</p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {scenes.map((scene) => (
          <div key={scene.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm hover:border-border/80 transition-all flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{scene.name}</h3>
                  <p className="mt-1 text-xs text-subtle-taupe">{scene.entities.length} entities</p>
                </div>
                <button
                  onClick={() => handleActivate(scene.id)}
                  disabled={activatingId === scene.id}
                  className="rounded-full border border-[#F27A24]/30 bg-[#F27A24]/10 px-3.5 py-1 text-xs font-semibold text-[#F27A24] hover:bg-[#F27A24]/20 transition-colors disabled:opacity-50"
                >
                  {activatingId === scene.id ? "..." : "Activate"}
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {scene.entities.slice(0, 4).map((e) => (
                  <span key={e.entity_id} className="rounded-md bg-elevated border border-border/50 px-2 py-0.5 text-[10px] text-subtle-taupe font-mono">
                    {e.entity_id.split(".")[1]}
                  </span>
                ))}
                {scene.entities.length > 4 && (
                  <span className="rounded-md bg-elevated border border-border/50 px-2 py-0.5 text-[10px] text-muted-taupe">
                    +{scene.entities.length - 4}
                  </span>
                )}
              </div>
            </div>
            <div className="mt-4 border-t border-border/60 pt-2.5">
              {confirmDelete === scene.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-500 font-medium">Delete?</span>
                  <button onClick={() => handleDelete(scene.id)} className="text-xs text-red-500 hover:underline font-bold">Yes</button>
                  <button onClick={() => setConfirmDelete(null)} className="text-xs text-muted-taupe hover:text-foreground">No</button>
                </div>
              ) : (
                <button onClick={() => setConfirmDelete(scene.id)} className="text-xs text-muted-taupe hover:text-red-500 transition-colors">Delete</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SkillsPage() {
  const [skills, setSkills] = useState<SkillDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillDetail | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [runningSkill, setRunningSkill] = useState<string | null>(null);
  const [skillResult, setSkillResult] = useState<{ id: string; text: string; ms: number } | null>(null);
  const [availableModels, setAvailableModels] = useState<ModelInfo[]>([]);

  const refresh = useCallback(() => {
    setLoading(true);
    getSkills()
      .then(setSkills)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refresh();
    getModels()
      .then((data) => setAvailableModels(data.models))
      .catch(() => {});
  }, [refresh]);

  const handleCreate = async (data: SkillCreate) => {
    setSaving(true);
    try {
      await createSkill(data);
      setShowForm(false);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (data: SkillCreate) => {
    if (!editingSkill) return;
    setSaving(true);
    try {
      const updates: SkillUpdate = {};
      if (data.name !== editingSkill.name) updates.name = data.name;
      if (data.description !== editingSkill.description) updates.description = data.description;
      if (JSON.stringify(data.trigger) !== JSON.stringify(editingSkill.trigger))
        updates.trigger = data.trigger;
      if (data.mode !== editingSkill.mode) updates.mode = data.mode;
      if (data.ai_prompt !== editingSkill.ai_prompt) updates.ai_prompt = data.ai_prompt;
      if (data.notify !== editingSkill.notify) updates.notify = data.notify;
      if ((data.model || null) !== (editingSkill.model || null)) updates.model = data.model || null;

      if (Object.keys(updates).length > 0) {
        await updateSkill(editingSkill.id, updates);
      }
      setEditingSkill(null);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteSkill(id);
      setConfirmDelete(null);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleToggle = async (skill: SkillDetail) => {
    try {
      await toggleSkill(skill.id, !skill.active);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRun = async (skill: SkillDetail) => {
    setRunningSkill(skill.id);
    setSkillResult(null);
    try {
      const res = await executeSkill(skill.id);
      setSkillResult({ id: skill.id, text: res.result, ms: res.duration_ms });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunningSkill(null);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-5xl mx-auto pb-28">
      <BlurFade delay={0}>
        <div className="pb-3 border-b border-border">
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground font-sans tracking-tight">Routines &amp; Skills</h1>
          <p className="text-sm text-subtle-taupe mt-1">
            Automations, routines, and device-state snapshots.
          </p>
        </div>
      </BlurFade>

      <AutoRoutines />

      <BlurFade delay={0.05}>
        <ScenesSection />
      </BlurFade>

      <div className="border-t border-border pt-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold text-foreground font-sans tracking-tight">Skills <span className="block text-sm font-normal tracking-normal text-subtle-taupe">These run only when you start them, whatever their trigger says.</span></h2>
          {!showForm && !editingSkill && (
            <button
              onClick={() => setShowForm(true)}
              className="rounded-full bg-[#F27A24] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#e06816] shadow-sm transition-all"
            >
              + Create Skill
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-2.5">
          <p className="text-sm font-medium text-red-500">{error}</p>
          <button
            onClick={() => setError(null)}
            className="text-xs text-red-500/70 hover:text-red-500 font-medium"
          >
            dismiss
          </button>
        </div>
      )}

      {showForm && (
        <BlurFade delay={0.05}>
          <SkillForm
            initial={EMPTY_FORM}
            onSave={handleCreate}
            onCancel={() => setShowForm(false)}
            saving={saving}
            availableModels={availableModels}
          />
        </BlurFade>
      )}

      {editingSkill && (
        <BlurFade delay={0.05}>
          <SkillForm
            initial={{
              id: editingSkill.id,
              name: editingSkill.name,
              description: editingSkill.description,
              trigger: editingSkill.trigger,
              mode: editingSkill.mode,
              ai_prompt: editingSkill.ai_prompt,
              actions: editingSkill.actions,
              notify: editingSkill.notify,
              model: editingSkill.model,
            }}
            onSave={handleUpdate}
            onCancel={() => setEditingSkill(null)}
            saving={saving}
            availableModels={availableModels}
          />
        </BlurFade>
      )}

      {loading && (
        <p className="text-sm text-muted-taupe animate-pulse">
          Loading skills...
        </p>
      )}

      {!loading && skills.length === 0 && !showForm && (
        <BlurFade delay={0.1}>
          <div className="rounded-2xl border border-dashed border-border p-8 text-center bg-card/40">
            <p className="text-foreground font-medium">No skills learned yet.</p>
            <p className="mt-1.5 text-xs text-subtle-taupe">
              Create one above, or teach HomeBotAI a routine via the Chat page.
            </p>
          </div>
        </BlurFade>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {skills.map((skill, i) => (
          <BlurFade key={skill.id} delay={0.1 + i * 0.05}>
            <div className="rounded-2xl border border-border bg-card p-5 shadow-sm hover:border-border/80 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between">
                  <h3 className="text-base font-semibold text-foreground">
                    {skill.name}
                  </h3>
                  <button
                    onClick={() => handleToggle(skill)}
                    className={cn(
                      "relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer",
                      skill.active ? "bg-green-500" : "bg-neutral-300 dark:bg-neutral-700",
                    )}
                    aria-label={skill.active ? "Disable" : "Enable"}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-xs transition-all",
                        skill.active
                          ? "left-[18px]"
                          : "left-0.5",
                      )}
                    />
                  </button>
                </div>
                <p className="mt-2 text-sm text-subtle-taupe">
                  {skill.description}
                </p>
                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  <TriggerBadge type={(skill.trigger?.type as string) || "manual"} />
                  <span className="text-xs text-muted-taupe font-mono px-2 py-0.5 rounded-full bg-elevated border border-border/50">
                    {skill.mode}
                  </span>
                  {skill.model && (
                    <span className="inline-flex items-center rounded-full bg-cyan-500/10 border border-cyan-500/20 px-2.5 py-0.5 text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                      {skill.model}
                    </span>
                  )}
                </div>
                {skill.ai_prompt && (
                  <p className="mt-2.5 text-xs text-muted-taupe font-mono truncate bg-elevated px-2.5 py-1.5 rounded-lg border border-border/40">
                    {skill.ai_prompt}
                  </p>
                )}
                {skillResult?.id === skill.id && (
                  <div className="mt-3 rounded-xl border border-border bg-elevated p-3.5 shadow-xs">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-mono text-subtle-taupe font-medium">
                        Result ({(skillResult.ms / 1000).toFixed(1)}s)
                      </span>
                      <button
                        onClick={() => setSkillResult(null)}
                        className="text-xs text-muted-taupe hover:text-foreground font-medium"
                      >
                        dismiss
                      </button>
                    </div>
                    <p className="text-xs text-foreground whitespace-pre-wrap max-h-48 overflow-y-auto font-mono">
                      {skillResult.text}
                    </p>
                  </div>
                )}
              </div>
              <div className="mt-4 flex items-center gap-3 border-t border-border/60 pt-3">
                <button
                  onClick={() => handleRun(skill)}
                  disabled={runningSkill === skill.id || !skill.active}
                  className="text-xs font-semibold text-[#F27A24] hover:underline disabled:opacity-40 transition-colors"
                >
                  {runningSkill === skill.id ? "Running..." : "Run"}
                </button>
                <span className="text-border">|</span>
                <button
                  onClick={() => {
                    setShowForm(false);
                    setEditingSkill(skill);
                  }}
                  className="text-xs font-medium text-subtle-taupe hover:text-foreground transition-colors"
                >
                  Edit
                </button>
                <span className="text-border">|</span>
                {confirmDelete === skill.id ? (
                  <>
                    <span className="text-xs text-red-500 font-medium">Delete?</span>
                    <button
                      onClick={() => handleDelete(skill.id)}
                      className="text-xs text-red-500 hover:underline font-bold transition-colors"
                    >
                      Yes
                    </button>
                    <button
                      onClick={() => setConfirmDelete(null)}
                      className="text-xs text-muted-taupe hover:text-foreground transition-colors"
                    >
                      No
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setConfirmDelete(skill.id)}
                    className="text-xs font-medium text-muted-taupe hover:text-red-500 transition-colors"
                  >
                    Delete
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
