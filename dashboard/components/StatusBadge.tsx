"use client";

import { cn } from "@/lib/utils";

interface StatusBadgeProps {
  status: "ok" | "error" | "loading";
  label?: string;
  className?: string;
}

export default function StatusBadge({
  status,
  label,
  className,
}: StatusBadgeProps) {
  return (
    <span className={cn("chip", className)}>
      <span
        className={cn(
          "h-2 w-2 rounded-full",
          status === "ok" && "bg-ok",
          status === "error" && "bg-danger",
          status === "loading" && "bg-warn animate-pulse"
        )}
      />
      {label ?? status}
    </span>
  );
}
