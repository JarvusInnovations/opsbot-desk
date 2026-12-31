/** More words than this narrow a search no further, and each one costs a scan. */
const MOST_WORDS = 10;

/**
 * The words a search looks for: each once, the first ten, and no single letters unless there is
 * nothing else. Every message holds most letters, so a search for a letter reads everything.
 */
export function searchWords(query: string): string[] {
  const typed =
    query
      .normalize("NFC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const words = [...new Set(typed)];
  const long = words.filter((word) => [...word].length > 1);
  return long.length ? long.slice(0, MOST_WORDS) : words.slice(-1);
}

/** The words as an FTS5 query. Only the last is a beginning: it is the one still being typed. */
export const matchAll = (words: string[]): string =>
  words.map((word, i) => (i === words.length - 1 ? `"${word}"*` : `"${word}"`)).join(" ");
