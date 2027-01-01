import { useLayoutEffect, useRef } from "react";
import type { PendingArchive } from "./desk.ts";

/** What is known of a chat on its way out of the list. Null for one that is shown as it was. */
export const leavingOf = (pending: PendingArchive | undefined): PendingArchive | null =>
  pending && pending.state !== "failed" ? pending : null;

/** For the control of a menu: it has the focus again when what was asked for there is over. */
export function useMenuFocus(pending: PendingArchive | undefined, from: PendingArchive["from"]) {
  const button = useRef<HTMLButtonElement>(null);
  const wasLeaving = useRef(false);
  useLayoutEffect(() => {
    const leaves = leavingOf(pending)?.from === from;
    if (wasLeaving.current && !leaves && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true });
    }
    wasLeaving.current = leaves;
  }, [pending, from]);
  return button;
}
