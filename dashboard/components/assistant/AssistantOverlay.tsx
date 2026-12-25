"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import ChatWidget from "@/components/ChatWidget";
import { ASSISTANT_CHAT_ID, OPEN_ASSISTANT_EVENT } from "@/lib/assistant";
import { cn } from "@/lib/utils";

/**
 * Global assistant: a floating button + slide-over panel available on every page.
 * Open with the buttons, Ctrl/Cmd+J, or `openAssistant()`. (Not "/": the command palette owns that.)
 * Voice input and spoken replies come from ChatWidget's `voice` mode.
 */
export default function AssistantOverlay() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false); // keep mounted afterwards so a streaming reply survives closing
  const panelRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onChatPage = pathname === "/chat";

  const show = useCallback(() => {
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    setEverOpened(true);
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    setOpen(false);
    returnFocusRef.current?.focus?.();
  }, []);

  useEffect(() => {
    if (onChatPage) return;
    const onOpenEvent = () => show();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        e.preventDefault();
        hide();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        open ? hide() : show();
        return;
      }
    };
    window.addEventListener(OPEN_ASSISTANT_EVENT, onOpenEvent);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_ASSISTANT_EVENT, onOpenEvent);
      window.removeEventListener("keydown", onKey);
    };
  }, [onChatPage, open, show, hide]);

  // Move focus into the panel when it opens.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      panelRef.current?.querySelector<HTMLInputElement>('input[aria-label="Message HomeBot"]')?.focus();
    }, 80);
    return () => clearTimeout(t);
  }, [open]);

  if (onChatPage) return null;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={show}
          aria-label="Open HomeBot assistant"
          title="Ask HomeBot (Ctrl/⌘+J)"
          className="fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#F27A24] text-white shadow-lg shadow-[#F27A24]/30 transition-transform hover:scale-105 hover:bg-[#e06816] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F27A24] focus-visible:ring-offset-2 focus-visible:ring-offset-canvas bottom-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="h-6 w-6" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM2.25 12.76c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.076-4.076a1.526 1.526 0 0 1 1.037-.443 48.282 48.282 0 0 0 5.68-.494c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z" />
          </svg>
        </button>
      )}

      {everOpened && (
        <div className={cn("fixed inset-0 z-[60]", !open && "pointer-events-none")}>
          <div
            onClick={hide}
            aria-hidden="true"
            className={cn("absolute inset-0 bg-black/40 backdrop-blur-[1px] transition-opacity duration-200", open ? "opacity-100" : "opacity-0")}
          />
          <aside
            ref={panelRef}
            role="dialog"
            aria-modal={open}
            aria-label="HomeBot assistant"
            inert={!open}
            className={cn(
              "absolute right-0 top-0 flex h-full w-full flex-col border-l border-border bg-canvas shadow-2xl transition-transform duration-200 ease-out sm:w-[460px]",
              "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
              open ? "translate-x-0" : "translate-x-full",
            )}
          >
            <div className="flex items-center justify-between px-4 pt-3 pb-1">
              <span className="text-xs text-muted-taupe">
                <kbd className="rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> to close
              </span>
              <button
                type="button"
                onClick={hide}
                aria-label="Close assistant"
                className="rounded-full p-1.5 text-muted-taupe transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F27A24]"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-5 w-5" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="min-h-0 flex-1 px-3 pb-3">
              <ChatWidget chatId={ASSISTANT_CHAT_ID} voice className="h-full" />
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
