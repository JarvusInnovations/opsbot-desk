import type { Card, OpenCard, Owed, Reference, Work, YourStep } from "./api.ts";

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
  | "withdrawn"
  /** Its record closed without it. */
  | "elsewhere";

/** What is looked at of a step to know. */
type Standing = Pick<YourStep, "answers" | "withdrawn" | "record">;

export function stepStands({ answers, withdrawn, record }: Standing, now: string): StepStands {
  if (record?.closed) return "elsewhere";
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
export function canAnswerStep(step: Standing, now: string): boolean {
  const stands = stepStands(step, now);
  return stands === "later" || NEEDS.has(stands);
}

const OVER: ReadonlySet<StepStands> = new Set(["checked", "cant", "withdrawn", "elsewhere"]);

/**
 * Whether a step has come to its end, so that it is no longer the face of its record. One that is put
 * off has not, nor one that is said done and not checked. The time does not matter to that.
 */
export const isOver = (step: Standing): boolean => OVER.has(stepStands(step, ""));

const OPEN: Kinds<boolean> = {
  link: () => false,
  reference: ({ reference }) => isOpenReference(reference),
  ask: ({ ask }) => ask.answer === null && ask.withdrawn === null,
  decisions: ({ decisions }) => decisions.answer === null && decisions.withdrawn === null,
  step: ({ step }, now) => NEEDS.has(stepStands(step, now)),
  // Past its end it can no longer be answered.
  approval: ({ request }, now) => request.answer === null && request.ends > now,
  // The bot's move. That is no reason to need the person. What waits for its time is nobody's yet.
  owed: ({ owed }) => owed.state === "open" && owed.wakes_at === null,
  work: ({ work }) => work.ended_at === null,
  // An offer. It waits for nobody, and nothing goes on.
  done: () => false,
  // It only says where something else went on.
  started: () => false,
};

export const isOpen = (card: Card, now: string): boolean =>
  (OPEN[card.kind] as (card: Card, now: string) => boolean)(card, now);

/** The id of the place an item has on the card of a worker, where the page can lead to. */
export const placeOn = (work: Pick<Work, "id">, reference: Pick<Reference, "id">): string =>
  `${work.id}-${reference.id}`;

/** Whether the person put it off, so that it will be open from `openSince` on. */
export const isPutOff = (card: Card, now: string): boolean =>
  card.kind === "step" && stepStands(card.step, now) === "later";

/** Since when the bot owes something: since it woke, where it had a time. */
export const owedSince = ({
  woke_at: woke,
  promised_at: promised,
}: Pick<Owed, "woke_at" | "promised_at">): string => woke ?? promised;

/** Since when a card has been open. Null: it does not say, and is as old as its message. */
export function openSince(card: Card): string | null {
  switch (card.kind) {
    case "ask":
      return card.ask.asked_at;
    case "decisions":
      return card.decisions.asked_at;
    case "step": {
      const last = card.step.answers.at(-1);
      return last?.until ?? last?.check?.at ?? card.step.asked_at;
    }
    case "approval":
      return card.request.asked_at;
    case "owed":
      return owedSince(card.owed);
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
  kind === "ask" || kind === "decisions" || kind === "step" || kind === "approval";

/** The kinds that can need the person. */
export const KINDS_FOR_PERSON = (Object.keys(OPEN) as Card["kind"][]).filter((kind) =>
  needsPerson({ kind }),
);

/** When a card can no longer be answered. Null: it waits for as long as it takes. */
export const endsAt = (card: Card): string | null =>
  card.kind === "approval" ? card.request.ends : null;

/**
 * Whether a card needs the person again after they answered it: a check found a step not done, or the
 * day it was put off to has begun. It goes before a new one.
 */
function cameBack(card: Card, now: string): boolean {
  if (card.kind !== "step") return false;
  const stands = stepStands(card.step, now);
  return stands === "failed" || stands === "returned";
}

/**
 * What presses most, in this order: what ends within a day, what ends later, the questions with the
 * decisions to confirm among them, the steps for the person, and then every other kind. A kind that is
 * not named here is among the last, so none can be missing.
 */
export const PRESSING = ["soon", "ends", "ask", "step", "other"] as const;
export type Pressing = (typeof PRESSING)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export function pressing(card: Card, now: string): Pressing {
  const ends = endsAt(card);
  if (ends) return Date.parse(ends) - Date.parse(now) <= DAY_MS ? "soon" : "ends";
  if (card.kind === "decisions") return "ask";
  return card.kind === "ask" || card.kind === "step" ? card.kind : "other";
}

/** The order of what needs the person: by what presses most, then what ends first, then the oldest. */
export const byPressing =
  (now: string) =>
  (a: OpenCard, b: OpenCard): number => {
    const time = (at: string | null) => (at ? Date.parse(at) : 0);
    return (
      PRESSING.indexOf(pressing(a.card, now)) - PRESSING.indexOf(pressing(b.card, now)) ||
      time(endsAt(a.card)) - time(endsAt(b.card)) ||
      Number(cameBack(b.card, now)) - Number(cameBack(a.card, now)) ||
      time(a.since) - time(b.since)
    );
  };
