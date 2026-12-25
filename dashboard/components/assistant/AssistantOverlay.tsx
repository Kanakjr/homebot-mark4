"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import ChatWidget from "@/components/ChatWidget";
import { ASSISTANT_CHAT_ID, OPEN_ASSISTANT_EVENT } from "@/lib/assistant";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/Icon";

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
          className="fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-grad-selection text-white shadow-pop bottom-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          <Icon name="chat" size={24} />
        </button>
      )}

      {everOpened && (
        <div className={cn("fixed inset-0 z-[60]", !open && "pointer-events-none")}>
          <div
            onClick={hide}
            aria-hidden="true"
            className={cn("absolute inset-0 bg-black/45 transition-opacity duration-200", open ? "opacity-100" : "opacity-0")}
          />
          <aside
            ref={panelRef}
            role="dialog"
            aria-modal={open}
            aria-label="HomeBot assistant"
            inert={!open}
            className={cn(
              "absolute right-0 top-0 flex h-full w-full flex-col bg-canvas transition-transform duration-200 ease-out sm:w-[460px]",
              "pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
              open ? "translate-x-0 shadow-pop" : "translate-x-full",
            )}
          >
            <div className="flex items-center justify-between px-4 pt-2 pb-1">
              <span className="text-[13px] text-ink-muted">Esc to close</span>
              <button type="button" onClick={hide} aria-label="Close assistant" className="btn-quiet !p-0">
                <Icon name="close" />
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
