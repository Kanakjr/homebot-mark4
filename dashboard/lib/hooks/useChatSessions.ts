"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import type { ChatMessage } from "@/lib/types";
import { deleteChatThread, fetchChatThreads, importLocalChats } from "@/lib/api";
import { ASSISTANT_CHAT_ID } from "@/lib/assistant";
import { buildImportPayload, importCompleted, reconcileSessions, sessionFromThread, unreadableSessions, type ChatSession } from "@/lib/chat-sync";

export type { ChatSession } from "@/lib/chat-sync";

const SESSIONS_KEY = "homebot-chat-sessions";
const MSGS_PREFIX = "homebot-chat-msgs-";
/** Set once this browser's pre-existing local chats have been uploaded to the server. */
const MIGRATED_KEY = "homebot-chat-migrated-v1";
const MIGRATION_TRIES_KEY = "homebot-chat-migration-tries";
/** Attempts to wait out unreadable local messages before treating those entries as junk. */
const MAX_UNREADABLE_TRIES = 5;
const MIN_SYNC_GAP_MS = 4_000;
const POLL_MS = 60_000;

function loadSessions(): ChatSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveSessions(sessions: ChatSession[]) {
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
  } catch {
    /* storage full or unavailable: the server copy still exists */
  }
}

export function loadMessages(chatId: number): ChatMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(MSGS_PREFIX + chatId);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveMessages(chatId: number, messages: ChatMessage[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(MSGS_PREFIX + chatId, JSON.stringify(messages));
  } catch {
    /* storage full or unavailable */
  }
}

function deriveTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "user");
  if (!first) return "New Chat";
  const text = first.content.trim();
  return text.length > 40 ? text.slice(0, 40) + "..." : text;
}

function derivePreview(messages: ChatMessage[]): string {
  const last = messages[messages.length - 1];
  if (!last) return "";
  const text = last.content.trim();
  return text.length > 60 ? text.slice(0, 60) + "..." : text;
}

/**
 * The conversation list. The server is the source of truth (so chats follow you between
 * devices); localStorage is a cache that paints instantly and works offline.
 */
export function useChatSessions() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const initialized = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const lastSync = useRef(0);

  const persist = useCallback((next: ChatSession[]) => {
    setSessions(next);
    saveSessions(next);
  }, []);

  /** Reconcile with the server (and, the first time, upload this browser's old local chats). */
  const sync = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    lastSync.current = Date.now();
    const run = (async () => {
      try {
        let threads = await fetchChatThreads("dashboard");
        let migrated = localStorage.getItem(MIGRATED_KEY) === "1";
        if (!migrated) {
          const localSessions = loadSessions();
          const serverIds = new Set(threads.map((t) => t.id));
          const payload = buildImportPayload(localSessions, loadMessages, serverIds, [ASSISTANT_CHAT_ID]);
          let complete = true;
          if (payload.length) {
            const result = await importLocalChats(payload); // throws on failure, so we retry next time
            complete = importCompleted(payload.length, result);
            threads = await fetchChatThreads("dashboard");
          }
          // A session that claims messages we could not read must not be declared migrated (it would
          // be dropped as "deleted elsewhere"). Retry a few times, then treat it as junk.
          if (complete && unreadableSessions(localSessions, payload, serverIds).length) {
            const tries = Number(localStorage.getItem(MIGRATION_TRIES_KEY) || "0") + 1;
            localStorage.setItem(MIGRATION_TRIES_KEY, String(tries));
            if (tries < MAX_UNREADABLE_TRIES) complete = false;
          }
          // Only when the server confirmed everything: otherwise local-only chats must be kept and retried.
          if (complete) {
            localStorage.setItem(MIGRATED_KEY, "1");
            migrated = true;
          }
        }
        const before = loadSessions();
        const next = reconcileSessions(before, threads.map((t) => sessionFromThread(t)), migrated);
        persist(next);
        // Conversations deleted on another device: free their cached messages.
        const keep = new Set(next.map((s) => s.id));
        for (const s of before) if (!keep.has(s.id)) localStorage.removeItem(MSGS_PREFIX + s.id);
      } catch {
        /* offline or server error: keep showing the cache */
      }
    })();
    inFlight.current = run.finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, [persist]);

  useEffect(() => {
    if (!initialized.current) {
      setSessions(loadSessions());
      initialized.current = true;
    }
    void sync();
    const onWake = () => {
      if (document.visibilityState === "visible" && Date.now() - lastSync.current > MIN_SYNC_GAP_MS) void sync();
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    const poll = setInterval(onWake, POLL_MS);
    return () => {
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      clearInterval(poll);
    };
  }, [sync]);

  const createSession = useCallback((): number => {
    const id = Date.now();
    const session: ChatSession = {
      id,
      title: "New Chat",
      createdAt: id,
      updatedAt: id,
      messageCount: 0,
      preview: "",
    };
    persist([session, ...loadSessions()]);
    return id;
  }, [persist]);

  /** Instant local update while chatting; the next server sync replaces it with the stored title/preview. */
  const updateSession = useCallback(
    (chatId: number, messages: ChatMessage[]) => {
      if (messages.length === 0) return;
      const current = loadSessions();
      const idx = current.findIndex((s) => s.id === chatId);
      const updated: ChatSession = {
        id: chatId,
        title: deriveTitle(messages),
        createdAt: idx >= 0 ? current[idx].createdAt : chatId,
        updatedAt: Date.now(),
        messageCount: messages.length,
        preview: derivePreview(messages),
      };
      let next: ChatSession[];
      if (idx >= 0) {
        next = [...current];
        next[idx] = updated;
      } else {
        next = [updated, ...current];
      }
      next.sort((a, b) => b.updatedAt - a.updatedAt);
      persist(next);
    },
    [persist],
  );

  const deleteSession = useCallback(
    (chatId: number) => {
      persist(loadSessions().filter((s) => s.id !== chatId));
      try {
        localStorage.removeItem(MSGS_PREFIX + chatId);
      } catch {
        /* ignore */
      }
      void deleteChatThread(chatId).catch(() => {
        /* offline: the conversation reappears on the next sync, which is the safe failure */
      });
    },
    [persist],
  );

  return { sessions, createSession, updateSession, deleteSession, refresh: sync };
}
