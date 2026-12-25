"use client";

import { useState } from "react";
import { Card, CardTitle, Icon } from "@/components/ui";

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
    <Card className="flex h-full flex-col justify-between gap-1">
      <CardTitle
        href="/network"
        className="!mb-0"
        right={
          <button
            type="button"
            onClick={() => setShowUpload((v) => !v)}
            aria-label={`Showing ${activeLabel.toLowerCase()}. Show ${showUpload ? "download" : "upload"}`}
            title={showUpload ? "Show download" : "Show upload"}
            className="btn !px-0"
          >
            <Icon name="download" size={18} className={showUpload ? "rotate-180" : undefined} />
          </button>
        }
      >
        Wi-Fi
      </CardTitle>
      <div>
        <button
          type="button"
          onClick={() => setUnitMode((u) => (u === "MBs" ? "Mbps" : "MBs"))}
          title="Switch between MB/s and Mbps"
          className="flex min-h-11 items-baseline gap-1 rounded-tile text-left"
        >
          <span className="big-number">{activeSpeed}</span>
          <span className="text-base font-medium text-ink-muted">{activeUnit}</span>
        </button>
        <p className="text-[13px] text-ink-muted">{hasReading ? activeLabel : "No reading"}</p>
      </div>
    </Card>
  );
}
