"use client";

import { useEntities } from "@/lib/hooks/useEntities";
import { useStateBus } from "@/lib/hooks/use-state-bus";
import PresenceBar from "@/components/PresenceBar";
import NeedsAttentionCard from "@/components/homesphere/NeedsAttentionCard";
import QuickScenesBar from "@/components/homesphere/QuickScenesBar";
import { HomeSphereBentoGrid } from "@/components/homesphere";

export default function DashboardPage() {
  const { data: entitiesData, refresh } = useEntities(30_000);
  const { entities: liveEntities } = useStateBus();

  return (
    <div className="w-full space-y-4 max-w-[1600px] 2xl:max-w-[1800px] mx-auto">
      {/* Top Presence & Quick Status Pills */}
      <div className="px-1 pt-1 pb-0.5">
        <PresenceBar entitiesData={entitiesData} liveEntities={liveEntities} onRefresh={refresh} />
      </div>

      {/* Home check: what needs attention, or one line saying all is well */}
      <div className="px-1 empty:hidden">
        <NeedsAttentionCard />
      </div>

      {/* Quick 1-Tap Orchestration Scenes Bar */}
      <div className="px-1">
        <QuickScenesBar onRefresh={refresh} />
      </div>

      {/* Primary HomeSphere Connected Living Bento Grid */}
      <HomeSphereBentoGrid />
    </div>
  );
}
