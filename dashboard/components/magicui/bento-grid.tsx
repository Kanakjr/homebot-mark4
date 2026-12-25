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
        "card relative col-span-3 flex flex-col justify-between overflow-hidden p-0",
        className
      )}
    >
      <div className="pointer-events-none absolute inset-0 transform-gpu">
        {background}
      </div>
      <div className="pointer-events-none z-10 flex flex-col gap-1 p-6">
        {icon && <div className="text-tint">{icon}</div>}
        <h3 className="card-title">
          {name}
        </h3>
        <p className="max-w-lg text-sm text-subtle-taupe mt-1">{description}</p>
      </div>

      {href && (
        <div className="pointer-events-auto relative z-10 flex items-center justify-between p-6">
          <a
            href={href}
            className="inline-flex items-center min-h-11 gap-1 text-[15px] font-semibold text-tint hover:underline"
          >
            {cta || "Learn more"} →
          </a>
        </div>
      )}
    </div>
  );
}
