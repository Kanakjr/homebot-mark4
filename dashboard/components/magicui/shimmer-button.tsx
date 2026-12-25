"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface ShimmerButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  shimmerColor?: string;
  shimmerSize?: string;
  borderRadius?: string;
  shimmerDuration?: string;
  background?: string;
  className?: string;
  children?: React.ReactNode;
}

/** A plain main button now; the shimmer props are accepted and ignored. */
const ShimmerButton = React.forwardRef<HTMLButtonElement, ShimmerButtonProps>(
  ({ shimmerColor, shimmerSize, shimmerDuration, borderRadius, background, className, children, ...props }, ref) => (
    <button className={cn("btn-main", className)} ref={ref} {...props}>
      {children}
    </button>
  )
);

ShimmerButton.displayName = "ShimmerButton";

export default ShimmerButton;
