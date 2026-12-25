import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A quiet line for "nothing here", "loading" and "not answering"; children can be a retry button. */
export function Empty({ message, children, className }: { message: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 px-4 py-8 text-center", className)}>
      <p className="text-[15px] text-ink-muted">{message}</p>
      {children}
    </div>
  );
}
