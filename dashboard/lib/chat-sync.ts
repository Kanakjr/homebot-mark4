/**
 * Pure logic for keeping the dashboard's local chat cache in step with the server.
 *
 * The server is the source of truth for conversations; localStorage is a fast cache
 * (instant first paint, works offline). Nothing here touches the network or storage,
 * so every rule below is unit-tested.
 */

import type { ChatMessage, ServerMessage, ServerThread } from "./types";

export interface ChatSession {
  id: number;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  preview: string;
}

const parseTime = (iso: string | null | undefined, fallback: number): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : fallback;
};

export function sessionFromThread(t: ServerThread, now = Date.now()): ChatSession {
  const updatedAt = parseTime(t.updated_at, now);
  return {
    id: Number(t.id),
    title: t.title || "New Chat",
    createdAt: parseTime(t.created_at, updatedAt),
    updatedAt,
    messageCount: t.message_count,
    preview: t.last_message,
  };
}

export function messagesFromServer(rows: ServerMessage[], now = Date.now()): ChatMessage[] {
  return rows.map((r) => ({ role: r.role, content: r.content, timestamp: parseTime(r.created_at, now) }));
}

/**
 * Combine the local cache with the server's history of one conversation.
 *
 *  - The server's messages win and define order.
 *  - Rich extras only the browser has (images, generative UI, tool calls) are carried over
 *    onto the matching server message.
 *  - A local message the server has not seen yet and that is NEWER than the server's last
 *    message is kept (sent offline, or saved a moment after we fetched).
 *  - A local message the server does not have and that is OLDER than its last message was
 *    removed elsewhere, so it is dropped.
 */
export function mergeHistory(local: ChatMessage[], server: ChatMessage[]): ChatMessage[] {
  const used = new Set<number>();
  const merged = server.map((s) => {
    const idx = local.findIndex((l, i) => !used.has(i) && l.role === s.role && l.content === s.content);
    if (idx < 0) return s;
    used.add(idx);
    const l = local[idx];
    return { ...s, toolCalls: l.toolCalls, images: l.images, uiSpec: l.uiSpec };
  });
  const lastServerTs = server.length ? server[server.length - 1].timestamp : -Infinity;
  const unsynced = local.filter((l, i) => !used.has(i) && l.timestamp > lastServerTs);
  return [...merged, ...unsynced];
}

/** True when two message lists would render the same, so state need not be replaced. */
export function sameConversation(a: ChatMessage[], b: ChatMessage[]): boolean {
  return a.length === b.length && a.every((m, i) => m.role === b[i].role && m.content === b[i].content);
}

/**
 * The session list to show: the server's list, plus local sessions the server does not know.
 * Local-only sessions that already have messages are kept only until this browser's history
 * has been uploaded (`migrated`); after that, absence from the server means "deleted elsewhere".
 * Brand-new empty chats (no message sent yet) are always kept.
 */
export function reconcileSessions(local: ChatSession[], server: ChatSession[], migrated: boolean): ChatSession[] {
  const serverIds = new Set(server.map((s) => s.id));
  const keptLocal = local.filter((s) => !serverIds.has(s.id) && (s.messageCount === 0 || !migrated));
  return [...server, ...keptLocal].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * May this browser be marked "migrated"? Only when the server confirmed it holds every session we
 * sent (newly imported, or already there). Marking it early would make later syncs treat the
 * un-uploaded local chats as "deleted elsewhere" and drop them.
 */
export function importCompleted(sent: number, result: { imported: number; skipped: number; rejected: number }): boolean {
  return result.rejected === 0 && result.imported + result.skipped >= sent;
}

/**
 * Local sessions that say they have messages, are not on the server, and yet produced nothing to
 * upload. That means their messages could not be read (a storage race, or junk left behind), and
 * declaring migration done would then make later syncs drop them.
 */
export function unreadableSessions(sessions: ChatSession[], payload: { id: string }[], serverIds: Set<string>): ChatSession[] {
  const sent = new Set(payload.map((p) => p.id));
  return sessions.filter((s) => s.messageCount > 0 && !serverIds.has(String(s.id)) && !sent.has(String(s.id)));
}

export interface ImportSession {
  id: string;
  messages: { role: "user" | "assistant"; content: string; timestamp?: number }[];
}

/** What to upload: every local conversation with messages that the server does not have yet. */
export function buildImportPayload(
  sessions: ChatSession[],
  loadMessages: (id: number) => ChatMessage[],
  serverIds: Set<string>,
  extraIds: number[] = [],
): ImportSession[] {
  const ids = [...new Set([...sessions.map((s) => s.id), ...extraIds])];
  const out: ImportSession[] = [];
  for (const id of ids) {
    if (serverIds.has(String(id))) continue;
    const messages = loadMessages(id)
      .filter((m) => m.content && m.content.trim() && (m.role === "user" || m.role === "assistant"))
      .map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp }));
    if (messages.length) out.push({ id: String(id), messages });
  }
  return out;
}
