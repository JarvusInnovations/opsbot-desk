import type { NeedsItem } from "@opsbot-desk/server/api";
import { type Ref, useContext } from "react";
import { Link, useLocation } from "react-router";
import { RETURNS } from "@/lib/needs.ts";
import { OWED, OwedContext, owedChip } from "@/lib/owed.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

/** In the header of the chat list, while there is something: how much the bot owes, and the way to it. */
export function OwedChip({
  ref,
  items,
  now,
}: {
  ref?: Ref<HTMLAnchorElement>;
  /** Null while it is not known. */
  items: NeedsItem[] | null;
  now: number;
}) {
  const around = useContext(OwedContext);
  const { pathname, state } = useLocation() as { pathname: string; state: unknown };
  if (!items?.length) {
    return null;
  }
  const { words, isStale } = owedChip(items, now, around);
  const isOpen = pathname === OWED;
  return (
    <Link
      ref={ref}
      to={OWED}
      // Pressed while the view is open it changes nothing, so Back leads where it did.
      state={isOpen ? state : RETURNS}
      aria-label={words}
      aria-current={isOpen ? "page" : undefined}
      title={words}
      data-stale={isStale}
      className={cn(
        "pill min-w-tap gap-1.5 px-3",
        isStale ? "font-bold" : "text-muted",
        isOpen && "bg-soft shadow-[inset_0_-3px_var(--color-ink)]",
      )}
    >
      <Icon name="owed" size={20} />
      {items.length}
    </Link>
  );
}
