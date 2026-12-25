/** What the AI behind HomeBot costs, from GET /api/costs. Same names and colours as the app's AI costs page. */
export interface CostPart { id: string; usd: number; calls: number; seconds: number; tokens: number; unpriced: number }
export interface CostsReport {
  total: number;
  today: number;
  previous: number | null;
  since: number | null;
  unpriced: number;
  days: { day: string; usd: number; features: Record<string, number> }[];
  features: CostPart[];
  local: CostPart[];
  kinds: Record<string, number>;
}

export const COST_PARTS = ["ipad_talk", "desk_talk", "chat", "voice_note", "other"];
const NAMES: Record<string, string> = { ipad_talk: "Talks on the iPad", desk_talk: "Desk assistant", chat: "Chat with Gemini", voice_note: "Telegram voice notes" };
const COLOURS: Record<string, string> = { ipad_talk: "#7a5cff", desk_talk: "#2c8cf0", chat: "#1fb89a", voice_note: "#ff9a3d" };
export const COST_KINDS = [
  { id: "in_text", name: "Reading", detail: "Instructions, tools and the talk so far" },
  { id: "out_audio", name: "Speaking", detail: "The assistant’s voice" },
  { id: "out_text", name: "Thinking and writing", detail: "Words and tool calls" },
  { id: "in_audio", name: "Listening", detail: "Your voice" },
];
export const costName = (id: string): string => NAMES[id] ?? "Other";
export const costColour = (id: string): string => COLOURS[id] ?? "#8a93a8";
/** Dollars. An amount too small to show is never shown as nothing. */
export const dollars = (v: number): string => (v > 0 && v < 0.005 ? "<$0.01" : "$" + v.toFixed(2));
