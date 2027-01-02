import { LIMITS } from "../api.ts";

const SHORT = 60;
const CUT = 44;

/** As many whole words of a line as there is room for, with a sign that there was more. */
function cutAt(line: string, room: number): string {
  let title = "";
  for (const word of line.split(/\s+/)) {
    if (title && title.length + 1 + word.length > room) break;
    title = title ? `${title} ${word}` : word;
  }
  const letters = [...title].slice(0, LIMITS.threadTitle - 1).join("");
  return `${letters.replace(/[.,;:]$/, "")}…`;
}

/** The title of a thread started from a record: the record's own, cut where it is too long for one. */
export const titleOfRecord = (title: string): string =>
  [...title].length > LIMITS.threadTitle ? cutAt(title, LIMITS.threadTitle - 1) : title;

/** A thread's title when nobody has named it: its first sentence, cut at a word. */
export function titleFrom(text: string, files: number): string {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  if (!line) return files === 1 ? "1 attachment" : `${files} attachments`;
  const sentence = line.split(/[.!?](?:\s|$)/)[0] ?? "";
  if (sentence && sentence.length <= SHORT) {
    return /[?]/.test(line[sentence.length] ?? "") ? `${sentence}?` : sentence;
  }
  return cutAt(line, CUT);
}
