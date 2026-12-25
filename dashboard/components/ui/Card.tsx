import type { HTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Icon } from "./Icon";

const TONES = { plain: "card", lights: "card-lights", air: "card-air" } as const;

export function Card({ tone = "plain", className, ...props }: HTMLAttributes<HTMLElement> & { tone?: keyof typeof TONES }) {
  return <section className={cn(TONES[tone], "min-w-0", className)} {...props} />;
}

/** A card's heading row. With `href` the title opens a page; `right` sits at the far end. */
export function CardTitle({ children, href, right, className }: { children: ReactNode; href?: string; right?: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex min-h-11 items-center justify-between gap-3", className)}>
      <h2 className="card-title min-w-0">
        {href ? (
          <Link href={href} className="inline-flex min-h-11 items-center gap-1.5">
            {children}
            <Icon name="chevron" size={14} className="opacity-70" />
          </Link>
        ) : (
          children
        )}
      </h2>
      {right && <div className="shrink-0 text-sm text-ink-muted">{right}</div>}
    </div>
  );
}
