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
    <div className="mx-auto w-full max-w-[1600px] space-y-4 pt-1 2xl:max-w-[1800px]">
      {/* The app's Home has no heading on screen; this one is for screen readers. */}
      <h1 className="sr-only">Home</h1>

      {/* Who is home, the door, plugs and lights */}
      <PresenceBar entitiesData={entitiesData} liveEntities={liveEntities} onRefresh={refresh} />

      {/* Home check: what needs you, or one line saying all is well */}
      <div className="empty:hidden">
        <NeedsAttentionCard />
      </div>

      <QuickScenesBar onRefresh={refresh} />

      <HomeSphereBentoGrid />
    </div>
  );
}
