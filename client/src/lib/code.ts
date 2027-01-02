import { CODE } from "@opsbot-desk/server/plain";

/* Code among words that are no Markdown, such as those of a card: what is between two backticks. */

/** A run of words, or one of code without its backticks. */
export interface Run {
  text: string;
  isCode: boolean;
}

/** Words with their code apart. A backtick without its pair stays as it was typed. */
export function runsOf(text: string): Run[] {
  // The words in parentheses are every second part.
  return text
    .split(new RegExp(`\`(${CODE})\``, "u"))
    .map((part, i) => ({ text: part, isCode: i % 2 === 1 }))
    .filter((run) => run.text);
}
