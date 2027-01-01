import type { NeedsItem } from "@opsbot-desk/server/api";
import { PRESSING, type Pressing, byPressing, isOpen, pressing } from "@opsbot-desk/server/cards";
import { type MouseEvent, useCallback } from "react";
import { useLocation, useNavigate } from "react-router";

/*
 * What needs the person in all chats, and the ways between that view, the chats and the list. What
 * is open and what comes first is said in the server's cards.ts, which both sides use.
 */

/** Where the whole of it is. No id of a chat looks like this. */
export const NEEDS_YOU = "/chat/needs-you";

/** How many of it the chat list shows. */
export const MOST_SHOWN = 5;

/** What still needs the person by the page's own clock, what presses most first. */
export function needsYou(items: NeedsItem[], now: number): NeedsItem[] {
  const at = new Date(now).toISOString();
  return items.filter(({ card }) => isOpen(card, at)).toSorted(byPressing(at));
}

const NAMES: Record<Pressing, string> = {
  soon: "Ends within 24 hours",
  ends: "Approvals",
  ask: "Questions",
  step: "Your steps",
  other: "Also for you",
};

/** The same in its groups. One with nothing in it is left out. */
export function needsGroups(items: NeedsItem[], now: number) {
  const at = new Date(now).toISOString();
  return PRESSING.map((group) => ({
    name: NAMES[group],
    items: items.filter(({ card }) => pressing(card, at) === group),
  })).filter((group) => group.items.length > 0);
}

/** Said with each link out of a view that Back is to return to. */
export const RETURNS = { returns: true };

/**
 * Where Back leads: to the view this was opened from, as it was left, or else to the chat list. The
 * first is a step back in the history, so the phone's own Back does not open this again.
 */
export function useWayBack() {
  const { state } = useLocation() as { state: unknown };
  const navigate = useNavigate();
  const isStep = typeof state === "object" && state !== null && "returns" in state;
  const goBack = useCallback(() => {
    if (isStep) {
      void navigate(-1);
    } else {
      void navigate("/chat");
    }
  }, [isStep, navigate]);
  const onBack = useCallback(
    (event: MouseEvent) => {
      // With a key held it opens the list in another tab, which has no way back.
      if (isStep && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
        event.preventDefault();
        goBack();
      }
    },
    [isStep, goBack],
  );
  return { goBack, onBack };
}
