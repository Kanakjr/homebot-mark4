"use client";

import type { ReactNode } from "react";
import { BigSwitch, DimSlider, PageTitle } from "@/components/kit";
import { Icon, type IconName } from "@/components/ui";
import { XBOX } from "@/lib/monitor";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export default function MonitorPage() {
  const home = useStore();
  const m = home.monitor;
  if (!m)
    return (
      <div className="flex flex-col gap-3.5">
        <PageTitle>Monitor</PageTitle>
        <p className="card !p-[30px] text-[17px] text-ink-muted">The monitor isn’t answering. Check that it has power and is connected to the Mac.</p>
      </div>
    );
  const colours = !m.on ? "#20263a, #141828" : m.showsXbox ? "#2fbf71, #0e6b4b" : "#4e8bff, #7a5cff";
  const source = (name: string, icon: IconName, input: string, on: boolean) => (
    <button type="button" aria-pressed={on} aria-label={`Show the ${name}`} onClick={() => home.setMonitor({ input })} className={cn("press flex h-[68px] flex-1 items-center gap-3 rounded-[18px] px-4 text-left", on ? "bg-grad-selection text-white" : "bg-track")}>
      <Icon name={icon} size={25} />
      <span>
        <span className="block text-[17px] font-semibold leading-tight">{name}</span>
        <span className="block text-[14px] opacity-80">{input}</span>
      </span>
    </button>
  );
  return (
    <div className="flex flex-col gap-3.5">
      <PageTitle>Monitor</PageTitle>
      <div className="flex flex-col gap-3.5 min-[1000px]:flex-row">
        {/* The monitor as it is now: what it shows, and how bright. */}
        <section aria-hidden="true" className="card flex flex-1 flex-col items-center justify-center !p-7">
          <div className="aspect-video w-full max-w-[860px] rounded-[22px] bg-[#10141f] p-[9px]">
            <div className="relative flex h-full w-full flex-col items-center justify-center gap-2.5 overflow-hidden rounded-[14px] text-white transition-all duration-300" style={{ background: `linear-gradient(135deg, ${colours})` }}>
              <span className="absolute inset-0 bg-black transition-opacity" style={{ opacity: m.on ? 0.5 * (1 - m.brightness / 100) : 0 }} />
              <span className={cn("relative flex flex-col items-center gap-2.5", !m.on && "opacity-55")}>
                <Icon name={!m.on ? "standby" : m.showsXbox ? "gamepad" : "display"} size={56} />
                <span className="text-[24px] font-bold">{m.on ? m.source : "Off"}</span>
              </span>
            </div>
          </div>
          <div className="h-[34px] w-[74px] bg-[#8a93a8]" />
          <div className="h-[11px] w-[190px] rounded-full bg-[#9aa3b8]" />
        </section>
        <section className="card flex flex-col gap-[22px] !p-[22px] min-[1000px]:w-[430px]">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[19px] font-bold">Monitor</h2>
              <p className="text-[15px] text-ink-muted">{m.on ? "On" : "Off"}</p>
            </div>
            <BigSwitch on={m.on} onChange={() => home.setMonitor({ on: !m.on })} label="Monitor" />
          </div>
          <div className={cn("flex flex-col gap-[22px]", !m.on && "pointer-events-none opacity-40")} inert={!m.on}>
            <div>
              <h3 className="mb-2.5 text-[16px] font-semibold">Show</h3>
              <div className="flex gap-2.5">
                {source("Mac", "display", m.macInput, m.showsMac)}
                {source("Xbox", "gamepad", XBOX, m.showsXbox)}
              </div>
              {m.advice && <p className="mt-2.5 flex gap-2 text-[15px] text-warn"><Icon name="warning" size={20} />{m.advice}</p>}
            </div>
            <Level name="Brightness" value={`${m.brightness}%`}>
              <DimSlider value={m.brightness} label="Monitor brightness" fill="linear-gradient(90deg, #ffc46b, #ff8f4d)" thumb="#fff" onChange={() => {}} onDone={(brightness) => home.setMonitor({ brightness })} />
            </Level>
            <Level name="Volume" value={m.muted ? "Muted" : `${m.volume}%`}>
              <button type="button" aria-label="Mute" aria-pressed={m.muted} onClick={() => home.setMonitor({ muted: !m.muted })} className={cn("press flex h-11 w-[52px] shrink-0 items-center justify-center rounded-[14px]", m.muted ? "bg-grad-selection text-white" : "bg-track")}>
                <Icon name={m.muted ? "mute" : "speaker"} size={21} />
              </button>
              <DimSlider value={m.volume} label="Monitor volume" fill="linear-gradient(90deg, #b065c8, #7a5cff)" thumb="#fff" className={m.muted ? "opacity-45" : ""} onChange={() => {}} onDone={(volume) => home.setMonitor({ volume })} />
            </Level>
          </div>
        </section>
      </div>
    </div>
  );
}

const Level = ({ name, value, children }: { name: string; value: string; children: ReactNode }) => (
  <div>
    <p className="mb-2.5 flex justify-between text-[16px] tabular-nums"><span className="font-semibold">{name}</span><b>{value}</b></p>
    <div className="flex gap-2.5">{children}</div>
  </div>
);
