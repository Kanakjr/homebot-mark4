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
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium font-mono",
        status === "ok" && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20",
        status === "error" && "bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20",
        status === "loading" && "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20",
        className
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          status === "ok" && "bg-emerald-500",
          status === "error" && "bg-red-500",
          status === "loading" && "bg-amber-500 animate-pulse"
        )}
      />
      {label ?? status}
    </span>
  );
}
