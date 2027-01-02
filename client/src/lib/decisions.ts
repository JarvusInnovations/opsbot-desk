import type { DecisionItem, Decisions } from "@opsbot-desk/server/api";
import type { Confirming } from "./api.ts";

/* What a card with decisions to confirm says, and what it still needs before it can be sent. */

/** The lines the person flipped, by number, with what they typed there. All others are kept. */
export type Flipped = Readonly<Record<number, string>>;

export const flippedFrom = ({ changed }: Confirming): Flipped =>
  Object.fromEntries(changed.map(({ n, words }) => [n, words ?? ""]));

/** The answer as it is sent. */
export const confirming = (flipped: Flipped): Confirming => ({
  changed: Object.entries(flipped)
    .map(([n, words]) => ({ n: Number(n), words: words.trim() }))
    .toSorted((a, b) => a.n - b.n)
    .map(({ n, words }) => (words ? { n, words } : { n })),
});

/** The flipped lines that need words, because the bot offers nothing instead. */
export const unsaid = (items: DecisionItem[], flipped: Flipped): number[] =>
  confirming(flipped).changed.flatMap(({ n, words }) =>
    words || items[n - 1]?.alternative ? [] : [n],
  );

/** The two states of a line, as they stand in a sentence. The second is always called change. */
export const states = ({ keep_label: keep }: Pick<Decisions, "keep_label">): [string, string] => [
  keep.toLowerCase(),
  "change",
];

/** How many are kept and how many changed: “keep 4, change 2”. */
export function split(all: number, changed: number, [keep, change]: [string, string]): string {
  return changed === all
    ? `${change} all ${all}`
    : `${keep} ${all - changed}, ${change} ${changed}`;
}

/** The numbers as a sentence has them: 3, 5 and 6. */
export const numbersWords = (numbers: number[]): string =>
  numbers.length > 1 ? `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}` : `${numbers[0]}`;

/** What the one button says. */
export const sendWords = (all: number, changed: number, labels: [string, string]): string =>
  changed === 0 ? "Confirm all" : `Send: ${split(all, changed, labels)}`;
