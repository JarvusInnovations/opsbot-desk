import { LIMITS } from "../api.ts";

const SHORT = 60;
const CUT = 44;

/** A thread's title when nobody has named it: its first sentence, cut at a word. */
export function titleFrom(text: string, files: number): string {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  if (!line) return files === 1 ? "1 attachment" : `${files} attachments`;
  const sentence = line.split(/[.!?](?:\s|$)/)[0] ?? "";
  if (sentence && sentence.length <= SHORT) {
    return /[?]/.test(line[sentence.length] ?? "") ? `${sentence}?` : sentence;
  }
  let title = "";
  for (const word of line.split(/\s+/)) {
    if (title && title.length + 1 + word.length > CUT) break;
    title = title ? `${title} ${word}` : word;
  }
  return `${title.slice(0, LIMITS.threadTitle - 1).replace(/[.,;:]$/, "")}…`;
}
