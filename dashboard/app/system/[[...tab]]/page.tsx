"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageTitle } from "@/components/kit";
import { CostsTab } from "@/components/system/Costs";
import { DevicesTab } from "@/components/system/Devices";
import { InsightsTab } from "@/components/system/Insights";
import { NetworkTab } from "@/components/system/Network";
import { ServerTab } from "@/components/system/Server";
import { Segmented } from "@/components/ui";

const TABS = [{ value: "devices", label: "Devices" }, { value: "server", label: "Server" }, { value: "network", label: "Network" }, { value: "insights", label: "Insights" }] as const;
type Tab = (typeof TABS)[number]["value"];

/** Everything behind the home: its devices, the server, the network, and what the days were like. */
export default function SystemPage() {
  const at = (useParams().tab as string[] | undefined)?.[0] ?? "devices";
  const router = useRouter();
  const costs = at === "costs";
  const tab = costs ? "insights" : TABS.find((t) => t.value === at)?.value;
  useEffect(() => { if (!tab) router.replace("/system"); }, [tab, router]);
  return (
    <div className="flex min-h-full flex-col gap-3.5">
      <PageTitle right={<Segmented className="w-full min-[700px]:w-[440px]" label="Part of the system" value={tab ?? "devices"} onChange={(t: Tab) => router.push(t === "devices" ? "/system" : `/system/${t}`)} options={TABS} />}>System</PageTitle>
      {costs ? <CostsTab /> : tab === "server" ? <ServerTab /> : tab === "network" ? <NetworkTab /> : tab === "insights" ? <InsightsTab /> : <DevicesTab />}
    </div>
  );
}
