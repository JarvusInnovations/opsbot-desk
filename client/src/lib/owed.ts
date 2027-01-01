import {
  NUDGE_AGAIN_MS,
  type NeedsItem,
  type Owed,
  type ThreadSummary,
} from "@opsbot-desk/server/api";
import { createContext } from "react";
import { count } from "./format.ts";
import type { ItemsView } from "./needs.ts";
import { span } from "./work.ts";

/*
 * What the bot owes: when it is stale, and the words for it. It is open and needs nobody, so none of
 * it is in what needs the person.
 */

/** Where the whole of it is. No id of a chat looks like this. */
export const OWED = "/chat/owed";

const MINUTE = 60_000;

/** What everything that shows it has to know: the bot's name, and after how long it is stale. */
export const OwedContext = createContext({ bot: "Assistant", staleMs: 120 * MINUTE });

/** How long something has lasted, as short as it goes: 35 min, 3 h, 2 d. */
export function lasting(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / MINUTE));
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

export const isStaleSince = (since: string, now: number, staleMs: number): boolean =>
  now - Date.parse(since) >= staleMs;

/** For the row of a chat: what is seen, and what a screen reader says. Null when nothing is owed. */
export function owedLine(
  owed: ThreadSummary["owed"],
  now: number,
  { bot, staleMs }: { bot: string; staleMs: number },
): { text: string; words: string; isStale: boolean } | null {
  if (!owed) {
    return null;
  }
  const { open, since } = owed;
  const text = `owes ${open}`;
  const words = `${bot} owes ${count(open, "thing")} here`;
  if (!isStaleSince(since, now, staleMs)) {
    return { text, words, isStale: false };
  }
  const age = lasting(now - Date.parse(since));
  const which = open > 1 ? "the oldest for" : "for";
  return { text: `${text} · ${age}`, words: `${words}, ${which} ${age}`, isStale: true };
}

/** All of it in groups, what is stale first. One with nothing in it is left out. */
export function owedGroups(items: NeedsItem[], now: number, staleMs: number) {
  const time = span(staleMs);
  const isStale = ({ since }: NeedsItem) => isStaleSince(since, now, staleMs);
  return [
    { name: `For ${time} or more`, items: items.filter(isStale) },
    { name: `For less than ${time}`, items: items.filter((item) => !isStale(item)) },
  ].filter((group) => group.items.length > 0);
}

/** The section and the view of it, by the name this Desk gives the bot. */
export const owedView = (bot: string, staleMs: number): ItemsView => ({
  name: `${bot} owes`,
  path: OWED,
  isForPerson: false,
  empty: `${bot} owes you nothing.`,
  groups: (items, now) => owedGroups(items, now, staleMs),
});

/** How the last nudge is said, and whether there can be another. */
export function nudgeLine(
  nudged: Owed["nudged"],
  now: number,
): { words: string; canAgain: boolean } | null {
  if (!nudged) {
    return null;
  }
  const past = now - Date.parse(nudged.at);
  return {
    words: past < MINUTE ? "Nudged just now" : `Nudged ${lasting(past)} ago`,
    canAgain: past >= NUDGE_AGAIN_MS,
  };
}
