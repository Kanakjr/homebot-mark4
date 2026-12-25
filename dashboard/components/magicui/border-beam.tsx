"use client";

interface BorderBeamProps {
  className?: string;
  size?: number;
  duration?: number;
  borderWidth?: number;
  colorFrom?: string;
  colorTo?: string;
  delay?: number;
}

/** Kept so old imports still work; the app has no moving borders. */
export default function BorderBeam(_props: BorderBeamProps) {
  return null;
}
