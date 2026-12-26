"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";
import { Spinner } from "@/components/kit";
import { ASSISTANT_CHAT_ID, OPEN_ASSISTANT_EVENT } from "@/lib/assistant";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/Icon";

// The chat brings markdown and the answer cards with it, so no page waits for them.
const loadChat = () => import("@/components/ChatWidget");
const ChatWidget = dynamic(loadChat, { ssr: false, loading: () => <Spinner /> });

/**
 * Global assistant: a slide-over panel available on every page.
 * Open with Talk in the sidebar, Ctrl/Cmd+J, or `openAssistant()`.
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

  // Fetched once the page has settled, so Talk still opens at once.
  useEffect(() => {
    const t = setTimeout(() => void loadChat().catch(() => {}), 1500);
    return () => clearTimeout(t);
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
    let tries = 0;
    let t = setTimeout(function focus() {
      const box = panelRef.current?.querySelector<HTMLInputElement>('input[aria-label="Message HomeBot"]');
      if (box) box.focus();
      else if (tries++ < 50) t = setTimeout(focus, 80); // the chat may still be on its way
    }, 80);
    return () => clearTimeout(t);
  }, [open]);

  if (onChatPage) return null;

  return (
    <>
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
