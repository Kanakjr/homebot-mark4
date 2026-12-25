"use client";

import { useCallback, useState } from "react";
import { usePathname } from "next/navigation";
import TopHeaderBar from "./TopHeaderBar";
import Sidebar from "./Sidebar";
import { cn } from "@/lib/utils";
import { missingFrom } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import AssistantOverlay from "./assistant/AssistantOverlay";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMobile = useCallback(() => setMobileOpen(false), []);

  const missing = missingFrom(useHome().home, usePathname());

  const pathname = usePathname();

  return (
    <div className="flex h-screen h-[100dvh] overflow-hidden bg-backdrop text-foreground pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <Sidebar mobileOpen={mobileOpen} onCloseMobile={closeMobile} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopHeaderBar onToggleMobileMenu={() => setMobileOpen((v) => !v)} />
        {/* The floating ask button sits over the bottom right, so pages scroll a little past it. */}
        <main className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto px-3 pt-1 sm:px-5 lg:px-6", pathname === "/chat" ? "pb-3" : "pb-24")}>
          {missing ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
              <h1 className="card-title">{missing}</h1>
              <p className="text-[15px] text-ink-muted">This page fills in once the device is part of HomeBot&apos;s settings.</p>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
      <AssistantOverlay />
    </div>
  );
}
