"use client";

import { useState, useRef, useEffect, memo, useMemo, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { useChat } from "@/lib/hooks/useChat";
import { useVoiceInput } from "@/lib/hooks/useVoiceInput";
import { stripForSpeech } from "@/lib/voice";
import { getDeepAgentModels, getEntities } from "@/lib/api";
import { GenUIRenderer } from "@/lib/generative-ui";
import type { EntityLookup } from "@/lib/generative-ui";
import type { StreamEvent, ToolCallInfo, ModelInfo, EntityInfo, EntitiesResponse } from "@/lib/types";

export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        p: ({ children }) => <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>,
        strong: ({ children }) => (
          <strong className="font-semibold text-foreground">{children}</strong>
        ),
        em: ({ children }) => (
          <em className="italic text-subtle-taupe">{children}</em>
        ),
        ul: ({ children }) => (
          <ul className="mb-2 ml-4 list-disc space-y-1 last:mb-0">{children}</ul>
        ),
        ol: ({ children }) => (
          <ol className="mb-2 ml-4 list-decimal space-y-1 last:mb-0">{children}</ol>
        ),
        li: ({ children }) => <li className="text-foreground">{children}</li>,
        code: ({ className, children, ...props }) => {
          const isBlock = className?.includes("language-");
          if (isBlock) {
            return (
              <pre className="my-2 overflow-x-auto rounded-xl bg-elevated border border-border p-3 text-xs">
                <code className="text-foreground font-mono">{children}</code>
              </pre>
            );
          }
          return (
            <code
              className="rounded-md bg-elevated border border-border px-1.5 py-0.5 text-xs text-[#F27A24] font-mono font-medium"
              {...props}
            >
              {children}
            </code>
          );
        },
        pre: ({ children }) => <>{children}</>,
        a: ({ href, children }) => (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#F27A24] underline underline-offset-2 hover:text-[#d96719] font-medium"
          >
            {children}
          </a>
        ),
        h1: ({ children }) => (
          <h1 className="mb-2 text-lg font-bold text-foreground">{children}</h1>
        ),
        h2: ({ children }) => (
          <h2 className="mb-2 text-base font-bold text-foreground">{children}</h2>
        ),
        h3: ({ children }) => (
          <h3 className="mb-1 text-sm font-bold text-foreground">{children}</h3>
        ),
        blockquote: ({ children }) => (
          <blockquote className="my-2 border-l-2 border-[#F27A24] pl-3 text-subtle-taupe italic">
            {children}
          </blockquote>
        ),
        table: ({ children }) => (
          <div className="my-2 overflow-x-auto">
            <table className="w-full text-xs border-collapse">{children}</table>
          </div>
        ),
        thead: ({ children }) => (
          <thead className="border-b border-border">{children}</thead>
        ),
        th: ({ children }) => (
          <th className="px-2.5 py-1.5 text-left font-semibold text-foreground">{children}</th>
        ),
        td: ({ children }) => (
          <td className="px-2.5 py-1.5 border-t border-border text-subtle-taupe">{children}</td>
        ),
        hr: () => <hr className="my-3 border-border" />,
      }}
    >
      {content}
    </ReactMarkdown>
  );
});

function ToolCallBubble({ tc }: { tc: ToolCallInfo }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className="rounded-xl border border-border bg-card/60 text-xs font-mono cursor-pointer select-none shadow-xs"
      onClick={() => setExpanded((v) => !v)}
    >
      <div className="flex items-center gap-2 px-3 py-2 text-[#F27A24]">
        <svg
          className={cn("h-3 w-3 shrink-0 text-muted-taupe transition-transform", expanded && "rotate-90")}
          viewBox="0 0 16 16"
          fill="currentColor"
        >
          <path d="M6 3l5 5-5 5V3z" />
        </svg>
        <span className="font-semibold uppercase tracking-wider text-[10px]">tool</span>
        <span className="text-foreground font-semibold truncate">{tc.name}</span>
        {tc.duration_ms != null && (
          <span className="text-muted-taupe ml-auto shrink-0">{tc.duration_ms}ms</span>
        )}
      </div>
      {expanded && (
        <div className="border-t border-border px-3 pb-2.5 pt-1.5">
          {tc.args && Object.keys(tc.args).length > 0 && (
            <pre className="mt-1 text-subtle-taupe overflow-x-auto text-[11px]">
              {JSON.stringify(tc.args, null, 2)}
            </pre>
          )}
          {tc.result && (
            <div className="mt-1 text-muted-taupe break-all whitespace-pre-wrap text-[11px]">
              {tc.result.slice(0, 500)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StreamingIndicator({ events }: { events: StreamEvent[] }) {
  const latest = events[events.length - 1];
  if (!latest) return null;

  if (latest.type === "thinking") {
    return (
      <div className="flex items-center gap-2 text-sm text-subtle-taupe animate-pulse font-medium">
        <div className="h-2 w-2 rounded-full bg-[#F27A24] animate-pulse" />
        Thinking...
      </div>
    );
  }

  if (latest.type === "tool_call") {
    return (
      <div className="rounded-xl border border-[#F27A24]/30 bg-[#F27A24]/10 p-3 text-xs font-mono">
        <span className="text-[#F27A24] font-semibold">calling</span>{" "}
        <span className="text-foreground font-semibold">{latest.name}</span>
      </div>
    );
  }

  if (latest.type === "tool_result") {
    return (
      <div className="flex items-center gap-2 text-sm text-subtle-taupe font-medium">
        <div className="h-2 w-2 rounded-full bg-green-500" />
        {latest.name} completed
      </div>
    );
  }

  return null;
}

interface ChatWidgetProps {
  className?: string;
  chatId?: number;
  compact?: boolean;
  onConversationUpdate?: () => void;
  onMessagesChange?: (chatId: number, messages: import("@/lib/types").ChatMessage[]) => void;
  /** Show the microphone button and the "speak replies" toggle. */
  voice?: boolean;
}

export default function ChatWidget({
  className,
  chatId = 0,
  compact = false,
  onConversationUpdate,
  onMessagesChange,
  voice = false,
}: ChatWidgetProps) {
  const { messages, isStreaming, currentEvents, send, stop, clear } =
    useChat(chatId, onMessagesChange);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevMsgCount = useRef(0);
  const [availableModels, setAvailableModels] = useState<ModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [entitiesData, setEntitiesData] = useState<EntitiesResponse | null>(null);

  // --- Voice: speak into the chat (local whisper) and optionally hear replies ---
  const [speakReplies, setSpeakReplies] = useState(false);
  useEffect(() => {
    try {
      setSpeakReplies(localStorage.getItem("homebot.speakReplies") === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);
  const toggleSpeakReplies = () => {
    setSpeakReplies((v) => {
      const next = !v;
      try {
        localStorage.setItem("homebot.speakReplies", next ? "1" : "0");
      } catch {
        /* storage unavailable */
      }
      if (!next) window.speechSynthesis?.cancel();
      return next;
    });
  };
  const voiceInput = useVoiceInput((text) => {
    window.speechSynthesis?.cancel();
    send(text, selectedModel || undefined);
  });
  const wasStreaming = useRef(false);
  useEffect(() => {
    // Speak only when a reply has just finished streaming, never for restored history.
    if (voice && speakReplies && wasStreaming.current && !isStreaming && typeof window !== "undefined" && window.speechSynthesis) {
      const last = messages[messages.length - 1];
      const spoken = last?.role === "assistant" ? stripForSpeech(last.content) : "";
      if (spoken) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(spoken);
        utterance.lang = "en-US";
        window.speechSynthesis.speak(utterance);
      }
    }
    wasStreaming.current = isStreaming;
  }, [isStreaming, messages, speakReplies, voice]);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const entityLookup: EntityLookup = useCallback(
    (id: string) => {
      if (!entitiesData) return undefined;
      for (const group of Object.values(entitiesData.domains)) {
        const found = group.entities.find((e: EntityInfo) => e.entity_id === id);
        if (found) return found;
      }
      return undefined;
    },
    [entitiesData],
  );

  const refreshEntities = useCallback(() => {
    getEntities().then(setEntitiesData).catch(() => {});
  }, []);

  useEffect(() => {
    getDeepAgentModels()
      .then((data) => setAvailableModels(data.models))
      .catch(() => {});
    refreshEntities();
  }, [refreshEntities]);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, currentEvents]);

  useEffect(() => {
    if (messages.length > prevMsgCount.current && prevMsgCount.current > 0) {
      onConversationUpdate?.();
    }
    prevMsgCount.current = messages.length;
  }, [messages.length, onConversationUpdate]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    send(input, selectedModel || undefined);
    setInput("");
  };

  const handleClear = () => {
    clear();
    onConversationUpdate?.();
  };

  return (
    <div
      className={cn(
        "flex flex-col rounded-2xl border border-border bg-card shadow-xs overflow-hidden",
        compact ? "h-80" : "h-full",
        className
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 bg-card/80">
        <h3 className="text-sm font-semibold text-foreground shrink-0 font-mono">
          HomeBot (AI Assistant)
        </h3>
        {availableModels.length > 1 && (
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="min-w-0 flex-1 max-w-[220px] truncate rounded-xl border border-border bg-elevated px-2.5 py-1 text-xs font-mono text-foreground outline-none focus:border-[#F27A24] transition-colors shadow-xs"
          >
            <option value="">Default</option>
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        {voice && (
          <button
            type="button"
            onClick={toggleSpeakReplies}
            aria-pressed={speakReplies}
            title={speakReplies ? "Replies are read aloud (click to turn off)" : "Read replies aloud"}
            className={cn(
              "shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
              speakReplies
                ? "border-[#F27A24]/40 bg-[#F27A24]/10 text-[#F27A24]"
                : "border-border text-muted-taupe hover:text-foreground",
            )}
          >
            {speakReplies ? "🔊 Voice on" : "🔈 Voice off"}
          </button>
        )}
        <button
          onClick={handleClear}
          className="shrink-0 text-xs font-medium text-muted-taupe hover:text-foreground transition-colors"
        >
          Clear
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && !isStreaming && (
          <div className="flex flex-col items-center justify-center py-16 text-center space-y-2">
            <p className="text-sm font-semibold text-foreground">Welcome to HomeBot</p>
            <p className="text-xs text-subtle-taupe max-w-md">
              Ask anything — control lights, monitor energy & air quality, check your 3D printer, or trigger HomeSphere routines.
            </p>
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className="space-y-2">
            {msg.role === "user" ? (
              <div className="flex justify-end">
                <div className="max-w-[80%] rounded-2xl bg-[#F27A24] text-white px-4 py-2.5 text-sm font-medium shadow-xs leading-relaxed">
                  {msg.content}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {msg.toolCalls?.map((tc, j) => (
                  <ToolCallBubble key={j} tc={tc} />
                ))}
                {msg.images?.map((url, j) => (
                  <div key={`img-${j}`} className="max-w-[90%]">
                    <img
                      src={url}
                      alt="Camera snapshot"
                      className="rounded-xl border border-border max-h-80 w-auto shadow-xs"
                    />
                  </div>
                ))}
                {msg.uiSpec && (
                  <div className="max-w-[95%] rounded-2xl bg-card border border-border p-4 shadow-xs">
                    <GenUIRenderer
                      spec={msg.uiSpec}
                      entityLookup={entityLookup}
                      onRefresh={refreshEntities}
                    />
                  </div>
                )}
                {msg.content && (
                  <div className="max-w-[90%] rounded-2xl bg-card border border-border px-4 py-3 text-sm text-foreground shadow-xs leading-relaxed">
                    <Markdown content={msg.content} />
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {isStreaming && <StreamingIndicator events={currentEvents} />}
      </div>

      {voice && voiceInput.error && (
        <div role="alert" className="flex items-start justify-between gap-2 border-t border-red-500/20 bg-red-500/10 px-4 py-2 text-xs text-red-500">
          <span>{voiceInput.error}</span>
          <button type="button" onClick={voiceInput.clearError} aria-label="Dismiss" className="shrink-0 font-semibold">✕</button>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-border p-3 bg-card/60"
      >
        {voice && voiceInput.state === "requesting" ? (
          <>
            <div className="flex flex-1 items-center gap-3 rounded-full border border-border bg-card px-4 py-2.5 text-sm text-subtle-taupe" role="status" aria-live="polite">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#F27A24] border-t-transparent" aria-hidden="true" />
              Waiting for microphone permission…
            </div>
            <button
              type="button"
              onClick={voiceInput.cancel}
              aria-label="Cancel microphone request"
              className="shrink-0 rounded-full border border-border px-4 py-2.5 text-sm font-medium text-muted-taupe hover:text-foreground transition-all"
            >
              Cancel
            </button>
          </>
        ) : voice && voiceInput.state === "recording" ? (
          <>
            <div className="flex flex-1 items-center gap-3 rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-500" role="status" aria-live="polite">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
              <span className="font-medium">Listening…</span>
              <span className="font-mono text-xs tabular-nums">
                {Math.floor(voiceInput.elapsedMs / 60000)}:{String(Math.floor((voiceInput.elapsedMs % 60000) / 1000)).padStart(2, "0")}
              </span>
            </div>
            <button
              type="button"
              onClick={voiceInput.cancel}
              aria-label="Cancel recording"
              className="shrink-0 rounded-full border border-border px-4 py-2.5 text-sm font-medium text-muted-taupe hover:text-foreground transition-all"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={voiceInput.stop}
              aria-label="Finish recording and send"
              className="shrink-0 rounded-full bg-[#F27A24] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#e06816] transition-all shadow-xs"
            >
              Done
            </button>
          </>
        ) : voice && voiceInput.state === "transcribing" ? (
          <div className="flex flex-1 items-center gap-3 rounded-full border border-border bg-card px-4 py-2.5 text-sm text-subtle-taupe" role="status" aria-live="polite">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#F27A24] border-t-transparent" aria-hidden="true" />
            Transcribing…
          </div>
        ) : (
          <>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={voice ? "Ask HomeBot…" : "Ask HomeBot anything..."}
              disabled={isStreaming}
              aria-label="Message HomeBot"
              className="flex-1 rounded-full border border-border bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-taupe outline-none focus:border-[#F27A24] focus:ring-1 focus:ring-[#F27A24]/20 transition-all shadow-xs"
            />
            {voice && !isStreaming && (
              <button
                type="button"
                onClick={voiceInput.start}
                disabled={!voiceInput.supported}
                aria-label="Speak your message"
                title={voiceInput.supported ? "Speak" : "Voice input isn't supported in this browser"}
                className="shrink-0 rounded-full border border-border bg-card p-2.5 text-subtle-taupe hover:text-[#F27A24] hover:border-[#F27A24]/50 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="h-5 w-5" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
                </svg>
              </button>
            )}
            {isStreaming ? (
              <button
                type="button"
                onClick={stop}
                className="rounded-full bg-red-500/15 border border-red-500/20 px-5 py-2.5 text-sm font-semibold text-red-500 hover:bg-red-500/25 transition-all shrink-0"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="rounded-full bg-[#F27A24] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#e06816] disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs shrink-0"
              >
                Send
              </button>
            )}
          </>
        )}
      </form>
    </div>
  );
}
