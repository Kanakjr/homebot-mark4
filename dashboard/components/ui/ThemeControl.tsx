"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Segmented } from "./Segmented";

const CHOICES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Auto" },
] as const;

export function ThemeControl({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return <Segmented label="Theme" options={CHOICES} value={mounted ? (theme as "light" | "dark" | "system") : null} onChange={setTheme} className={className} />;
}
