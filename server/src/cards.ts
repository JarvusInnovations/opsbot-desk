import type { Card, Reference } from "./api.ts";

/*
 * When a card is open: it still needs the person, or it still goes on. Each kind says it here, so
 * whatever lists what is open asks one question of them all. The page uses this file as well.
 */

type Kinds<T> = { [K in Card["kind"]]: (card: Extract<Card, { kind: K }>, now: string) => T };

/** One whose state is not known says nothing of the person or of what goes on. */
export const isOpenReference = ({ state }: Pick<Reference, "state">): boolean =>
  state === "open" || state === "draft";

const OPEN: Kinds<boolean> = {
  link: () => false,
  reference: ({ reference }) => isOpenReference(reference),
  ask: ({ ask }) => ask.answer === null && ask.withdrawn === null,
  // Past its end it can no longer be answered.
  approval: ({ request }, now) => request.answer === null && request.ends > now,
  work: ({ work }) => work.ended_at === null,
};

export const isOpen = (card: Card, now: string): boolean =>
  (OPEN[card.kind] as (card: Card, now: string) => boolean)(card, now);

/** Since when a card has been open. Null: it does not say, and is as old as its message. */
export function openSince(card: Card): string | null {
  switch (card.kind) {
    case "ask":
      return card.ask.asked_at;
    case "approval":
      return card.request.asked_at;
    case "work":
      return card.work.started_at;
    case "reference":
      return card.reference.opened_at;
    default:
      return null;
  }
}

/** Whether what is open waits for the person, or goes on without them. */
export const needsPerson = ({ kind }: Pick<Card, "kind">): boolean =>
  kind === "ask" || kind === "approval";
