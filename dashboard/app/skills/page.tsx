"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, CardTitle, Empty, Icon, PageHeader, Switch } from "@/components/ui";
import { AutoRoutines } from "@/components/AutoRoutines";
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

const TRIGGERS: Record<string, string> = { manual: "Manual", schedule: "Schedule", state_change: "State change" };

const FIELD =
  "mt-1.5 block w-full min-h-11 rounded-tile border border-transparent bg-track px-3 py-2 text-[15px] text-ink placeholder:text-ink-muted focus:border-tint disabled:opacity-50";
const LABEL = "block text-[13px] text-ink-muted";

function Problem({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div role="alert" className="card flex items-center justify-between gap-3 !py-2">
      <p className="min-w-0 text-danger">{message}</p>
      <button type="button" onClick={onDismiss} className="btn-quiet">
        Dismiss
      </button>
    </div>
  );
}

/** "Delete", then "Delete? Yes / No" in the same place. */
function DeleteButton({ asking, onAsk, onYes, onNo }: { asking: boolean; onAsk: () => void; onYes: () => void; onNo: () => void }) {
  if (!asking)
    return (
      <button type="button" onClick={onAsk} className="btn-quiet !px-3">
        <Icon name="trash" size={16} />
        Delete
      </button>
    );
  return (
    <span className="flex items-center gap-1">
      <span className="text-sm font-semibold text-danger">Delete?</span>
      <button type="button" onClick={onYes} className="btn-quiet !px-3 !text-danger">
        Yes
      </button>
      <button type="button" onClick={onNo} className="btn-quiet !px-3">
        No
      </button>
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
    <Card className="space-y-4">
      <h3 className="card-title">{isNew ? "Create skill" : "Edit skill"}</h3>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className={LABEL}>
          ID (short name, no spaces)
          <input
            value={form.id}
            onChange={(e) => set("id", e.target.value.replace(/\s+/g, "_").toLowerCase())}
            disabled={!isNew}
            placeholder="my_skill"
            className={FIELD}
          />
        </label>
        <label className={LABEL}>
          Name
          <input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="My skill" className={FIELD} />
        </label>
      </div>

      <label className={LABEL}>
        Description
        <textarea
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
          rows={2}
          placeholder="What does this skill do?"
          className={cn(FIELD, "resize-none")}
        />
      </label>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className={LABEL}>
          Trigger
          <select value={(form.trigger as Record<string, string>)?.type || "manual"} onChange={(e) => set("trigger", { type: e.target.value })} className={FIELD}>
            {Object.entries(TRIGGERS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Mode
          <select value={form.mode} onChange={(e) => set("mode", e.target.value)} className={FIELD}>
            <option value="static">Fixed steps</option>
            <option value="ai">AI</option>
          </select>
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 self-end text-[15px]">
          <input type="checkbox" checked={form.notify} onChange={(e) => set("notify", e.target.checked)} className="h-5 w-5 cursor-pointer accent-[var(--hb-accent)]" />
          Notify me when it runs
        </label>
      </div>

      <label className={LABEL}>
        Instructions for the AI (AI mode)
        <textarea
          value={form.ai_prompt}
          onChange={(e) => set("ai_prompt", e.target.value)}
          rows={3}
          placeholder="What the AI should do when this skill runs…"
          className={cn(FIELD, "resize-none")}
        />
      </label>

      {form.mode === "ai" && (
        <div>
          <label className={LABEL}>
            Model (optional)
            <select value={form.model || ""} onChange={(e) => set("model", e.target.value || null)} className={FIELD}>
              <option value="">System default</option>
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.provider})
                </option>
              ))}
            </select>
          </label>
          <p className="mt-1 text-[13px] text-ink-muted">Leave it as the default, or pick a model just for this skill.</p>
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn">
          Cancel
        </button>
        <button type="button" onClick={() => onSave(form)} disabled={saving || !form.id || !form.name} className="btn-main">
          {saving ? "Saving…" : isNew ? "Create" : "Update"}
        </button>
      </div>
    </Card>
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
      {error && <Problem message={error} onDismiss={() => setError(null)} />}

      {showCreate && (
        <Card className="space-y-4">
          <h3 className="card-title">Create scene</h3>
          <label className={LABEL}>
            Scene name
            <input value={sceneName} onChange={(e) => setSceneName(e.target.value)} placeholder="Movie night" className={FIELD} />
          </label>
          <div>
            <label className={LABEL}>
              Devices to save ({selectedEntities.length} picked)
              <input value={entitySearch} onChange={(e) => setEntitySearch(e.target.value)} placeholder="Search devices…" className={FIELD} />
            </label>
            <div className="mt-2 max-h-56 overflow-y-auto rounded-tile bg-track p-1">
              {flatEntities.slice(0, 50).map((e) => {
                const picked = selectedEntities.includes(e.entity_id);
                return (
                  <button
                    type="button"
                    key={e.entity_id}
                    aria-pressed={picked}
                    onClick={() => toggleEntitySelect(e.entity_id)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] aria-pressed:bg-card aria-pressed:font-semibold"
                  >
                    <span className="flex w-4 shrink-0 text-tint">{picked && <Icon name="check" size={16} />}</span>
                    <span className="min-w-0 flex-1 truncate">{e.friendly_name}</span>
                    <span className="shrink-0 text-[13px] text-ink-muted">{e.state}</span>
                  </button>
                );
              })}
              {flatEntities.length === 0 && <p className="p-3 text-[13px] text-ink-muted">Loading devices…</p>}
            </div>
          </div>
          <p className="text-[13px] text-ink-muted">The scene saves how these devices are now. Turning it on puts them back.</p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { setShowCreate(false); setSelectedEntities([]); setEntitySearch(""); }}
              className="btn"
            >
              Cancel
            </button>
            <button type="button" onClick={handleCreate} disabled={saving || !sceneName || selectedEntities.length === 0} className="btn-main">
              {saving ? "Saving…" : "Save scene"}
            </button>
          </div>
        </Card>
      )}

      <Card>
        <CardTitle
          right={
            !showCreate && (
              <button type="button" onClick={openCreate} className="btn">
                <Icon name="plus" size={16} />
                Create scene
              </button>
            )
          }
        >
          Scenes
        </CardTitle>

        {loading && <p className="text-[15px] text-ink-muted">Loading scenes…</p>}
        {!loading && scenes.length === 0 && <p className="text-[15px] text-ink-muted">No scenes saved yet</p>}

        <ul className="divide-y divide-border">
          {scenes.map((scene) => (
            <li key={scene.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-0 flex-1 basis-40">
                <h3 className="font-semibold">{scene.name}</h3>
                <p className="truncate text-[13px] text-ink-muted">
                  {scene.entities.length} devices: {scene.entities.slice(0, 4).map((e) => e.entity_id.split(".")[1].replace(/_/g, " ")).join(", ")}
                  {scene.entities.length > 4 && ` +${scene.entities.length - 4}`}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <DeleteButton
                  asking={confirmDelete === scene.id}
                  onAsk={() => setConfirmDelete(scene.id)}
                  onYes={() => handleDelete(scene.id)}
                  onNo={() => setConfirmDelete(null)}
                />
                <button type="button" onClick={() => handleActivate(scene.id)} disabled={activatingId === scene.id} className="btn">
                  {activatingId === scene.id ? "Turning on…" : "Turn on"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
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
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Routines" sub="Timers, rules, scenes and skills" />

      <AutoRoutines />

      <ScenesSection />

      {error && <Problem message={error} onDismiss={() => setError(null)} />}

      {showForm && (
        <SkillForm
          initial={EMPTY_FORM}
          onSave={handleCreate}
          onCancel={() => setShowForm(false)}
          saving={saving}
          availableModels={availableModels}
        />
      )}

      {editingSkill && (
        <SkillForm
          key={editingSkill.id}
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
      )}

      <Card>
        <CardTitle
          className="!mb-1"
          right={
            !showForm &&
            !editingSkill && (
              <button type="button" onClick={() => setShowForm(true)} className="btn">
                <Icon name="plus" size={16} />
                Create skill
              </button>
            )
          }
        >
          Skills
        </CardTitle>
        <p className="mb-2 text-[13px] text-ink-muted">These run only when you start them, whatever their trigger says.</p>

        {loading && <p className="text-[15px] text-ink-muted">Loading skills…</p>}
        {!loading && skills.length === 0 && !showForm && (
          <Empty message="No skills yet. Create one here, or teach HomeBot one in Chat." />
        )}

        <ul className="divide-y divide-border">
          {skills.map((skill) => (
            <li key={skill.id} className="py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">{skill.name}</h3>
                  <p className="text-[15px]">{skill.description}</p>
                  <p className="text-[13px] text-ink-muted">
                    {[
                      TRIGGERS[(skill.trigger?.type as string) || "manual"] ?? String(skill.trigger?.type),
                      skill.mode === "ai" ? "AI" : "Fixed steps",
                      skill.model,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {skill.ai_prompt && <p className="truncate text-[13px] text-ink-muted">{skill.ai_prompt}</p>}
                </div>
                <Switch checked={skill.active} onChange={() => handleToggle(skill)} label={`${skill.name} enabled`} />
              </div>

              {skillResult?.id === skill.id && (
                <div className="tile mt-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[13px] text-ink-muted">Result ({(skillResult.ms / 1000).toFixed(1)} s)</span>
                    <button type="button" onClick={() => setSkillResult(null)} className="btn-quiet !px-3">
                      Dismiss
                    </button>
                  </div>
                  <p className="max-h-48 overflow-y-auto whitespace-pre-wrap font-mono text-[13px]">{skillResult.text}</p>
                </div>
              )}

              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => handleRun(skill)} disabled={runningSkill === skill.id || !skill.active} className="btn">
                  <Icon name="play" size={14} />
                  {runningSkill === skill.id ? "Running…" : "Run"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingSkill(skill);
                  }}
                  className="btn-quiet !px-3"
                >
                  <Icon name="edit" size={16} />
                  Edit
                </button>
                <DeleteButton
                  asking={confirmDelete === skill.id}
                  onAsk={() => setConfirmDelete(skill.id)}
                  onYes={() => handleDelete(skill.id)}
                  onNo={() => setConfirmDelete(null)}
                />
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
