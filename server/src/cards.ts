import type { Card } from "./api.ts";
import { isFollowed } from "./references/follow.ts";

/*
 * When a card is open: it still needs the person, or it still goes on. Each kind says it here, so
 * whatever lists what is open asks one question of them all.
 */
const OPEN: {
  [K in Card["kind"]]: (card: Extract<Card, { kind: K }>, now: string) => boolean;
} = {
  link: () => false,
  // One whose state is not known says nothing of the person or of what goes on.
  reference: ({ reference }) => isFollowed(reference),
  ask: ({ ask }) => ask.answer === null && ask.withdrawn === null,
  // Past its end it can no longer be answered.
  approval: ({ request }, now) => request.answer === null && request.ends > now,
  work: ({ work }) => work.ended_at === null,
};

export const isOpen = (card: Card, now: string): boolean =>
  (OPEN[card.kind] as (card: Card, now: string) => boolean)(card, now);
