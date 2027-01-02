/*
 * How another thread is named in words: `thread:<id>`, and `thread:<id>#<message>` for one message in
 * it. It is the way a record is named (record-names.ts). Both sides read it here.
 */

export interface ThreadPlace {
  thread: string;
  message: string | null;
}

const ID = "[0-9a-f]{20}";
const NAME = new RegExp(
  `(?<![\\p{L}\\p{N}_:/.@=+-])thread:(?<thread>${ID})(?:#(?<message>${ID}))?(?![\\p{L}\\p{N}_])`,
  "gu",
);
/** An address of a thread, on whatever Desk. The page knows which addresses are its own. */
const ADDRESS = new RegExp(`/chat/(${ID})(?:\\?(?:m|at)=(${ID}))?(?![\\p{L}\\p{N}_])`, "gu");

/** The threads that words name, and where in them. */
export const threadsIn = (text: string): (ThreadPlace & { index: number; length: number })[] =>
  [...text.matchAll(NAME)].map(({ 0: whole, index, groups }) => ({
    thread: groups?.thread ?? "",
    message: groups?.message ?? null,
    index,
    length: whole.length,
  }));

/** The same with the threads whose address is in them, each place as often as it is there. */
export const placesIn = (text: string): ThreadPlace[] => [
  ...threadsIn(text),
  ...[...text.matchAll(ADDRESS)].map(([, thread = "", message]) => ({
    thread,
    message: message ?? null,
  })),
];

/** How one is written. */
export const threadName = ({ thread, message }: ThreadPlace): string =>
  `thread:${thread}${message ? `#${message}` : ""}`;

/** What a thread that is not there is called. */
export const UNKNOWN = "unknown thread";

/** Words for where there can be no link, such as a notification: each thread by what it is called. */
export function withTitles(text: string, titleOf: (thread: string) => string | null): string {
  let said = "";
  let from = 0;
  for (const { thread, index, length } of threadsIn(text)) {
    const title = titleOf(thread);
    said += `${text.slice(from, index)}${title === null ? UNKNOWN : `“${title}”`}`;
    from = index + length;
  }
  return said + text.slice(from);
}
