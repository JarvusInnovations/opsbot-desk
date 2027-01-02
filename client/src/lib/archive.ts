import type { Archived, ThreadSummary } from "@opsbot-desk/server/api";
import { age, count } from "./format.ts";

/* Chats that are out of the list: the words for them, and for what is still open in one. */

/** Where all of them are. No id of a chat looks like this. */
export const ARCHIVED = "/chat/archived";

/** "a", "a and b", "a, b and c". */
const listed = (parts: string[]): string =>
  parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");

/**
 * What is asked before a chat is archived in which something is still open, by the page's own clock.
 * Null when nothing is.
 */
export function openWords(
  { needs, owed, work }: Pick<ThreadSummary, "needs" | "owed" | "work">,
  bot: string,
  now: number,
): string | null {
  const back = needs?.later.filter((from) => Date.parse(from) <= now).length ?? 0;
  const requests = needs?.approvals.filter((ends) => Date.parse(ends) > now).length ?? 0;
  const counted: [number, string][] = [
    [needs?.asks ?? 0, "question"],
    [(needs?.steps ?? 0) + back, "step"],
    [requests, "approval request"],
  ];
  const waiting = counted.filter(([n]) => n > 0);
  const all = waiting.reduce((sum, [n]) => sum + n, 0);
  const open = [
    ...(all
      ? [`${listed(waiting.map(([n, word]) => count(n, word)))} wait${all === 1 ? "s" : ""} on you`]
      : []),
    ...(owed ? [`${bot} owes ${owed.open} here`] : []),
    ...(work ? [`${count(work.open, "worker")} ${work.open === 1 ? "is" : "are"} at it`] : []),
  ];
  return open.length ? `${listed(open)}. Archive anyway?` : null;
}

/** When a chat was archived and by whom: Archived 2d ago by you. */
export function archivedWords({ at, by }: Archived, bot: string, now: number): string {
  const past = age(at, now);
  return `Archived ${past === "now" ? "just now" : `${past} ago`} by ${by === "person" ? "you" : bot}`;
}
