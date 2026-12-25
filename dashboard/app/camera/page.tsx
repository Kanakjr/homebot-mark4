"use client";

import { LiveCamera } from "@/components/LiveCamera";
import { PageTitle } from "@/components/kit";
import { useStore } from "@/lib/store";

export default function CameraPage() {
  const rooms = useStore().known!.cameras.filter((c) => c.kind === "room");
  return (
    <div className="flex h-full flex-col gap-3.5">
      <PageTitle>Camera</PageTitle>
      {rooms.map((c) => (
        <div key={c.entity_id} className="flex min-h-0 shrink-0 justify-center" style={{ containerType: "inline-size" }}>
          <LiveCamera camera={c} className="aspect-video w-full max-w-[calc((100dvh-104px)*16/9)]" />
        </div>
      ))}
    </div>
  );
}
