import { type ReactNode, useContext } from "react";
import { LitContext } from "@/lib/lit.ts";
import { cn } from "@/lib/utils.ts";

/** A place of its own for a card, which the drawer of open items leads to and marks. */
export function CardPlace({ id, children }: { id: string; children: ReactNode }) {
  const lit = useContext(LitContext);
  return (
    <div
      id={`c-${id}`}
      tabIndex={-1}
      className={cn(
        "rounded-input",
        id === lit && "outline-ink motion-safe:animate-lit outline-3 outline-offset-2",
      )}
    >
      {children}
    </div>
  );
}
