"use client";

import { ColourRow, LightsCard, ModeButton } from "@/components/Lights";
import { PageTitle } from "@/components/kit";
import { useStore } from "@/lib/store";

export default function LightsPage() {
  const home = useStore();
  return (
    <div className="flex flex-col gap-3.5 pb-2">
      <PageTitle>Lights</PageTitle>
      {home.modes.length > 0 && (
        <div className="scrollbar-hide -mx-3.5 flex shrink-0 gap-3.5 overflow-x-auto px-3.5 pb-1 min-[700px]:mx-0 min-[700px]:px-0">
          {home.modes.map((m) => (
            <ModeButton key={m.id} mode={m} detailed />
          ))}
        </div>
      )}
      <LightsCard large className="min-h-[390px]" />
      <div className="grid gap-3.5 min-[700px]:grid-cols-2">
        {home.paintable.map((l) => (
          <section key={l.entity_id} className="card">
            <h2 className="mb-1.5 text-[16px] font-bold">{l.name} colour</h2>
            <ColourRow lamps={[l]} grid />
          </section>
        ))}
      </div>
    </div>
  );
}
