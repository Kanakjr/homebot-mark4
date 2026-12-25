"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/** A small window under a button. Closes on a click elsewhere, or Escape. */
export function Popover({ button, children, className, right }: { button: (open: () => void, on: boolean) => ReactNode; children: (close: () => void) => ReactNode; className?: string; right?: boolean }) {
  const [on, setOn] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOn(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOn(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [on]);
  return (
    <div ref={box} className="relative min-w-0">
      {button(() => setOn(!on), on)}
      {on && <div className={cn("popover appear absolute top-full z-40 mt-2 w-[300px] max-w-[calc(100vw-60px)] p-[18px] text-ink", right ? "right-0" : "left-0", className)}>{children(() => setOn(false))}</div>}
    </div>
  );
}

/** A card over the page. Keeps the keyboard inside, and gives it back afterwards. */
export function Modal({ label, onClose, className, children }: { label: string; onClose: () => void; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => setReady(true), []);
  useEffect(() => {
    if (!ready) return;
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close.current();
      if (e.key !== "Tab" || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input, select, [tabindex='0']")];
      const at = all.indexOf(document.activeElement as HTMLElement);
      if (all.length && (e.shiftKey ? at <= 0 : at === all.length - 1 || at < 0)) {
        e.preventDefault();
        all[e.shiftKey ? all.length - 1 : 0].focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      before?.focus?.();
    };
  }, [ready]);
  if (!ready) return null;
  return createPortal(
    <div className="appear fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3 min-[700px]:p-7" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={cn("scrollbar-hide max-h-full overflow-y-auto rounded-[32px] text-ink shadow-[0_20px_60px_rgba(0,0,0,.4)] outline-none", className)}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
