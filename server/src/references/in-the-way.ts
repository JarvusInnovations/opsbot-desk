import type { Mergeable, Reference } from "../api.ts";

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

/** What is merged and into what, for the button and for every other place. From GitHub's words alone. */
export const mergeName = ({ repo, number, base }: Pick<Mergeable, "repo" | "number" | "base">) =>
  `${repo} #${number} into ${base}`;

/** One line for each check that failed or has not finished, and for all else that the person should know. */
export function inTheWay({
  checks,
  check_list: list,
  check_count: count,
  review,
  merge,
}: Pick<Reference, "checks" | "check_list" | "check_count" | "review" | "merge">): string[] {
  const lines = list.flatMap(({ name, state }) => (WAYS[state] ? [`${name} ${WAYS[state]}`] : []));
  // The most pressing come first, so where the last one kept is in the way, those left out may be.
  if (lines.length > 0 && lines.length === list.length && count > list.length) {
    lines.push("There are more checks than are listed here");
  }
  if (lines.length === 0 && checks === "failing") lines.push("A check failed");
  if (lines.length === 0 && checks === "pending") lines.push("A check has not finished");
  if (list.length > 0 && list.every(({ state }) => state === "skipped")) {
    lines.push("Every check was skipped");
  }
  if (merge?.unchecked) lines.push("No checks have run on this commit");
  if (merge?.unseen) lines.push("There may be checks that the Desk cannot read");
  if (review === "changes_requested") lines.push("A reviewer asked for changes");
  if (merge?.reviews_unseen) lines.push("There may be reviews that the Desk cannot read");
  return [...new Set(lines)];
}
