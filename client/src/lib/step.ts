import type { StepAnswer, YourStep } from "@opsbot-desk/server/api";
import type { StepStands } from "@opsbot-desk/server/cards";
import { CODE } from "@opsbot-desk/server/plain";
import { dayOf, moment, until } from "./format.ts";

/* The words of a card with a step only the person can take. */

/** A piece of a line: words, and where they lead when they are a link, or code without its backticks. */
export interface Piece {
  text: string;
  href?: string;
  isCode?: true;
}

/**
 * Code comes before a link, as in Markdown: a link can have whole code in its words, and nothing in
 * code is a link.
 */
const PIECE = new RegExp(
  `\\[((?:[^[\\]\`]|\`${CODE}\`)+)\\]\\((https://[^\\s()\`]+)\\)|\`(${CODE})\`|https://[^\\s<>"\`]+`,
  "giu",
);
/** What ends a sentence after a bare address, and is no part of it. */
const AFTER = /[.,;:!?)\]]+$/u;

/** A line with its links, which are https only, and its code. Everything else stays as it was typed. */
export function piecesOf(line: string): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const { 0: whole, 1: words, 2: address, 3: code, index } of line.matchAll(PIECE)) {
    if (code) {
      pieces.push({ text: line.slice(from, index) }, { text: code, isCode: true });
      from = index + whole.length;
      continue;
    }
    const href = address ?? whole.replace(AFTER, "");
    if (URL.canParse(href)) {
      pieces.push({ text: line.slice(from, index) }, { text: words ?? href, href });
      from = index + (address ? whole.length : href.length);
    }
  }
  return [...pieces, { text: line.slice(from) }].filter(({ text }) => text);
}

/** Every address the step leads to: its link, and those in its lines. */
export const addressesOf = ({ link, how }: Pick<YourStep, "link" | "how">): string[] => [
  ...(link ? [link] : []),
  ...how.flatMap(piecesOf).flatMap(({ href }) => href ?? []),
];

const two = (value: number) => String(value).padStart(2, "0");

/** A day as the picker has it, so many days from now, where the person is. */
export function dayAhead(days: number, now: number): string {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** When a day begins where the person is. */
export function beginningOf(day: string): Date {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

/** A day in words, with its year when it is not this one. */
export const dayWords = (day: string, now: number): string => dayOf(beginningOf(day), now);

/** When something outside needs it done. */
export function dueWords(due: string, now: number): string {
  if (due.includes("T")) {
    return `${Date.parse(due) < now ? "Was due" : "Due"} ${until(due, now)}`;
  }
  return `${due < dayAhead(0, now) ? "Was due" : "Due"} ${dayWords(due, now)}`;
}

/** How many of the latest events the card shows in full, by how it stands. */
const SHOWN: Record<StepStands, number> = {
  asked: 0,
  failed: 1,
  returned: 0,
  later: 1,
  unchecked: 1,
  checked: 2,
  cant: 1,
  withdrawn: 0,
  elsewhere: 0,
};

const said = (answer: StepAnswer, { returns }: YourStep, now: number): string => {
  const { at, words, value, day } = answer;
  const more = [value && `${returns}: ${value}`, words && `“${words}”`].filter(Boolean);
  const what = { done: "Done", cant: "Can’t", later: `Later, until ${day && dayWords(day, now)}` };
  return `${[what[answer.answer], ...more].join(". ")} (${moment(at, now)})`;
};

export interface Past {
  key: string;
  words: string;
}

/** What was said and seen before, the newest first, without what the card shows in full. */
export function historyOf(step: YourStep, stands: StepStands, now: number): Past[] {
  return step.answers
    .flatMap((answer) => [
      { key: answer.id, words: said(answer, step, now) },
      ...(answer.check
        ? [
            {
              key: `${answer.id}-check`,
              words: `Checked, and ${answer.check.ok ? "done" : "not done"}: ${answer.check.text} (${moment(answer.check.at, now)})`,
            },
          ]
        : []),
    ])
    .toReversed()
    .slice(SHOWN[stands]);
}
