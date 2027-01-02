import type { Reference } from "../api.ts";

/*
 * What speaks against merging a pull request that GitHub would merge. The page names these before it
 * asks for a second tap, and the server takes that tap for these and for no other. Both use this file.
 */

/** More than the checks that are kept of one, with the lines below. */
export const MOST_IN_THE_WAY = 40;

const WAYS: Partial<Record<Reference["check_list"][number]["state"], string>> = {
  failed: "failed",
  cancelled: "was cancelled",
  running: "has not finished",
  // A check goes from one to the other by itself, and that is no news.
  queued: "has not finished",
};

/** One line for each check that failed or has not finished, and one for what cannot be seen. */
export function inTheWay({
  checks,
  check_list: list,
  check_count: count,
  merge,
}: Pick<Reference, "checks" | "check_list" | "check_count" | "merge">): string[] {
  const lines = list.flatMap(({ name, state }) => (WAYS[state] ? [`${name} ${WAYS[state]}`] : []));
  // The most pressing come first, so where the last one kept is in the way, those left out may be.
  if (lines.length > 0 && lines.length === list.length && count > list.length) {
    lines.push("There are more checks than are listed here");
  }
  if (lines.length === 0 && checks === "failing") lines.push("A check failed");
  if (lines.length === 0 && checks === "pending") lines.push("A check has not finished");
  if (merge?.unseen) lines.push("There may be checks that the Desk cannot read");
  return [...new Set(lines)];
}
