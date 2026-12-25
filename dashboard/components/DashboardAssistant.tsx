"use client";

import { Icon } from "@/components/ui/Icon";
import { useState, useRef, useEffect, useCallback } from "react";
import { editDashboard } from "@/lib/api";
import type { DashboardConfig } from "@/lib/types";
import { cn } from "@/lib/utils";

interface AssistantMessage {
  role: "user" | "assistant";
  text: string;
}

interface DashboardAssistantProps {
  onConfigUpdate: (config: DashboardConfig) => void;
}

const STORAGE_KEY = "dashboard-assistant-open";

export default function DashboardAssistant({ onConfigUpdate }: DashboardAssistantProps) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      role: "assistant",
      text: "Hi! I can customize your dashboard. Try something like \"add a camera widget\" or \"remove the weather card\".",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "true") setOpen(true);
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, String(open));
  }, [open]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || loading) return;

    setInput("");
    setMessages((prev) => [...prev, { role: "user", text }]);
    setLoading(true);

    try {
      const result = await editDashboard(text);
      onConfigUpdate(result.config);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: result.message },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: `Error: ${(err as Error).message}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }, [input, loading, onConfigUpdate]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <>
      {/* Floating trigger button */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-4 right-4 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-grad-selection text-white shadow-pop sm:bottom-6 sm:right-6"
          aria-label="Open dashboard assistant"
        >
          <Icon name="edit" />
        </button>
      )}

      {/* Panel */}
      {open && (
        <div className="fixed inset-x-0 bottom-0 z-50 flex flex-col border-t border-border bg-card shadow-pop sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[380px] sm:rounded-2xl sm:border">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 rounded-full bg-tint" />
              <h4 className="card-title">
                Dashboard editor
              </h4>
            </div>
            <button
              onClick={() => setOpen(false)}
              className="btn-quiet !p-0"
              aria-label="Close"
            >
            <Icon name="close" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3" style={{ maxHeight: 340 }}>
            {messages.map((msg, i) => (
              <div
                key={i}
                className={cn(
                  "text-sm leading-relaxed",
                  msg.role === "user"
                    ? "text-ink ml-6 text-right"
                    : "text-ink-muted mr-6",
                )}
              >
                {msg.role === "assistant" && (
                  <span className="mr-1 text-[13px] font-semibold text-tint">
                    AI
                  </span>
                )}
                {msg.text}
              </div>
            ))}
            {loading && (
              <div className="text-[13px] text-ink-muted">
                Thinking…
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="border-t border-border px-3 py-3">
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={loading}
                placeholder="Describe dashboard changes..."
                className="min-h-11 min-w-0 flex-1 rounded-tile bg-track px-3.5 text-[15px] text-ink placeholder:text-ink-muted"
              />
              <button
                onClick={handleSend}
                disabled={loading || !input.trim()}
                className="btn-main shrink-0"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
