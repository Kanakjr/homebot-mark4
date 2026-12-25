"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { clearChatHistory, fetchChatHistory, getSnapshotUrl, streamDeepAgentEvents } from "@/lib/api";
import { mergeHistory, messagesFromServer, sameConversation } from "@/lib/chat-sync";
import { loadMessages, saveMessages } from "@/lib/hooks/useChatSessions";
import type { ChatMessage, StreamEvent, ToolCallInfo } from "@/lib/types";

export function useChat(
  chatId: number,
  onMessagesChange?: (chatId: number, messages: ChatMessage[]) => void,
) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [currentEvents, setCurrentEvents] = useState<StreamEvent[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false); // mirrors isStreaming for callbacks that must not re-create
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;

  // The messages we just loaded from storage but have not yet seen land in state. While this is
  // set, the save effect below must not write: on mount (and on switching chats) it runs in the
  // same commit as the load, with the OLD state, and would overwrite the stored conversation
  // with an empty list (or with the previous chat's messages) until the next render repairs it.
  const pendingLoadRef = useRef<ChatMessage[] | null>(null);

  useEffect(() => {
    const saved = loadMessages(chatId);
    pendingLoadRef.current = saved;
    setMessages(saved);
  }, [chatId]);

  // Pull the server's copy of this conversation (so chats from other devices, or Telegram, appear).
  // Never while a reply is streaming, and never for a chat the user has since switched away from.
  const hydrate = useCallback(async () => {
    if (chatId === 0 || streamingRef.current) return;
    try {
      const rows = await fetchChatHistory(chatId);
      if (chatIdRef.current !== chatId || streamingRef.current) return;
      const fromServer = messagesFromServer(rows);
      setMessages((prev) => {
        const merged = mergeHistory(prev, fromServer);
        return sameConversation(prev, merged) ? prev : merged;
      });
    } catch {
      /* offline or server error: the local cache stands */
    }
  }, [chatId]);

  useEffect(() => {
    void hydrate();
    const onWake = () => {
      if (document.visibilityState === "visible") void hydrate();
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);
    const poll = setInterval(onWake, 45_000);
    return () => {
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
      clearInterval(poll);
    };
  }, [hydrate]);

  const onChangeCb = useRef(onMessagesChange);
  onChangeCb.current = onMessagesChange;

  useEffect(() => {
    if (chatId === 0) return;
    if (pendingLoadRef.current !== null) {
      if (messages !== pendingLoadRef.current) return; // stale state from before the load landed
      pendingLoadRef.current = null; // the loaded conversation is now in state: saving is safe again
    }
    saveMessages(chatId, messages);
    onChangeCb.current?.(chatId, messages);
  }, [chatId, messages]);

  const send = useCallback(
    async (text: string, model?: string) => {
      if (!text.trim() || isStreaming) return;

      const userMsg: ChatMessage = {
        role: "user",
        content: text,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setCurrentEvents([]);
      setIsStreaming(true);
      streamingRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;

      const toolCalls: ToolCallInfo[] = [];
      const images: string[] = [];
      let responseText = "";
      let uiSpec: { root: string; elements: Record<string, unknown> } | undefined;

      try {
        const stream = streamDeepAgentEvents(
          { message: text, thread_id: String(chatId), model: model || undefined },
          controller.signal
        );

        for await (const raw of stream) {
          if (raw.type === "done") break;

          const event: StreamEvent = JSON.parse(raw.data);
          setCurrentEvents((prev) => [...prev, event]);

          if (event.type === "tool_call") {
            toolCalls.push({
              name: event.name ?? "",
              args: event.args ?? {},
            });
          } else if (event.type === "tool_result") {
            const tc = toolCalls.find(
              (t) => t.name === event.name && !t.result
            );
            if (tc) {
              tc.result = event.content;
              tc.duration_ms = event.duration_ms;
            }
          } else if (event.type === "ui_spec") {
            if (event.spec) {
              uiSpec = event.spec;
            }
          } else if (event.type === "image") {
            if (event.filename) {
              images.push(getSnapshotUrl(event.filename));
            }
          } else if (event.type === "response") {
            responseText = event.content ?? "";
          } else if (event.type === "error") {
            responseText = event.content ?? "An error occurred.";
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          responseText = `Connection error: ${(err as Error).message}`;
        }
      }

      const assistantMsg: ChatMessage = {
        role: "assistant",
        content: responseText,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        images: images.length > 0 ? images : undefined,
        uiSpec,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      setCurrentEvents([]);
      setIsStreaming(false);
      streamingRef.current = false;
      abortRef.current = null;
    },
    [chatId, isStreaming]
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    setIsStreaming(false);
    streamingRef.current = false;
  }, []);

  const clear = useCallback(() => {
    setMessages([]);
    setCurrentEvents([]);
    if (chatId !== 0) {
      saveMessages(chatId, []);
      void clearChatHistory(chatId).catch(() => {
        /* offline: the server copy returns on the next sync */
      });
    }
  }, [chatId]);

  return { messages, isStreaming, currentEvents, send, stop, clear };
}
