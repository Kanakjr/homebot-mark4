"use client";

import { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

interface WifiStatusCardProps {
  downSpeedKbps?: number;
  upSpeedKbps?: number;
}

export default function WifiStatusCard({
  downSpeedKbps,
  upSpeedKbps,
}: WifiStatusCardProps) {
  const [showUpload, setShowUpload] = useState(false);
  const [unitMode, setUnitMode] = useState<"MBs" | "Mbps">("MBs");

  const speedKbps = showUpload ? upSpeedKbps : downSpeedKbps;
  const hasReading = speedKbps !== undefined;
  const activeSpeed = !hasReading
    ? "—"
    : unitMode === "MBs"
      ? (speedKbps / 1024).toFixed(1)
      : ((speedKbps * 8) / 1000).toFixed(1);
  const activeUnit = unitMode === "MBs" ? "MB/s" : "Mbps";
  const activeLabel = showUpload ? "Upload" : "Download";

  return (
    <Link
      href="/network"
      className="w-full h-full min-h-[170px] relative rounded-[28px] bg-card border border-border p-5 flex flex-col justify-between overflow-hidden shadow-lg group hover:border-foreground/20 transition-all"
    >
      {/* Header */}
      <div className="flex items-center justify-between z-10">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-elevated flex items-center justify-center text-subtle-taupe group-hover:text-foreground transition-colors">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8.288 15.038a5.25 5.25 0 0 1 7.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 0 1 1.06 0Z" />
            </svg>
          </div>
          <div>
            <h3 className="text-[15px] font-medium text-foreground leading-tight">Wi-Fi</h3>
            <p className="text-xs text-muted-taupe leading-tight mt-0.5">Home network</p>
          </div>
        </div>

        {/* Quick Down/Up switcher badge */}
        <button
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setShowUpload((v) => !v);
          }}
          className="px-2 py-0.5 rounded-full bg-elevated text-[10px] font-mono text-muted-taupe hover:text-foreground transition-colors"
          title="Click to toggle upload/download"
        >
          {showUpload ? "↑ UP" : "↓ DN"}
        </button>
      </div>

      {/* Bottom-Left Readout */}
      <div
        className="z-10 cursor-pointer"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setUnitMode((u) => (u === "MBs" ? "Mbps" : "MBs"));
        }}
        title="Click to toggle between MB/s and Mbps"
      >
        <div className="flex items-baseline gap-1">
          <span className="text-[34px] font-normal tracking-tight text-foreground leading-none font-sans">
            {activeSpeed}
          </span>
          <span className="text-xs text-muted-taupe font-mono font-medium hover:text-foreground">
            {activeUnit}
          </span>
        </div>
        <p className="text-[11px] text-muted-taupe mt-1 flex items-center gap-1.5">
          <span className={cn("w-1.5 h-1.5 rounded-full", hasReading ? "bg-emerald-500 animate-pulse" : "bg-neutral-500")} />
          <span>{hasReading ? activeLabel : "No reading"}</span>
        </p>
      </div>

      {/* Bottom-Right Visual: Angled 3D Router Illustration */}
      <div className="w-32 h-24 absolute -bottom-1 -right-1 pointer-events-none select-none opacity-85 group-hover:scale-105 group-hover:opacity-100 transition-all">
        <svg viewBox="0 0 120 90" fill="none" className="w-full h-full">
          <defs>
            <linearGradient id="routerBody" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#3A3028" />
              <stop offset="50%" stopColor="#251D17" />
              <stop offset="100%" stopColor="#19130F" />
            </linearGradient>
            <linearGradient id="routerTop" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#4A3F35" />
              <stop offset="100%" stopColor="#2A211B" />
            </linearGradient>
            <linearGradient id="antennaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#5A4E44" />
              <stop offset="100%" stopColor="#251D17" />
            </linearGradient>
            <radialGradient id="ledGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#F27A24" stopOpacity="1" />
              <stop offset="100%" stopColor="#F27A24" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Antennas */}
          <line x1="45" y1="36" x2="35" y2="10" stroke="url(#antennaGrad)" strokeWidth="3" strokeLinecap="round" />
          <line x1="68" y1="32" x2="68" y2="4" stroke="url(#antennaGrad)" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="90" y1="35" x2="100" y2="11" stroke="url(#antennaGrad)" strokeWidth="3" strokeLinecap="round" />

          {/* Base Shadow */}
          <ellipse cx="68" cy="74" rx="38" ry="10" fill="#0E0A07" opacity="0.4" className="dark:opacity-80" />

          {/* Router Chassis (Isometric cylinder/box) */}
          {/* Bottom curve */}
          <path d="M 32 52 L 32 64 C 32 72 104 72 104 64 L 104 52 Z" fill="url(#routerBody)" />
          {/* Top cylinder facet */}
          <ellipse cx="68" cy="52" rx="36" ry="12" fill="url(#routerTop)" stroke="rgba(255,255,255,0.12)" strokeWidth="0.8" />
          {/* Inner ring */}
          <ellipse cx="68" cy="52" rx="24" ry="7" fill="#1E1712" stroke="rgba(255,255,255,0.06)" strokeWidth="0.5" />

          {/* Glowing Status LED Ring */}
          <ellipse cx="68" cy="52" rx="10" ry="3" fill="none" stroke="#F27A24" strokeWidth="1.5" />
          <circle cx="68" cy="52" r="6" fill="url(#ledGlow)" opacity="0.6" />
        </svg>
      </div>
    </Link>
  );
}
