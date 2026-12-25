

export interface ToolCallInfo {
  name: string;
  args: Record<string, unknown>;
  result?: string;
  duration_ms?: number;
}

export interface HealthResponse {
  status: string;
  tools_registered: number;
  entities_loaded: number;
  model: string;
  plugins?: { id: string; name: string; status: string; entity_count: number }[];
}

export interface SkillDetail {
  id: string;
  name: string;
  description: string;
  trigger: Record<string, unknown>;
  mode: string;
  ai_prompt: string;
  actions: unknown[];
  notify: boolean;
  active: boolean;
  model: string | null;
}

export interface SkillCreate {
  id: string;
  name: string;
  description: string;
  trigger?: Record<string, unknown>;
  mode?: string;
  ai_prompt?: string;
  actions?: unknown[];
  notify?: boolean;
  model?: string | null;
}

export interface SkillUpdate {
  name?: string;
  description?: string;
  trigger?: Record<string, unknown>;
  mode?: string;
  ai_prompt?: string;
  actions?: unknown[];
  notify?: boolean;
  model?: string | null;
}

export interface ModelInfo {
  id: string;
  provider: string;
  name: string;
}

export interface SkillExecuteResponse {
  status: string;
  skill_name: string;
  result: string;
  duration_ms: number;
}

export interface MemoryFact {
  key: string;
  value: string;
}

export interface MemoryResponse {
  facts: MemoryFact[];
}

export interface EntityInfo {
  entity_id: string;
  state: string;
  friendly_name: string;
  attributes?: Record<string, any>;
  [key: string]: any;
  // Light attributes
  brightness?: number | null;
  color_mode?: string | null;
  supported_color_modes?: string[];
  color_temp_kelvin?: number | null;
  min_color_temp_kelvin?: number | null;
  max_color_temp_kelvin?: number | null;
  rgb_color?: [number, number, number] | null;
  hs_color?: [number, number] | null;
  // Climate attributes
  temperature?: number | null;
  current_temperature?: number | null;
  hvac_modes?: string[];
  preset_mode?: string | null;
  preset_modes?: string[];
  fan_mode?: string | null;
  fan_modes?: string[];
}

export interface DomainGroup {
  count: number;
  entities: EntityInfo[];
}

export interface EntitiesResponse {
  total: number;
  domains: Record<string, DomainGroup>;
}

export type StreamEventType =
  | "thinking"
  | "tool_call"
  | "tool_result"
  | "response"
  | "image"
  | "ui_spec"
  | "error"
  | "done";

export interface StreamEvent {
  type: StreamEventType;
  name?: string;
  args?: Record<string, unknown>;
  content?: string;
  duration_ms?: number;
  id?: string;
  filename?: string;
  path?: string;
  spec?: { root: string; elements: Record<string, unknown> };
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCallInfo[];
  images?: string[];
  uiSpec?: { root: string; elements: Record<string, unknown> };
  timestamp: number;
}

/** A conversation as listed by `GET /api/chat/threads`. */
export interface ServerThread {
  id: string;
  kind: "dashboard" | "assistant" | "other";
  title: string;
  message_count: number;
  last_message: string;
  created_at: string | null;
  updated_at: string | null;
}

/** A stored message as returned by `GET /api/chat/{id}/history`. */
export interface ServerMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  created_at: string | null;
}

// --- Energy types ---

export interface EnergySensor {
  entity_id: string;
  friendly_name: string;
  device_class: "power" | "energy" | "battery";
  state: number;
  unit: string;
}

export interface EnergyHistoryPoint {
  entity_id: string;
  value: number;
  ts: string;
}

export interface EnergyCost {
  /** All three are null when the home has set no price. */
  total: number | null;
  rate: number | null;
  currency: string | null;
}

export interface EnergyResponse {
  current: EnergySensor[];
  history: EnergyHistoryPoint[];
  hours: number;
  cost: EnergyCost;
}

// --- Scene types ---

export interface SceneEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
}

export interface Scene {
  id: string;
  name: string;
  icon: string;
  entities: SceneEntity[];
  ts: string;
}

export interface ScenesResponse {
  scenes: Scene[];
}

export interface SceneCreate {
  name: string;
  icon?: string;
  entity_ids: string[];
}

// --- Media types ---

export interface Torrent {
  id: number;
  name: string;
  status: string;
  progress: number;
  download_speed: number;
  upload_speed: number;
  eta: number;
  size: number;
  downloaded: number;
  uploaded: number;
  added: number;
}

export interface TorrentsResponse {
  torrents: Torrent[];
  count: number;
}

/** Public URLs configured on the backend; empty string when not configured. */
export interface UiConfig {
  cinema_url: string;
  traces_url: string;
}

/** A room mode, from the one list HomeBot core owns (GET /api/modes). */
export interface ModeLamp {
  entity_id: string;
  on: boolean;
  percent?: number;
  kelvin?: number;
}

export interface Mode {
  id: string;
  name: string;
  icon: string;
  symbol: string;
  detail: string;
  lamps: ModeLamp[];
  purifier: string | null;
}

export interface ModesResponse {
  active: string | null;
  modes: Mode[];
}

export interface ModeRunResult {
  status: "ok" | "partial" | "failed";
  mode: string;
  name: string;
  failed: string[];
  active: string | null;
}

export interface ColourLamp {
  entity_id: string;
  swatch: string;
  rgb?: [number, number, number];
  kelvin?: number;
}

export interface ColourChoice {
  id: string;
  name: string;
  kind: "white" | "colour";
  lamps: ColourLamp[];
}
