"use client";

import { memo, useId, useSyncExternalStore, type ReactNode } from "react";
import { countdown, type Cooker, type Recipe } from "@/lib/kitchen";

/* The kitchen's pictures, made by apple/art/kitchen_art.py for the app and drawn here from the same numbers.
   One shape is "fill|line|line width|opacity|dash|matrix|path". Fetched once, with the first picture. */
type Shapes = Record<string, string[]>;
let shapes: Shapes | null = null;
const waiting = new Set<() => void>();
let asked = false;
function subscribe(tell: () => void) {
  waiting.add(tell);
  if (!asked) {
    asked = true;
    import("./art.json").then((m) => { shapes = m.default as Shapes; waiting.forEach((t) => t()); }).catch(() => { asked = false; });
  }
  return () => void waiting.delete(tell);
}
const colour = (c: string) => (c ? `#${c}` : "none");

const Shape = memo(function Shape({ name }: { name: string }) {
  const all = useSyncExternalStore(subscribe, () => shapes, () => null);
  return (all?.[name] ?? []).map((s, i) => {
    const [fill, line, width, opacity, dash, matrix, d] = s.split("|");
    return (
      <path key={i} d={d} fill={colour(fill)} stroke={colour(line)} strokeWidth={width || 1} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dash || undefined} fillOpacity={opacity || undefined} strokeOpacity={opacity || undefined} transform={matrix ? `matrix(${matrix})` : undefined} />
    );
  });
});

function Drawing({ name, box, width, className }: { name: string; box: [number, number]; width: number; className?: string }) {
  return <svg viewBox={`0 0 ${box[0]} ${box[1]}`} width={width} height={(width * box[1]) / box[0]} aria-hidden="true" className={className ?? "shrink-0"}><Shape name={name} /></svg>;
}
export const Plate = ({ recipe, size, className }: { recipe: Recipe; size: number; className?: string }) => <Drawing name={`dish/${recipe.id}`} box={[200, 200]} width={size} className={className} />;
export const Food = ({ item, size = 40 }: { item: string; size?: number }) => <Drawing name={`item/${item}`} box={[64, 64]} width={size} />;
export const Fish = ({ id, width, className }: { id: string; width: number; className?: string }) => <Drawing name={`fish/${id}`} box={[200, 90]} width={width} className={className} />;

const COIL = "M58 104h20q8 0 8 7t8 7h12q8 0 8-7t8-7h24q8 0 8 7t8 7h12q8 0 8-7t8-7h24q8 0 8 7t8 7h12q8 0 8-7t8-7h40";
const UP = ["Combi Meals", "Combi Crisp", "Combi Bake", "Rice/Pasta", "Steam", "Prove"];
const DOWN = ["Grill", "Air Fry", "Bake", "Reheat", "Slow Cook", "Sear/Sauté", "Pizza", "Toast"];

/** The Ninja Combi, see-through, with what belongs on each level. Drawn after the real one: glass left, panel right, switch on top. */
export function Combi({ cooker, time, phase = "off", level1 = true, level2 = true, labels = true, done, className }: { cooker: Cooker; time?: string; phase?: "off" | "steam" | "cook"; level1?: boolean; level2?: boolean; labels?: boolean; done?: boolean; className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { up } = cooker;
  const bottom = level1 ? cooker.level1 : "", top = level2 ? cooker.level2 : "";
  const temp = cooker.temp === null ? "Auto" : `${cooker.temp}°`, clock = time ?? (cooker.minutes === null ? "Auto" : countdown(cooker.minutes * 60));
  const hot = phase === "cook", steam = phase === "steam", lit = steam ? "#9FDCFF" : "#FFF3DF";
  const steel = `url(#${id}s)`;
  const word = (s: string, x: number, y: number, size: number, fill: string, more: { bold?: boolean; mono?: boolean; start?: boolean } = {}): ReactNode => (
    <text key={s} x={x} y={y} fontSize={size} fill={fill} fontWeight={more.bold === false ? 500 : 700} textAnchor={more.start ? "start" : "middle"} dominantBaseline="central" className={more.mono ? "font-mono" : undefined}>{s}</text>
  );
  return (
    <svg viewBox="0 -20 520 420" role="img" className={className} aria-label={`Combi cooker: switch ${up ? "up" : "down"}, ${cooker.function}, ${temp}, ${clock}. ${top ? `${top} on Level 2` : "Level 2 empty"}, ${bottom ? `${bottom} on Level 1` : "Level 1 empty"}`}>
      <defs>
        <linearGradient id={`${id}s`} x2="0" y2="1"><stop stopColor="#F4F6F9" /><stop offset=".18" stopColor="#C9D0D9" /><stop offset=".55" stopColor="#E4E8ED" /><stop offset="1" stopColor="#A3ACB8" /></linearGradient>
        <linearGradient id={`${id}c`} x2="0" y2="1">{(hot ? ["#7A2D12", "#3B1A12", "#5A2411"] : steam ? ["#29425F", "#1D3049", "#1B2A40"] : ["#2B3140", "#1C212D", "#1A1E29"]).map((c, i) => <stop key={i} offset={[0, 0.6, 1][i]} stopColor={c} />)}</linearGradient>
        <linearGradient id={`${id}t`} x2="0" y2="1"><stop stopColor="#6E7B8C" /><stop offset="1" stopColor="#465161" /></linearGradient>
      </defs>
      <ellipse cx="260" cy="388" rx="236" ry="10" fillOpacity=".22" />
      <rect x="44" y="374" width="46" height="13" rx="5" fill="#1B2029" /><rect x="430" y="374" width="46" height="13" rx="5" fill="#1B2029" />
      <g transform={`rotate(${up ? -34 : 0} 376 52)`}><rect x="372" y="43" width="104" height="17" rx="8.5" fill="#39424F" /><rect x="440" y="45" width="33" height="13" rx="6.5" fill={up ? "#4FB3E8" : "#F2994A"} /></g>
      <circle cx="380" cy="52" r="15" fill="#2A313C" /><circle cx="380" cy="52" r="6" fill="#8D99A8" />
      <rect x="58" y="24" width="270" height="30" rx="15" fill={steel} /><rect x="74" y="44" width="238" height="18" fill="#2A313C" /><rect x="12" y="56" width="496" height="322" rx="30" fill={steel} />
      <rect x="32" y="80" width="322" height="280" rx="20" fill="#20262F" /><rect x="42" y="90" width="302" height="260" rx="13" fill={`url(#${id}c)`} />
      <g fill="none" stroke="#C8D2E0" strokeOpacity=".34" strokeWidth="2" strokeLinecap="round"><circle cx="193" cy="158" r="31" /><path d="M193 158c0-14 9-22 18-22M193 158c14 0 22 9 22 18M193 158c0 14-9 22-18 22M193 158c-14 0-22-9-22-18" /></g>
      <path d={COIL} fill="none" stroke="#5D6675" strokeWidth="6" strokeLinecap="round" /><rect x="58" y="337" width="270" height="7" rx="3.5" fill="#5D6675" />
      {top && <><Shape name={`level2/${top}`} /><path d="M50 219h9v10h268v-10h9v13q0 5-5 5H55q-5 0-5-5z" fill="#8E9AAA" /><rect x="54" y="229" width="278" height="4" fill="#B9C3D0" /></>}
      <path d="M54 268h278l-7 58q-1 8-9 8H70q-8 0-9-8z" fill={`url(#${id}t)`} fillOpacity=".94" /><rect x="46" y="262" width="294" height="9" rx="4.5" fill="#97A3B3" />
      {bottom && <Shape name={`level1/${bottom}${hot || done ? "/done" : ""}`} />}
      <path d="M60 100L128 100L74 340L60 340z" fill="#fff" fillOpacity=".07" /><rect x="96" y="70" width="194" height="9" rx="4.5" fill="#5D6675" />
      {labels && [["Level 2", 170.5], ["Level 1", 249.5]].map(([n, y]) => <g key={n}><rect x="268" y={Number(y) - 10} width="62" height="20" rx="10" fillOpacity=".5" />{word(String(n), 299, Number(y), 12, "#fff")}</g>)}
      <rect x="368" y="80" width="124" height="280" rx="20" fill="#12161D" /><rect x="380" y="94" width="100" height="62" rx="10" fill="#05070B" />
      {word(temp, 430, 113, 24, lit, { mono: true })}{word(clock === temp ? `${clock} ` : clock, 430, 140, clock.length < 7 ? 17 : 13, lit, { mono: true })}
      <rect x="380" y="166" width="47" height="17" rx="8.5" fill={up ? "#4FB3E8" : "#2A313C"} /><rect x="433" y="166" width="47" height="17" rx="8.5" fill={up ? "#2A313C" : "#F2994A"} />
      {word("Combi", 403.5, 174.5, 9.5, up ? "#06202F" : "#8D99A8")}{word("Hob/Fry", 456.5, 174.5, 9.5, up ? "#8D99A8" : "#331700")}
      {(up ? UP : DOWN).map((f, i, all) => { const on = f === cooker.function, y = 199.5 + i * Math.min(17, 102 / (all.length - 1)); return <g key={f}><rect x="384" y={y - 2.5} width="11" height="5" rx="2.5" fill={on ? "#fff" : "#3B4452"} />{word(f, 402, y, 11, on ? "#fff" : "#8D99A8", { bold: on, start: true })}</g>; })}
      <circle cx="402" cy="327" r="15" fill="#262D38" /><path d="M402 320v7M397 323a7 7 0 1 0 10 0" fill="none" stroke="#8D99A8" strokeWidth="2" strokeLinecap="round" />
      <circle cx="455" cy="327" r="18" fill={phase === "off" ? "#EDF1F6" : "#FF7A3D"} />
      {phase === "off" ? <path d="M450 319l12 8-12 8z" fill="#12161D" /> : <path d="M449 321h4v12h-4zM457 321h4v12h-4z" fill="#fff" />}
      {phase !== "off" && <path d="M61.5 340.5h263" stroke="#FF8A3C" strokeWidth="7" strokeLinecap="round" className="k-glow" />}
      {hot && <path d={COIL} fill="none" stroke="#FF8A3C" strokeWidth="6" strokeLinecap="round" className="k-glow" />}
      {phase !== "off" && [0, 1, 2, 3, 4, 5].map((i) => (
        <g key={i} transform={hot ? `translate(${88 + i * 42} 120)` : `translate(${84 + i * 44} 272)`}>
          <path d={hot ? "M0 0q7 8 0 16t0 16" : "M0 0c-10 -12 10 -20 0 -32s10 -20 0 -32"} fill="none" stroke={hot ? "#FFB36B" : "#DDF1FF"} strokeWidth={hot ? 3.5 : 5} strokeLinecap="round" className={hot ? "k-warm" : "k-steam"} style={{ animationDelay: `${-i * (hot ? 0.25 : 0.36)}s` }} />
        </g>
      ))}
    </svg>
  );
}

const BUBBLES = [[100, 140, 6], [118, 196, 5], [316, 160, 6], [300, 204, 4], [250, 242, 5], [170, 64, 5], [246, 66, 6], [96, 158, 3]];
/** The dish in its pan. `full` is false while only the base is in. */
export function Pan({ recipe, hot, full = true, className }: { recipe: Recipe; hot?: boolean; full?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 500 340" role="img" aria-label={`${recipe.title} in a pan`} className={className}>
      <Shape name={`pan/${recipe.id}${full ? "" : "/base"}`} />
      {hot && BUBBLES.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill="#FFE3A0" className="k-bubble" style={{ animationDelay: `${-i * 0.33}s` }} />)}
      {hot && [0, 1, 2].map((i) => <g key={i} transform={`translate(${168 + i * 42} 60)`}><path d="M0 0c-10 -12 10 -20 0 -34" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" className="k-steam" style={{ animationDelay: `${-i * 0.78}s` }} /></g>)}
    </svg>
  );
}
