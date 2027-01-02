import type { Reference, ReferenceCheck } from "@opsbot-desk/server/api";
import { itemAt, keyOf, nameOf } from "@opsbot-desk/server/references";
import { createContext } from "react";

/*
 * How pull requests and issues stand. The page keeps each once (desk.ts), whichever chat names it, so
 * every link, card and list of an item says the same and changes with the others.
 */

export type References = Readonly<Record<string, Reference>>;

export const NO_REFERENCES: References = {};

export const ReferencesContext = createContext<References>(NO_REFERENCES);

/** Takes in what arrived, in any order: an older copy never replaces a newer one. */
export function withReferences(known: References, found: Reference[]): References {
  const newer = found.filter((reference) => {
    const other = known[keyOf(reference)];
    // With another id it is from a store that was put in the place of the one before.
    return !other || other.id !== reference.id || other.rev < reference.rev;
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

/** How an item stands, one thing after another: Open, Conflicts, Checks passing, Approved. */
export function standing({
  state,
  checks,
  review,
  conflicts = false,
}: Pick<Reference, "state" | "checks" | "review"> &
  Partial<Pick<Reference, "conflicts">>): string[] {
  return [
    STATES[state],
    conflicts && "Conflicts",
    checks && CHECKS[checks],
    review && REVIEWS[review],
  ].filter((words) => typeof words === "string");
}

/** The pull request an address leads to, when it is known how it stands. */
export function pullAt(address: string, known: References): Reference | null {
  const item = itemAt(address);
  const reference = item?.type === "pr" ? known[keyOf(item)] : undefined;
  return reference?.type === "pr" && reference.state !== "unknown" ? reference : null;
}

/**
 * What was merged of the pull requests that these addresses lead to, in words. One that cannot be
 * read counts as not merged. Null when none was.
 */
export function mergedWords(
  addresses: string[],
  known: References,
): { words: string; isAll: boolean } | null {
  const keys = new Map(
    addresses.flatMap((address) => {
      const item = itemAt(address);
      return item?.type === "pr" ? [[keyOf(item), address] as const] : [];
    }),
  );
  const merged = [...keys.values()]
    .map((address) => pullAt(address, known))
    .filter((reference) => reference?.state === "merged");
  const [first] = merged;
  if (!first) {
    return null;
  }
  if (keys.size === 1) {
    return { words: `${nameOf(first, first.tag)} is merged.`, isAll: true };
  }
  const isAll = merged.length === keys.size;
  const verb = merged.length === 1 ? "is" : "are";
  return {
    words: `${isAll ? "All" : `${merged.length} of`} ${keys.size} pull requests ${verb} merged.`,
    isAll,
  };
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
