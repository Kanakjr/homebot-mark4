"use client";

import { useState, useEffect } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export default function PwaRegister() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallBanner, setShowInstallBanner] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    // 1. Check if already installed / standalone
    const isStandaloneMode =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;

    setIsStandalone(isStandaloneMode);

    // 2. Register Service Worker in production/client
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("/sw.js")
          .then((reg) => {
            console.log("[PWA] Service Worker registered successfully, scope:", reg.scope);

            // Check for updates
            reg.onupdatefound = () => {
              const installingWorker = reg.installing;
              if (installingWorker) {
                installingWorker.onstatechange = () => {
                  if (installingWorker.state === "installed") {
                    if (navigator.serviceWorker.controller) {
                      console.log("[PWA] New content available; please refresh.");
                    } else {
                      console.log("[PWA] Content is cached for offline use.");
                    }
                  }
                };
              }
            };
          })
          .catch((err) => {
            console.warn("[PWA] Service Worker registration failed:", err);
          });
      });
    }

    if (isStandaloneMode) {
      return;
    }

    // Check if dismissed recently
    const dismissedAt = localStorage.getItem("homebot_pwa_dismissed");
    if (dismissedAt) {
      const daysSinceDismissal = (Date.now() - parseInt(dismissedAt, 10)) / (1000 * 60 * 60 * 24);
      if (daysSinceDismissal < 3) {
        return; // Don't show if dismissed within 3 days
      }
    }

    // 3. Android / Chrome beforeinstallprompt
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setShowInstallBanner(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    // 4. iOS Safari Detection
    const userAgent = window.navigator.userAgent.toLowerCase();
    const isAppleDevice = /iphone|ipad|ipod/.test(userAgent);
    const isSafari =
      userAgent.includes("safari") &&
      !userAgent.includes("crios") &&
      !userAgent.includes("fxios");

    if (isAppleDevice && isSafari && !isStandaloneMode) {
      setIsIOS(true);
      setShowInstallBanner(true);
    }

    // 5. Explicit trigger event from Sidebar or Settings
    const handleManualTrigger = () => {
      setShowInstallBanner(true);
    };

    window.addEventListener("homebot:open-pwa-install", handleManualTrigger);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("homebot:open-pwa-install", handleManualTrigger);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    // Show prompt
    await deferredPrompt.prompt();

    // Wait for user choice
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      console.log("[PWA] User accepted the install prompt");
    } else {
      console.log("[PWA] User dismissed the install prompt");
    }

    setDeferredPrompt(null);
    setShowInstallBanner(false);
  };

  const handleDismiss = () => {
    localStorage.setItem("homebot_pwa_dismissed", Date.now().toString());
    setShowInstallBanner(false);
  };

  if (!showInstallBanner || isStandalone) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="App installation banner"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-6 sm:max-w-md z-50 animate-in fade-in slide-in-from-bottom-5 duration-300 pointer-events-auto"
    >
      <div className="bg-[#140E0A]/95 backdrop-blur-md border border-[#F27A24]/40 rounded-2xl p-4 shadow-2xl flex items-center justify-between gap-3 text-foreground">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#F27A24] to-[#FFD700] p-0.5 shrink-0 shadow-md">
            <div className="w-full h-full bg-[#0A0A0A] rounded-[10px] flex items-center justify-center">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="#FFD700">
                <path d="M12 2L14.39 9.61L22 12L14.39 14.39L12 22L9.61 14.39L2 12L9.61 9.61L12 2Z" />
              </svg>
            </div>
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-sm font-semibold text-foreground tracking-tight flex items-center gap-1.5">
              Install HomeBot
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F27A24]/20 text-[#FFD700] font-mono">
                PWA
              </span>
            </span>
            <span className="text-xs text-muted-taupe truncate">
              {isIOS
                ? "Tap Share ⎋ then 'Add to Home Screen' ➕"
                : "Add to home screen for native speed & fullscreen"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isIOS && deferredPrompt && (
            <button
              onClick={handleInstallClick}
              className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#F27A24] to-[#FFD700] text-black font-semibold text-xs shadow-md hover:brightness-110 active:scale-95 transition-all"
            >
              Install
            </button>
          )}
          <button
            onClick={handleDismiss}
            aria-label="Dismiss banner"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-taupe hover:text-foreground hover:bg-white/5 transition-colors"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
