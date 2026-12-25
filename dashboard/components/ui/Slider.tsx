"use client";

import type { CSSProperties, InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> & {
  value: number;
  onChange: (value: number) => void;
  /** Spoken name, for example "Brightness". */
  label: string;
};

/** The app's tall slider. A real lamp colour can fill it: style={{ "--hb-fill": colour }}. */
export function Slider({ value, onChange, label, min = 0, max = 100, className, style, ...props }: Props) {
  const low = Number(min);
  const high = Number(max);
  const share = high > low ? Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100)) : 0;
  return (
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label={label}
      className={cn("light-slider w-full", className)}
      style={{ "--v": `${share}%`, ...style } as CSSProperties}
      {...props}
    />
  );
}
