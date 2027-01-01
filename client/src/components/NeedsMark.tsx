import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";

/** That something needs the person: a dot and a number. What it is in says it in words. */
export function NeedsMark({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 font-bold", className)}>
      <span className="bg-go size-2 rounded-full" />
      {children}
    </span>
  );
}
