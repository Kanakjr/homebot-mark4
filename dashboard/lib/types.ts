export interface ChatRequest {
  message: string;
  chat_id?: number;
}

export interface ToolCallInfo {
  name: string;
  args: Record<string, unknown>;
  result?: string;
  duration_ms?: number;
}

export interface ChatResponse {
  response: string;
  tool_calls: ToolCallInfo[];
  duration_ms: number;
}

export interface HealthResponse {
  status: string;
  tools_registered: number;
  entities_loaded: number;
  model: string;
}

export interface SpotifyDevice {
  id: string;
  is_active: boolean;
  is_private_session: boolean;
  is_restricted: boolean;
  name: string;
  supports_volume: boolean;
  type: string;
  volume_percent: number | null;
}

export interface SpotifyDevicesResponse {
  devices: SpotifyDevice[];
}

export interface ToolInfo {
  name: string;
  description: string;
}

export interface SkillInfo {
  name: string;
  description: string;
  mode: string;
  trigger_type: string;
  active: boolean;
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

export interface EventLogEntry {
  entity_id: string;
  old_state: string;
  new_state: string;
  event_type: string;
  details: string;
  ts: string;
}

export interface EventsResponse {
  events: EventLogEntry[];
  hours: number;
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

// --- Dashboard config types ---

export type WidgetSize = "sm" | "md" | "lg" | "full";

export type WidgetType =
  | "stat"
  | "toggle_group"
  | "sensor_grid"
  | "camera"
  | "quick_actions"
  | "weather"
  | "scene_buttons"
  | "weather_card"
  | "gauge"
  | "light_control"
  | "climate_control"
  | "printer"
  | "air_purifier"
  | "room_environment"
  | "health"
  | "presence"
  | "power_chart"
  | "bandwidth_chart"
  | "smart_plug"
  | "generative";

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  config: Record<string, unknown>;
  size: WidgetSize;
}

export interface WidgetLayout {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}

export interface DashboardConfig {
  widgets: DashboardWidget[];
  layouts?: Record<string, WidgetLayout[]>;
}

export interface DashboardEditResponse {
  config: DashboardConfig;
  message: string;
}

export interface DashboardSummary {
  summary: string;
  generated_at: string;
}

// --- Network types ---

export interface MeshNode {
  entity_id: string;
  friendly_name: string;
  state: string;
  ip: string;
  mac: string;
  model: string;
  hw_version: string;
  sw_version: string;
  master: boolean;
  internet_online: boolean;
}

export interface NetworkClient {
  entity_id: string;
  friendly_name: string;
  state: string;
  ip: string;
  mac: string;
  connection_type: string;
  deco_device: string;
  deco_mac: string;
  down_kbps: number;
  up_kbps: number;
}

export interface BandwidthSensor {
  entity_id: string;
  friendly_name: string;
  state: number;
  unit: string;
}

export interface BandwidthHistoryPoint {
  entity_id: string;
  value: number;
  ts: string;
}

export interface NetworkResponse {
  mesh_nodes: MeshNode[];
  clients: NetworkClient[];
  bandwidth_sensors: BandwidthSensor[];
  bandwidth_history: BandwidthHistoryPoint[];
  total_clients: number;
  online_clients: number;
  total_down_kbps: number;
  total_up_kbps: number;
  hours: number;
  /** True when the router has not been reached: lists are empty, not real data. */
  stale?: boolean;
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

// --- Analytics types ---

export interface AnalyticsDataPoint {
  day: string;
  entity_id?: string;
  domain?: string;
  state?: string;
  avg?: number;
  max?: number;
  samples?: number;
  events?: number;
  transitions?: number;
}

export interface AnalyticsResponse {
  metric: string;
  data: AnalyticsDataPoint[];
  hours: number;
}

// --- Reports types ---

export interface ReportEntitySummary {
  entity_id: string;
  avg: number;
  peak: number;
  days: number;
}

export interface ReportDailyPoint {
  day: string;
  entity_id: string;
  avg: number;
  max: number;
}

export interface ReportSummary {
  hours: number;
  energy: {
    daily: ReportDailyPoint[];
    top_consumers: ReportEntitySummary[];
    total_kwh: number;
    estimated_cost: number | null;
    peak_power_w: number;
    rate: number | null;
    currency: string | null;
  };
  network: {
    daily: ReportDailyPoint[];
    top_entities: ReportEntitySummary[];
  };
  activity: {
    data: AnalyticsDataPoint[];
  };
  trend: {
    recent_avg_w: number;
    previous_avg_w: number;
    change_pct: number;
  };
}

// --- Device alias types ---

export interface DeviceAlias {
  mac: string;
  alias: string;
  device_type: string;
  icon: string;
  is_presence: boolean;
}

export interface DeviceAliasesResponse {
  aliases: DeviceAlias[];
}

// --- Notification rule types ---

export interface NotificationRule {
  id: string;
  name: string;
  enabled: boolean;
  rule_type: string;
  config: Record<string, unknown>;
  cooldown_seconds: number;
}

export interface NotificationRulesResponse {
  rules: NotificationRule[];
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

// --- Floorplan types ---

export interface FloorplanDevice {
  svg_id: string;
  entity_id: string;
  type: string;
  label: string;
  /** Where on the 1000 x 500 drawing. Left out: the usual place for this svg_id. */
  x?: number;
  y?: number;
}

export interface FloorplanRoom {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloorplanConfig {
  devices: FloorplanDevice[];
  /** The rooms of this home, on a 1000 x 500 drawing. Left out: a sample home. */
  rooms?: FloorplanRoom[];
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

// --- Server / Tunnel types ---

export interface ServerContainer {
  name: string;
  image: string;
  status: string;
  health: string | null;
  ports: Record<string, number>;
  started_at: string;
  uptime: string;
}

export interface ServerContainersResponse {
  containers: ServerContainer[];
}

export interface TunnelRoute {
  hostname: string;
  service: string;
}

export interface TunnelRoutesResponse {
  routes: TunnelRoute[];
  domain: string;
}

// --- Backup types ---

export interface BackupArchive {
  name: string;
  size: string;
  date: string;
}

export interface BackupStatus {
  last_updated: string;
  local: {
    last_run: string | null;
    archives: BackupArchive[];
  };
  gdrive_mirror: {
    last_sync: string | null;
    size: string | null;
  };
  gdrive_snapshots: {
    snapshots: BackupArchive[];
  };
}

// --- Health data types ---

export interface HealthSensorReading {
  entity_id: string;
  state: string | null;
  unit: string;
  friendly_name: string;
  last_changed: string;
}

export interface HealthHistoryPoint {
  ts: string;
  value: number;
}

export interface HealthDataResponse {
  current: Record<string, HealthSensorReading>;
  history: Record<string, HealthHistoryPoint[]>;
  hours: number;
}

// --- Smart Stream Picker & Embedded Player types ---

export interface AudioTrackItem {
  track_index: number;
  stream_index: number;
  codec: string;
  language: string;
  language_name: string;
  label: string;
  channels: number;
  is_default: boolean;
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
