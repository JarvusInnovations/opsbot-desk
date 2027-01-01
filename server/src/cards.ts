import type { Card } from "./api.ts";

/** What a card's own content does not say. */
export interface CardContext {
  now: string;
  /** Whether the person wrote in the thread after the card was put there. */
  answered: boolean;
}

/*
 * When a card is open: it still needs the person, or it still goes on. Each kind says it here, so
 * whatever lists what is open asks one question of them all.
 */
const OPEN: {
  [K in Card["kind"]]: (card: Extract<Card, { kind: K }>, at: CardContext) => boolean;
} = {
  link: () => false,
  // The card does not know whether it was merged, and one that stays open for good says nothing.
  pr: () => false,
  // It is answered by writing back.
  question: (_, { answered }) => !answered,
  // Past its end it can no longer be answered.
  approval: ({ request }, { now }) => request.answer === null && request.ends > now,
  work: ({ work }) => work.ended_at === null,
};

export const isOpen = (card: Card, context: CardContext): boolean =>
  (OPEN[card.kind] as (card: Card, context: CardContext) => boolean)(card, context);
