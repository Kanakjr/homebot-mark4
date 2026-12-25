"use client";

import { AirCard, AnswerBubble, AskField, CameraCard, MusicCard, NeedsChip, PowerCard, PrintCard } from "@/components/HomeCards";
import { LightsCard, RoomPicture } from "@/components/Lights";
import { useWide } from "@/components/kit";
import { useStore } from "@/lib/store";

export default function HomePage() {
  const home = useStore();
  const wide = useWide();
  const has = home.known;
  if (!has) return null;
  const camera = has.cameras.find((c) => c.kind === "room");
  const { printing } = home.printer;
  const side = Boolean(camera) || home.has("music") || printing;
  const below = side || has.purifier !== null || has.plugs.length > 0;

  const sideCards = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {camera && <CameraCard camera={camera} className="min-h-32 flex-1" />}
      {printing && <PrintCard />}
      {home.has("music") && <MusicCard />}
    </div>
  );
  const top = !home.frozen && (
    <>
      <div className="flex shrink-0 gap-3.5">
        <AskField />
        <NeedsChip />
      </div>
      <AnswerBubble />
    </>
  );

  if (wide)
    return (
      <div className="flex h-full min-h-[720px] flex-col gap-3.5">
        {top}
        <div className="flex min-h-0 flex-1 flex-col gap-3.5">
          <div className="flex min-h-0 gap-3.5" style={{ flex: below ? "57.4 1 0" : "1 1 0" }}>
            <RoomPicture className="flex-[58.5_1_0]" />
            {has.lamps.length > 0 && <LightsCard href="/lights" className="flex-[41.5_1_0]" />}
          </div>
          {below && (
            <div className="grid min-h-0 auto-cols-fr grid-flow-col grid-rows-[minmax(0,1fr)] gap-3.5" style={{ flex: "42.6 1 0" }}>
              {has.purifier && <AirCard className="flex-1" />}
              {has.plugs.length > 0 && <PowerCard className="flex-1" />}
              {side && sideCards}
            </div>
          )}
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-3.5 pb-5">
      {top}
      <RoomPicture className="aspect-[1.6] max-[699px]:aspect-[1.15]" />
      {has.lamps.length > 0 && <LightsCard href="/lights" className="min-h-[400px]" />}
      <div className="flex flex-col gap-3.5 min-[700px]:h-[310px] min-[700px]:flex-row">
        {has.purifier && <AirCard className="min-h-[290px] flex-1" />}
        {side && <div className="flex min-h-[290px] flex-1 flex-col">{sideCards}</div>}
      </div>
      {has.plugs.length > 0 && <PowerCard className="h-[300px]" />}
    </div>
  );
}
