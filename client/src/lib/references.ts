import type { Reference, ReferenceCheck } from "@opsbot-desk/server/api";
import { keyOf } from "@opsbot-desk/server/references";
import { createContext } from "react";

/*
 * How the pull requests and issues of the open chat stand. The page keeps each once, so every link
 * and the card of an item say the same and change together.
 */

export type References = Readonly<Record<string, Reference>>;

export const NO_REFERENCES: References = {};

export const ReferencesContext = createContext<References>(NO_REFERENCES);

/** Takes in what arrived, in any order: an older copy never replaces a newer one. */
export function withReferences(known: References, found: Reference[]): References {
  const newer = found.filter((reference) => {
    const other = known[keyOf(reference)];
    return !other || other.rev < reference.rev;
  });
  return newer.length > 0
    ? { ...known, ...Object.fromEntries(newer.map((reference) => [keyOf(reference), reference])) }
    : known;
}

const STATES: Record<Reference["state"], string> = {
  unknown: "State not known",
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed, not merged",
  done: "Closed as done",
  not_planned: "Closed as not planned",
};
const CHECKS = {
  passing: "Checks passing",
  failing: "Checks failing",
  pending: "Checks running",
};
export const REVIEWS = {
  approved: "Approved",
  changes_requested: "Changes requested",
  waiting: "Review requested",
};

export const isEnded = ({ state }: Pick<Reference, "state">): boolean =>
  state !== "unknown" && state !== "open" && state !== "draft";

/** How an item stands, one thing after another: Open, Checks passing, Approved. */
export function standing({
  state,
  checks,
  review,
}: Pick<Reference, "state" | "checks" | "review">): string[] {
  return [STATES[state], checks && CHECKS[checks], review && REVIEWS[review]].filter(
    (words) => words !== null,
  );
}

const MOST_ROWS = 8;
const WORTH_A_LIST = new Set<ReferenceCheck["state"]>(["failed", "cancelled", "running", "queued"]);

/**
 * The checks a card lists, in the server's order, and how many more there are. None when all of
 * them have passed: the line above says so.
 */
export function checksShown({
  check_list: list,
  check_count: count,
}: Pick<Reference, "check_list" | "check_count">): { rows: ReferenceCheck[]; more: number } {
  if (!list.some(({ state }) => WORTH_A_LIST.has(state))) {
    return { rows: [], more: 0 };
  }
  const rows = list.slice(0, MOST_ROWS);
  return { rows, more: count - rows.length };
}
