"use client";

import { useState, useCallback, useEffect } from "react";
import ChatWidget from "@/components/ChatWidget";
import { Icon } from "@/components/ui";
import {
  useChatSessions,
  type ChatSession,
} from "@/lib/hooks/useChatSessions";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useModelName } from "@/lib/hooks/useModelName";
import { withModel } from "@/lib/model-name";

function formatTime(ts: number): string {
  const now = Date.now();
  const diffMin = Math.floor((now - ts) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function HistoryPanel({
  sessions,
  activeChatId,
  onSelect,
  onNew,
  onDelete,
}: {
  sessions: ChatSession[];
  activeChatId: number;
  onSelect: (id: number) => void;
  onNew: () => void;
  onDelete: (id: number) => void;
}) {
  return (
    <div className="card flex h-full flex-col !p-3 max-lg:!rounded-l-none">
      <div className="mb-2 flex items-center justify-between gap-2 pl-2">
        <h2 className="card-title">History</h2>
        <button type="button" onClick={onNew} className="btn !px-4">
          <Icon name="plus" size={16} />
          New
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {sessions.length === 0 ? (
          <p className="px-2 py-6 text-center text-[13px] text-ink-muted">No conversations yet.</p>
        ) : (
          <ul className="space-y-1">
            {sessions.map((s) => (
              <li key={s.id} className={cn("group flex items-center gap-1 rounded-tile", s.id === activeChatId && "bg-track")}>
                <button
                  type="button"
                  onClick={() => onSelect(s.id)}
                  aria-current={s.id === activeChatId ? "true" : undefined}
                  className="min-h-11 min-w-0 flex-1 rounded-tile px-3 py-2 text-left"
                >
                  <span className={cn("block truncate text-[15px]", s.id === activeChatId && "font-semibold")}>{s.title}</span>
                  <span className="block text-[13px] text-ink-muted">
                    {formatTime(s.updatedAt)}
                    {s.messageCount > 0 && ` · ${s.messageCount} messages`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(s.id)}
                  className="btn-quiet shrink-0 !p-0 lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100"
                  aria-label={`Delete conversation ${s.title}`}
                  title="Delete"
                >
                  <Icon name="trash" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function ChatPage() {
  const { sessions, createSession, updateSession, deleteSession } =
    useChatSessions();
  const modelName = useModelName();
  const [chatId, setChatId] = useState(0);
  // Wide screens show the history beside the chat; below 1024px it is a drawer that starts closed.
  const [panelOpen, setPanelOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  useEffect(() => {
    if (chatId !== 0) return;
    if (sessions.length > 0) {
      setChatId(sessions[0].id);
    }
  }, [sessions, chatId]);

  const handleNewChat = useCallback(() => {
    const id = createSession();
    setChatId(id);
  }, [createSession]);

  const handleSelect = useCallback((id: number) => {
    setChatId(id);
  }, []);

  const handleDelete = useCallback(
    (id: number) => {
      deleteSession(id);
      if (id === chatId) {
        const remaining = sessions.filter((s) => s.id !== id);
        setChatId(remaining.length > 0 ? remaining[0].id : 0);
      }
    },
    [chatId, deleteSession, sessions],
  );

  const handleMessagesChange = useCallback(
    (cid: number, messages: ChatMessage[]) => {
      updateSession(cid, messages);
    },
    [updateSession],
  );

  const history = (
    <HistoryPanel
      sessions={sessions}
      activeChatId={chatId}
      onSelect={(id) => {
        handleSelect(id);
        setDrawerOpen(false);
      }}
      onNew={() => {
        handleNewChat();
        setDrawerOpen(false);
      }}
      onDelete={handleDelete}
    />
  );

  return (
    <div className="flex h-full min-h-0 gap-4">
      {panelOpen && <aside className="hidden w-72 shrink-0 lg:block">{history}</aside>}

      {drawerOpen && (
        <div className="lg:hidden">
          <div className="fixed inset-0 z-40 bg-black/50" onClick={() => setDrawerOpen(false)} />
          <aside className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw]">{history}</aside>
        </div>
      )}

      <div className="mx-auto flex min-h-0 min-w-0 max-w-3xl flex-1 flex-col">
        <header className="mb-2 flex items-center gap-2">
          <button type="button" onClick={() => setDrawerOpen(true)} className="btn-quiet !p-0 lg:hidden" aria-label="Show history" aria-expanded={drawerOpen}>
            <Icon name="routine" />
          </button>
          <button type="button" onClick={() => setPanelOpen((v) => !v)} className="btn-quiet !p-0 max-lg:hidden" aria-label="Toggle history" aria-expanded={panelOpen}>
            <Icon name="routine" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="page-title">Chat</h1>
            <p className="truncate text-[13px] text-ink-muted">{withModel("Ask about your home", modelName)}</p>
          </div>
          <button type="button" onClick={handleNewChat} className="btn shrink-0">
            New chat
          </button>
        </header>

        {/* Here the chat sits plain on the page: no card, replies without a bubble, a rounded input at the bottom. */}
        <ChatWidget
          voice
          className={cn(
            "min-h-0 flex-1 !rounded-none !border-0 !bg-transparent !bg-none !shadow-none",
            "[&>div:first-child]:!border-0 [&>div:first-child]:!px-0 [&>div:first-child>h3]:hidden",
            "[&>div:nth-child(2)]:!px-1",
            "[&_.bg-track.py-3]:!max-w-full [&_.bg-track.py-3]:!bg-transparent [&_.bg-track.py-3]:!px-0",
            "[&_[class*='95'].border]:!max-w-full [&_[class*='95'].border]:!rounded-card [&_[class*='95'].border]:bg-card [&_[class*='95'].border]:shadow-soft",
            "[&>form]:!rounded-full [&>form]:!border-0 [&>form]:bg-card [&>form]:!p-1.5 [&>form]:shadow-soft [&>form]:mx-1 [&>form]:mb-1",
          )}
          chatId={chatId}
          onMessagesChange={handleMessagesChange}
        />
      </div>
    </div>
  );
}
