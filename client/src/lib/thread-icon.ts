import type { ThreadSummary } from "@opsbot-desk/server/api";

/** Things and not faces, far apart in shape and color, so each can be told from the rest in a list. */
const THINGS = [
  "🚲",
  "🏕️",
  "🗺️",
  "📦",
  "🧾",
  "🎟️",
  "🌱",
  "🔧",
  "📷",
  "🍲",
  "🎸",
  "✈️",
  "🏠",
  "📚",
  "🧵",
  "🪴",
  "⚓",
  "🔑",
  "🧊",
  "🎈",
  "🚪",
  "🥕",
  "🪁",
  "🧲",
];

/** How many are offered: one row on a phone. */
const OFFERED = 8;
/** How many of those may be ones the person chose before, so there is always something new. */
const CHOSEN = 4;

/**
 * What the picker offers for a chat: what the person chose for others, the latest first, and then
 * things that no chat in the list has.
 */
export function offeredIcons(id: string, threads: ThreadSummary[]): string[] {
  const others = threads.filter((thread) => thread.id !== id);
  const taken = new Set(others.map((thread) => thread.icon));
  const chosen = new Set(
    others.flatMap(({ icon, icon_by: by }) => (icon && by === "person" ? [icon] : [])),
  );
  return [...[...chosen].slice(0, CHOSEN), ...THINGS.filter((thing) => !taken.has(thing))].slice(
    0,
    OFFERED,
  );
}
