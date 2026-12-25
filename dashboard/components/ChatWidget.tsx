"use client";

import { useState, useRef, useEffect, memo, useMemo, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/Icon";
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
              <pre className="my-2 overflow-x-auto rounded-tile bg-track p-3 text-[13px]">
                <code className="text-foreground font-mono">{children}</code>
              </pre>
            );
          }
          return (
            <code
              className="rounded-md bg-track px-1.5 py-0.5 text-[13px] text-ink font-mono"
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
            className="text-tint underline underline-offset-2 font-medium"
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
          <blockquote className="my-2 border-l-2 border-tint pl-3 text-subtle-taupe italic">
            {children}
          </blockquote>
        ),
        table: ({ children }) => (
          <div className="my-2 overflow-x-auto">
            <table className="w-full text-[13px] border-collapse">{children}</table>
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
    <div className="rounded-tile bg-track text-[13px]">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className="flex min-h-11 w-full items-center gap-2 px-3 text-left">
        <Icon name="chevron" size={14} className={cn("text-ink-muted transition-transform", expanded && "rotate-90")} />
        <span className="text-ink-muted">Used</span>
        <span className="truncate font-mono font-semibold text-ink">{tc.name}</span>
        {tc.duration_ms != null && (
          <span className="ml-auto shrink-0 tabular-nums text-ink-muted">{tc.duration_ms} ms</span>
        )}
      </button>
      {expanded && (
        <div className="border-t border-border px-3 pb-2.5 pt-1.5">
          {tc.args && Object.keys(tc.args).length > 0 && (
            <pre className="mt-1 text-subtle-taupe overflow-x-auto text-[13px]">
              {JSON.stringify(tc.args, null, 2)}
            </pre>
          )}
          {tc.result && (
            <div className="mt-1 font-mono text-muted-taupe break-all whitespace-pre-wrap text-[13px]">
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
      <div className="flex items-center gap-2 text-[15px] text-ink-muted animate-pulse">
        <span className="h-2 w-2 rounded-full bg-tint" />
        Thinking…
      </div>
    );
  }

  if (latest.type === "tool_call") {
    return (
      <div className="rounded-tile bg-track p-3 text-[13px] text-ink-muted">
        Calling <span className="font-mono font-semibold text-ink">{latest.name}</span>
      </div>
    );
  }

  if (latest.type === "tool_result") {
    return (
      <div className="flex items-center gap-2 text-[15px] text-ink-muted">
        <Icon name="check" size={16} className="text-ok" />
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
        "card flex flex-col overflow-hidden !p-0",
        compact ? "h-80" : "h-full",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h3 className="card-title shrink-0">HomeBot</h3>
        {availableModels.length > 1 && (
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            aria-label="Model"
            className="min-h-11 min-w-0 flex-1 max-w-[220px] truncate rounded-tile bg-track px-3 text-[13px] text-ink"
          >
            <option value="">Default</option>
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <div className="ml-auto flex items-center gap-1">
          {voice && (
            <button
              type="button"
              onClick={toggleSpeakReplies}
              aria-pressed={speakReplies}
              aria-label="Read replies aloud"
              title={speakReplies ? "Replies are read aloud (click to turn off)" : "Read replies aloud"}
              className={cn("btn-quiet !px-3", speakReplies && "!bg-track !text-ink")}
            >
              <Icon name="speaker" className={speakReplies ? "text-tint" : undefined} />
              <span className="text-[13px]">{speakReplies ? "Voice on" : "Voice off"}</span>
            </button>
          )}
          <button type="button" onClick={handleClear} className="btn-quiet !px-3 !text-[13px]">
            Clear
          </button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && !isStreaming && (
          <div className="flex flex-col items-center justify-center py-16 text-center space-y-2">
            <p className="card-title">Ask HomeBot</p>
            <p className="text-[15px] text-ink-muted max-w-md">
              Control lights, check power and air, look at the printer or run a routine.
            </p>
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className="space-y-2">
            {msg.role === "user" ? (
              <div className="flex justify-end">
                <div className="max-w-[80%] rounded-[20px] bg-grad-selection px-4 py-2.5 text-[15px] leading-relaxed text-white [overflow-wrap:anywhere]">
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
                      className="rounded-tile max-h-80 w-auto"
                    />
                  </div>
                ))}
                {msg.uiSpec && (
                  <div className="max-w-[95%] rounded-[20px] border border-border p-4">
                    <GenUIRenderer
                      spec={msg.uiSpec}
                      entityLookup={entityLookup}
                      onRefresh={refreshEntities}
                    />
                  </div>
                )}
                {msg.content && (
                  <div className="max-w-[90%] rounded-[20px] bg-track px-4 py-3 text-[15px] leading-relaxed text-ink [overflow-wrap:anywhere]">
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
        <div role="alert" className="flex items-center justify-between gap-2 border-t border-border bg-danger/10 px-4 py-1 text-[13px] text-danger">
          <span>{voiceInput.error}</span>
          <button type="button" onClick={voiceInput.clearError} aria-label="Dismiss" className="flex h-11 w-11 shrink-0 items-center justify-center">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-border p-3">
        {voice && voiceInput.state === "requesting" ? (
          <>
            <div className="flex min-h-11 flex-1 items-center gap-3 rounded-full bg-track px-4 text-[15px] text-ink-muted" role="status" aria-live="polite">
              <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-tint border-t-transparent" aria-hidden="true" />
              Waiting for microphone permission…
            </div>
            <button type="button" onClick={voiceInput.cancel} aria-label="Cancel microphone request" className="btn shrink-0">
              Cancel
            </button>
          </>
        ) : voice && voiceInput.state === "recording" ? (
          <>
            <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-full bg-danger/10 px-4 text-[15px] text-danger" role="status" aria-live="polite">
              <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-danger" aria-hidden="true" />
              <span className="font-medium">Listening…</span>
              <span className="text-[13px] tabular-nums">
                {Math.floor(voiceInput.elapsedMs / 60000)}:{String(Math.floor((voiceInput.elapsedMs % 60000) / 1000)).padStart(2, "0")}
              </span>
            </div>
            <button type="button" onClick={voiceInput.cancel} aria-label="Cancel recording" className="btn shrink-0">
              Cancel
            </button>
            <button type="button" onClick={voiceInput.stop} aria-label="Finish recording and send" className="btn-main shrink-0">
              Done
            </button>
          </>
        ) : voice && voiceInput.state === "transcribing" ? (
          <div className="flex min-h-11 flex-1 items-center gap-3 rounded-full bg-track px-4 text-[15px] text-ink-muted" role="status" aria-live="polite">
            <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-tint border-t-transparent" aria-hidden="true" />
            Transcribing…
          </div>
        ) : (
          <>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask HomeBot"
              disabled={isStreaming}
              aria-label="Message HomeBot"
              className="min-h-11 min-w-0 flex-1 rounded-full bg-track px-4 text-[15px] text-ink placeholder:text-ink-muted"
            />
            {voice && !isStreaming && (
              <button
                type="button"
                onClick={voiceInput.start}
                disabled={!voiceInput.supported}
                aria-label="Speak your message"
                title={voiceInput.supported === false ? "Voice input isn't supported in this browser" : "Speak"}
                className="btn shrink-0 !p-0"
              >
                <Icon name="mic" />
              </button>
            )}
            {isStreaming ? (
              <button type="button" onClick={stop} className="btn shrink-0 !text-danger">
                Stop
              </button>
            ) : (
              <button type="submit" disabled={!input.trim()} className="btn-main shrink-0">
                Send
              </button>
            )}
          </>
        )}
      </form>
    </div>
  );
}
