"use client";

import { useState, useEffect } from "react";
import { Icon } from "@/components/ui/Icon";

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
      const register = () => {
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
      };
      // The page has often finished loading by now, and then "load" never comes again.
      if (document.readyState === "complete") register();
      else window.addEventListener("load", register, { once: true });
    }

    if (isStandaloneMode) {
      return;
    }

    // Dismissed in the last 3 days: don't open the banner by itself. The listeners below still run, so
    // "Install app" in the menu keeps working.
    const dismissedAt = localStorage.getItem("homebot_pwa_dismissed");
    const recentlyDismissed = !!dismissedAt && (Date.now() - parseInt(dismissedAt, 10)) / (1000 * 60 * 60 * 24) < 3;

    // 3. Android / Chrome beforeinstallprompt
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      if (!recentlyDismissed) setShowInstallBanner(true);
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
      if (!recentlyDismissed) setShowInstallBanner(true);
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
      <div className="card flex items-center justify-between gap-3 !p-3 !shadow-pop">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-tile bg-grad-selection text-white">
            <Icon name="phone" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="text-[15px] font-semibold">Install HomeBot</span>
            <span className="text-[13px] text-ink-muted">
              {isIOS ? "Tap Share, then Add to Home Screen" : "Add it to your home screen for full screen"}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!isIOS && deferredPrompt && (
            <button type="button" onClick={handleInstallClick} className="btn-main">
              Install
            </button>
          )}
          <button type="button" onClick={handleDismiss} aria-label="Dismiss banner" className="btn-quiet !p-0">
            <Icon name="close" />
          </button>
        </div>
      </div>
    </div>
  );
}
