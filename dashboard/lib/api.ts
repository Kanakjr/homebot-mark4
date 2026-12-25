import type { HealthResponse, SkillDetail, SkillCreate, SkillUpdate, SkillExecuteResponse, EntitiesResponse, ServerMessage, ServerThread, MemoryResponse, EnergyResponse, ScenesResponse, Scene, TorrentsResponse, SceneCreate as SceneCreatePayload, ModesResponse, ModeRunResult, ColourChoice } from "./types";
import { parseModes, parseRunResult } from "./modes";
import { parseColours } from "./colours";
import { parseHome, type HomeLayout } from "./home";
import { parseRoutines, type RoutinesPage } from "./routines";

/**
 * The browser always talks to same-origin `/api/*`. Next.js route handlers
 * (app/api/**) attach the backend API key server-side, so no secret is ever
 * shipped to the client. Server-side rendering calls the backend directly.
 */
export function getApiBaseUrl(): string {
  if (typeof window === "undefined") {
    return process.env.INTERNAL_BACKEND_URL || "http://host.docker.internal:8321";
  }
  return "";
}

const BASE_URL = getApiBaseUrl();
// The deep-agent service shares the core API surface; same-origin proxy as well.
const DEEP_AGENT_URL = BASE_URL;

function authHeaders(extra?: HeadersInit): HeadersInit {
  // Only server-side callers hold a key; in the browser the proxy adds it.
  const serverKey = typeof window === "undefined" ? process.env.HOMEBOT_API_KEY ?? "" : "";
  return {
    "Content-Type": "application/json",
    ...(serverKey && { "X-API-Key": serverKey }),
    ...extra,
  };
}

async function* parseSSEStream(
  res: Response,
  _signal?: AbortSignal,
): AsyncGenerator<{ type: string; data: string }> {
  const reader = res.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buffer = "";
  let eventType = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (line.startsWith("event: ")) {
        eventType = line.slice(7).trim();
      } else if (line.startsWith("data: ")) {
        const data = line.slice(6);
        if (eventType) {
          yield { type: eventType, data };
          eventType = "";
        }
      }
    }
  }
}

async function fetchJSON<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers: authHeaders(init?.headers as Record<string, string>),
  });
  if (!res.ok) {
    throw new Error(`API ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

/**
 * POST-based SSE stream to the Deep Agent service. Same event format as standard backend.
 */
export async function getDeepAgentModels(): Promise<{ models: import("./types").ModelInfo[] }> {
  const res = await fetch(`${DEEP_AGENT_URL}/api/models`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`Deep Agent models API ${res.status}`);
  return res.json();
}

export async function* streamDeepAgentEvents(
  req: { message: string; thread_id?: string; model?: string },
  signal?: AbortSignal
): AsyncGenerator<{ type: string; data: string }> {
  const res = await fetch(`${DEEP_AGENT_URL}/api/chat/stream`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(req),
    signal,
  });

  if (!res.ok) {
    throw new Error(`Deep Agent API ${res.status}: ${await res.text()}`);
  }

  yield* parseSSEStream(res, signal);
}

export function getSnapshotUrl(filename: string): string {
  return `${BASE_URL}/api/snapshots/${encodeURIComponent(filename)}`;
}

export function getCameraFrameUrl(entityId: string): string {
  return `${BASE_URL}/api/cameras/${encodeURIComponent(entityId)}/frame.jpeg`;
}

export async function getHealth(): Promise<HealthResponse> {
  return fetchJSON<HealthResponse>("/api/health");
}

export async function getColours(): Promise<ColourChoice[]> {
  return parseColours(await fetchJSON<unknown>("/api/colours", { cache: "no-store", signal: AbortSignal.timeout(15_000) }));
}

/** What this home has. A silent backend must not leave the pages waiting for ever. */
export async function getHome(): Promise<HomeLayout> {
  return parseHome(await fetchJSON<unknown>("/api/home-layout", { cache: "no-store", signal: AbortSignal.timeout(15_000) }));
}

// Time limits so a silent backend cannot leave the mode buttons loading or locked.
export async function getModes(): Promise<ModesResponse> {
  return parseModes(await fetchJSON<unknown>("/api/modes", { cache: "no-store", signal: AbortSignal.timeout(15_000) }));
}

export async function runMode(id: string): Promise<ModeRunResult> {
  return parseRunResult(
    await fetchJSON<unknown>(`/api/modes/${encodeURIComponent(id)}`, { method: "POST", signal: AbortSignal.timeout(45_000) }),
  );
}

async function routines(path: string, method = "GET", body?: unknown): Promise<RoutinesPage> {
  return parseRoutines(
    await fetchJSON<unknown>(path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }),
  );
}

export const getRoutines = () => routines("/api/routines");
export const pauseRoutines = (paused: boolean) => routines("/api/routines/pause", "POST", { paused });
export const switchRoutine = (id: string, on: boolean) => routines(`/api/routines/${encodeURIComponent(id)}`, "POST", { on });
export const addTimer = (text: string, minutes: number) => routines("/api/timers", "POST", { kind: "do", text, minutes });
export const sayTimer = (text: string) => routines("/api/timers", "POST", { kind: "say", text });
export const cancelTimer = (id: string) => routines(`/api/timers/${encodeURIComponent(id)}`, "DELETE");

export async function getModels(): Promise<{ models: import("./types").ModelInfo[] }> {
  return fetchJSON<{ models: import("./types").ModelInfo[] }>("/api/models");
}

export async function getSkills(): Promise<SkillDetail[]> {
  return fetchJSON<SkillDetail[]>("/api/skills");
}

export async function createSkill(skill: SkillCreate): Promise<SkillDetail> {
  return fetchJSON<SkillDetail>("/api/skills", {
    method: "POST",
    body: JSON.stringify(skill),
  });
}

export async function updateSkill(id: string, updates: SkillUpdate): Promise<SkillDetail> {
  return fetchJSON<SkillDetail>(`/api/skills/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(updates),
  });
}

export async function deleteSkill(id: string): Promise<void> {
  await fetchJSON(`/api/skills/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function toggleSkill(id: string, active: boolean): Promise<SkillDetail> {
  return fetchJSON<SkillDetail>(
    `/api/skills/${encodeURIComponent(id)}/toggle?active=${active}`,
    { method: "POST" },
  );
}

export async function executeSkill(id: string): Promise<SkillExecuteResponse> {
  return fetchJSON<SkillExecuteResponse>(
    `/api/skills/${encodeURIComponent(id)}/execute`,
    { method: "POST" },
  );
}

export async function getEntities(): Promise<EntitiesResponse> {
  return fetchJSON<EntitiesResponse>("/api/entities");
}

/** One entity as the core reports it now; undefined when the core does not answer or does not know it. */
export async function getEntity(entityId: string): Promise<import("./types").EntityInfo | undefined> {
  return getEntities()
    .then((data) => Object.values(data.domains).flatMap((d) => d.entities).find((e) => e.entity_id === entityId))
    .catch(() => undefined);
}

// --- Chat history (server-side, shared across devices) ---

export async function fetchChatThreads(kind: "dashboard" | "assistant" | "all" = "dashboard"): Promise<ServerThread[]> {
  const res = await fetchJSON<{ threads: ServerThread[] }>(`/api/chat/threads?kind=${kind}`);
  return res.threads;
}

export async function fetchChatHistory(chatId: number | string, limit = 200): Promise<ServerMessage[]> {
  const res = await fetchJSON<{ messages: ServerMessage[] }>(`/api/chat/${chatId}/history?limit=${limit}`);
  return res.messages;
}

/** Remove a conversation's messages but keep the conversation itself. */
export async function clearChatHistory(chatId: number | string): Promise<void> {
  await fetchJSON(`/api/chat/${chatId}/history`, { method: "DELETE" });
}

export async function deleteChatThread(chatId: number | string): Promise<void> {
  await fetchJSON(`/api/chat/${chatId}`, { method: "DELETE" });
}

export interface ChatImportSession {
  id: string;
  messages: { role: "user" | "assistant"; content: string; timestamp?: number }[];
}

/** One-time upload of conversations this browser stored locally (idempotent on the server). */
export async function importLocalChats(sessions: ChatImportSession[]): Promise<{ imported: number; skipped: number; rejected: number }> {
  return fetchJSON("/api/chat/import", { method: "POST", body: JSON.stringify({ sessions }) });
}

export async function toggleEntity(
  entityId: string,
  action: "toggle" | "turn_on" | "turn_off" = "toggle",
): Promise<{ status: string; entity_id: string; action: string }> {
  return fetchJSON(`/api/entities/${encodeURIComponent(entityId)}/toggle`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

export async function getMemory(): Promise<MemoryResponse> {
  return fetchJSON<MemoryResponse>("/api/memory");
}

export async function addMemory(key: string, value: string): Promise<void> {
  await fetchJSON("/api/memory", {
    method: "POST",
    body: JSON.stringify({ key, value }),
  });
}

export async function deleteMemory(key: string): Promise<void> {
  await fetchJSON(`/api/memory/${encodeURIComponent(key)}`, { method: "DELETE" });
}

export async function setLightState(
  entityId: string,
  params: {
    state?: "on" | "off";
    brightness?: number;
    color_temp_kelvin?: number;
    color_temp?: number;
    rgb?: number[];
    rgb_color?: [number, number, number];
  },
  signal?: AbortSignal,
): Promise<{ status: string; entity_id: string }> {
  return fetchJSON(`/api/entities/${encodeURIComponent(entityId)}/light`, {
    method: "POST",
    body: JSON.stringify(params),
    signal,
  });
}

export async function setClimateState(
  entityId: string,
  params: { preset_mode?: string; fan_mode?: string; temperature?: number },
): Promise<{ status: string; entity_id: string; updated: string[] }> {
  return fetchJSON(`/api/entities/${encodeURIComponent(entityId)}/climate`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export async function getEnergy(hours = 24): Promise<EnergyResponse> {
  return fetchJSON<EnergyResponse>(`/api/energy?hours=${hours}`);
}

// --- Scenes ---

export async function getScenes(): Promise<Scene[]> {
  const res = await fetchJSON<ScenesResponse>("/api/scenes");
  return res.scenes;
}

export async function createScene(data: SceneCreatePayload): Promise<Scene> {
  return fetchJSON<Scene>("/api/scenes", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function activateScene(id: string): Promise<{ status: string; scene: string; restored: number }> {
  return fetchJSON(`/api/scenes/${encodeURIComponent(id)}/activate`, {
    method: "POST",
  });
}

export async function deleteScene(id: string): Promise<void> {
  await fetchJSON(`/api/scenes/${encodeURIComponent(id)}`, { method: "DELETE" });
}

// --- Media ---

export async function getMediaDownloads(): Promise<TorrentsResponse> {
  return fetchJSON<TorrentsResponse>("/api/media/downloads");
}

export async function addMediaDownload(url: string): Promise<{ status: string; name: string; id?: number }> {
  return fetchJSON("/api/media/downloads", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export async function mediaDownloadAction(
  torrentId: number,
  action: "pause" | "resume",
): Promise<{ status: string }> {
  return fetchJSON(`/api/media/downloads/${torrentId}/action`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

export async function getUiConfig(): Promise<import("./types").UiConfig> {
  return fetchJSON("/api/ui-config");
}

/** Transcribe a recording on the server (local whisper.cpp); returns the recognised text. */
export async function transcribeAudio(blob: Blob, signal?: AbortSignal): Promise<{ text: string; duration_ms: number }> {
  const res = await fetch(`${getApiBaseUrl()}/api/transcribe`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
    signal,
  });
  if (!res.ok) {
    let detail = `Transcription failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail);
  }
  return res.json();
}

// --- Plain requests, for the pages. Always fresh, and never waiting for ever. ---

const limit = (ms: number) => ({ cache: "no-store" as const, signal: AbortSignal.timeout(ms) });
export const apiGet = <T>(path: string, ms = 20_000): Promise<T> => fetchJSON<T>(path, limit(ms));
export const apiPost = <T>(path: string, body: unknown = {}, ms = 25_000): Promise<T> =>
  fetchJSON<T>(path, { method: "POST", body: JSON.stringify(body), ...limit(ms) });

/** What HomeBot itself said about a request that failed, or null. */
export function wordsOf(error: unknown): string | null {
  const body = /^API \d+: ([\s\S]*)$/.exec(error instanceof Error ? error.message : "")?.[1];
  try {
    const detail = body && (JSON.parse(body) as { detail?: unknown }).detail;
    return typeof detail === "string" && detail && detail !== "Not Found" ? detail.charAt(0).toUpperCase() + detail.slice(1) : null;
  } catch {
    return null;
  }
}
