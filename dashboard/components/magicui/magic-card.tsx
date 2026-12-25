"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface MagicCardProps {
  children: React.ReactNode;
  className?: string;
  gradientSize?: number;
  gradientColor?: string;
  gradientOpacity?: number;
}

/** A plain card surface now (no padding of its own); the gradient props are accepted and ignored. */
export default function MagicCard({ children, className }: MagicCardProps) {
  return <div className={cn("card relative overflow-hidden p-0", className)}>{children}</div>;
}
