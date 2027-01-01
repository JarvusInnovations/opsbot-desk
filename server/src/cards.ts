import type { Card, Reference, YourStep } from "./api.ts";

/*
 * When a card is open: it still needs the person, or it still goes on. Each kind says it here, so
 * whatever lists what is open asks one question of them all. The page uses this file as well.
 */

type Kinds<T> = { [K in Card["kind"]]: (card: Extract<Card, { kind: K }>, now: string) => T };

/** One whose state is not known says nothing of the person or of what goes on. */
export const isOpenReference = ({ state }: Pick<Reference, "state">): boolean =>
  state === "open" || state === "draft";

/**
 * How a step only the person can take stands. The first three need the person: it was not answered,
 * the bot looked and it is not done, or the day it was put off to has begun.
 */
export type StepStands =
  | "asked"
  | "failed"
  | "returned"
  | "later"
  | "unchecked"
  | "checked"
  | "cant"
  | "withdrawn";

export function stepStands(
  { answers, withdrawn }: Pick<YourStep, "answers" | "withdrawn">,
  now: string,
): StepStands {
  if (withdrawn) return "withdrawn";
  const last = answers.at(-1);
  if (!last) return "asked";
  if (last.answer === "later") return (last.until ?? "") > now ? "later" : "returned";
  if (last.answer === "cant") return "cant";
  if (!last.check) return "unchecked";
  return last.check.ok ? "checked" : "failed";
}

const NEEDS: ReadonlySet<StepStands> = new Set(["asked", "failed", "returned"]);

/** Whether the person can answer it: when it needs them, and before the day they put it off to. */
export function canAnswerStep(step: Pick<YourStep, "answers" | "withdrawn">, now: string): boolean {
  const stands = stepStands(step, now);
  return stands === "later" || NEEDS.has(stands);
}

const OPEN: Kinds<boolean> = {
  link: () => false,
  reference: ({ reference }) => isOpenReference(reference),
  ask: ({ ask }) => ask.answer === null && ask.withdrawn === null,
  step: ({ step }, now) => NEEDS.has(stepStands(step, now)),
  // Past its end it can no longer be answered.
  approval: ({ request }, now) => request.answer === null && request.ends > now,
  work: ({ work }) => work.ended_at === null,
};

export const isOpen = (card: Card, now: string): boolean =>
  (OPEN[card.kind] as (card: Card, now: string) => boolean)(card, now);

/** Whether the person put it off, so that it will be open from `openSince` on. */
export const isPutOff = (card: Card, now: string): boolean =>
  card.kind === "step" && stepStands(card.step, now) === "later";

/** Since when a card has been open. Null: it does not say, and is as old as its message. */
export function openSince(card: Card): string | null {
  switch (card.kind) {
    case "ask":
      return card.ask.asked_at;
    case "step": {
      const last = card.step.answers.at(-1);
      return last?.until ?? last?.check?.at ?? card.step.asked_at;
    }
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
  kind === "ask" || kind === "step" || kind === "approval";
