"use client";

import { cn } from "@/lib/utils";

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Spoken name, for example the lamp's name. */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("inline-flex h-11 w-16 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-45", className)}
    >
      <span className={cn("relative block h-8 w-14 rounded-full transition-colors", checked ? "bg-grad-selection" : "bg-track ring-1 ring-inset ring-border")}>
        <span className={cn("absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow-md transition-transform", checked && "translate-x-6")} />
      </span>
    </button>
  );
}
