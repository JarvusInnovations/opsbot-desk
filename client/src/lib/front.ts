import type { Card, NeedsItem, RecordSheet, ToldRecord } from "@opsbot-desk/server/api";
import type { DeskState } from "./desk.ts";
import { needsYou } from "./needs.ts";
import { recordKey } from "./records.ts";

/*
 * The path of the front page: what needs the person, one after another, and what can be done about the
 * first of it right there. The page shows nothing of its own making: each answer is given by what the
 * card or the row calls as well.
 */

/** How many follow the current item. */
export const MOST_THEN = 5;

/** A word of this many letters is as wide as a phone at the full size, and would be cut in two. */
const LONG_WORD = 15;
/** More than this is a paragraph, and is read as one. */
const LONG_TITLE = 100;

/** The look of the current item's title, which is large as long as the words have room for that. */
export function titleLook(text: string): string {
  const size =
    text.length > LONG_TITLE
      ? "text-heading"
      : text.split(/\s+/u).some((word) => word.length >= LONG_WORD)
        ? "text-heading md:text-title"
        : "text-title";
  return `${size} mb-3 font-extrabold text-balance [overflow-wrap:anywhere]`;
}

/** The look of the one main action of the page. */
export const MAIN_ACTION =
  "pill text-body bg-go text-page border-go hover:border-ink min-h-12 px-6 py-2 font-bold";

/** One thing on the path: a card, or a record without one. */
export type PathItem =
  | { key: string; item: NeedsItem }
  | { key: string; record: ToldRecord; sheet: RecordSheet };

/**
 * All that needs the person, by the page's own clock: the cards in their one order, and then the
 * records by sheet. One that was marked as done is with the bot. `kept` is the key of one that stays all
 * the same, because a note is still being written on it.
 */
export function pathOf(
  cards: NeedsItem[],
  sheets: RecordSheet[],
  now: number,
  kept: string | null = null,
): PathItem[] {
  return [
    ...needsYou(cards, now).map((item) => ({ key: item.card.id, item })),
    ...sheets.flatMap((sheet) =>
      sheet.records
        .map((record) => ({ key: recordKey(record), record, sheet }))
        .filter(({ key, record }) => !record.sent || key === kept),
    ),
  ];
}

/** What the page can do about the current item. `open`: its card does, in its chat. */
export type FrontAction =
  | { does: "open" }
  | { does: "done" }
  | { does: "approve"; action: string }
  | { does: "choose"; number: number; words: string };

const OPEN: FrontAction = { does: "open" };

/**
 * The one main action of a card. A kind that is not named here opens, so nothing is ever answered that
 * the page does not know. An ask that takes several options is more than one choice, and opens too. So
 * does a step whose card offers to merge its pull request (`canMerge`), which a Done here would pass by.
 */
export function actionOf(card: Card, areApprovalsOn: boolean, canMerge = false): FrontAction {
  switch (card.kind) {
    case "step":
      return !canMerge && (card.step.returns === null || card.step.returns_optional)
        ? { does: "done" }
        : OPEN;
    case "approval": {
      const [first, ...more] = card.request.actions;
      return areApprovalsOn && first && more.length === 0
        ? { does: "approve", action: first.id }
        : OPEN;
    }
    case "ask": {
      const { recommended, options, multi } = card.ask;
      const option = recommended === null || multi ? undefined : options[recommended - 1];
      return option && recommended !== null
        ? { does: "choose", number: recommended, words: option.label }
        : OPEN;
    }
    default:
      return OPEN;
  }
}

type Pending = Pick<DeskState, "answers" | "asks" | "steps" | "dones" | "notes">;

/** What was pressed about a card and is not written yet. */
export function pendingOf(card: Card, { answers, asks, steps }: Pending) {
  switch (card.kind) {
    case "approval":
      return answers[card.request.id];
    case "ask":
      return asks[card.ask.id];
    case "step":
      return steps[card.step.id];
    default:
      return undefined;
  }
}

/** Whether an answer is held or on its way, or a note is being written. Then the item stays. */
export function isBusy(one: PathItem, pending: Pending): boolean {
  const state =
    "item" in one ? pendingOf(one.item.card, pending)?.state : pending.dones[one.key]?.state;
  return (
    state === "held" ||
    state === "sending" ||
    ("record" in one && pending.notes[one.key] !== undefined)
  );
}

/** Whether words or a text wait on the card, which an answer given here would leave out. */
export function hasDraft(card: Card, pending: Pending): boolean {
  const before = pendingOf(card, pending);
  return Boolean(before && (before.words || ("value" in before && before.value)));
}

/** The current item and what follows. The one that was current stays so while it is busy. */
export function splitPath(
  path: PathItem[],
  last: string | null,
  pending: Pending,
): { current: PathItem | null; rest: PathItem[] } {
  const stays = path.find((one) => one.key === last && isBusy(one, pending));
  const current = stays ?? path[0] ?? null;
  return { current, rest: path.filter((one) => one !== current) };
}

/** “3 need you today”, for where another day is shown. Null: it is not known. */
export function needWords(count: number | null): string {
  if (count === null) {
    return "Back to today";
  }
  return count === 0
    ? "Nothing needs you today"
    : `${count} ${count === 1 ? "needs" : "need"} you today`;
}
