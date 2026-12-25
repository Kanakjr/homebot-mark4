"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import TopHeaderBar from "./TopHeaderBar";
import Sidebar from "./Sidebar";
import { missingFrom } from "@/lib/home";
import { useHome } from "@/lib/hooks/useHome";
import AssistantOverlay from "./assistant/AssistantOverlay";

export default function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const missing = missingFrom(useHome().home, usePathname());

  return (
    <div className="flex flex-col h-screen h-[100dvh] bg-canvas text-foreground overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <TopHeaderBar onToggleMobileMenu={() => setMobileOpen((v) => !v)} />
      <div className="flex flex-1 overflow-hidden relative items-center">
        <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        <main className="flex-1 h-full overflow-y-auto px-3 sm:px-5 lg:px-6 py-4">
          {missing ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
              <h1 className="text-lg font-semibold text-foreground">{missing}</h1>
              <p className="text-sm text-subtle-taupe">This page fills in once the device is part of HomeBot&apos;s settings.</p>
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
