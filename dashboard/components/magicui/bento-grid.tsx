"use client";

import { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface BentoGridProps {
  children: ReactNode;
  className?: string;
}

interface BentoCardProps {
  name: string;
  className?: string;
  background?: ReactNode;
  icon?: ReactNode;
  description: string;
  href?: string;
  cta?: string;
}

export function BentoGrid({ children, className }: BentoGridProps) {
  return (
    <div
      className={cn(
        "grid w-full auto-rows-[22rem] grid-cols-3 gap-4",
        className
      )}
    >
      {children}
    </div>
  );
}

export function BentoCard({
  name,
  className,
  background,
  icon,
  description,
  href,
  cta,
}: BentoCardProps) {
  return (
    <div
      key={name}
      className={cn(
        "group relative col-span-3 flex flex-col justify-between overflow-hidden rounded-2xl",
        "bg-card border border-border shadow-xs",
        "hover:border-[#F27A24]/50 transition-all duration-300 ease-out",
        "hover:shadow-md",
        className
      )}
    >
      <div className="pointer-events-none absolute inset-0 transform-gpu transition-all duration-500 group-hover:scale-105">
        {background}
      </div>
      <div className="pointer-events-none z-10 flex transform-gpu flex-col gap-1 p-6 transition-all duration-300">
        {icon && <div className="text-[#F27A24]">{icon}</div>}
        <h3 className="text-xl font-bold text-foreground">
          {name}
        </h3>
        <p className="max-w-lg text-sm text-subtle-taupe mt-1">{description}</p>
      </div>

      {href && (
        <div className="pointer-events-auto relative z-10 flex items-center justify-between p-6">
          <a
            href={href}
            className="inline-flex items-center gap-1 text-sm font-semibold text-[#F27A24] hover:underline transition-colors"
          >
            {cta || "Learn more"} →
          </a>
        </div>
      )}
    </div>
  );
}
