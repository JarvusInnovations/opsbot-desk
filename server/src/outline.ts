import type { BotLine, PadLine } from "./api.ts";

/*
 * The body of a pad, line by line: a plain nested list, where two spaces are a level. Only what the
 * server has to know of it. The editor writes it.
 */

export interface OutlineLine extends PadLine {
  /** From 1. */
  line: number;
}

const LINE = /^( *)-(?: (?:\[([ xX])\](?: |$))?(.*)|)$/;

/** The lines of a body. One that is no line of a list, from another editor, counts as a bullet. */
export function readOutline(body: string): OutlineLine[] {
  return body.split("\n").map((raw, i) => {
    const [, indent, box, text = ""] = LINE.exec(raw) ?? [];
    if (indent === undefined) {
      const words = raw.trim();
      const depth = Math.floor((raw.length - raw.trimStart().length) / 2);
      return { line: i + 1, depth, kind: "bullet", text: words };
    }
    return {
      line: i + 1,
      depth: Math.floor(indent.length / 2),
      kind: box === undefined ? "bullet" : box === " " ? "open" : "done",
      text,
    };
  });
}

/** Those with text in them. An empty one is no line anybody wrote. */
export const writtenLines = (body: string): OutlineLine[] =>
  readOutline(body).filter(({ text }) => text.trim());

/** What the Desk or the bot put at the end of a line. The editor shows each as a tag. */
const MARKS = /(?: \^bot| \[sent\]\(\/chat\/[^\s()]+\))+$/;
export const withoutMarks = (text: string): string => text.replace(MARKS, "");

/** The end of a line's branch: the place after the last line that is under it. */
function branchEnd(lines: OutlineLine[], at: number): number {
  const depth = lines[at]?.depth ?? 0;
  let end = at + 1;
  while ((lines[end]?.depth ?? -1) > depth) end += 1;
  return end;
}

/** What goes to the bot of a pad. */
export interface Chosen {
  /** The chosen lines themselves, by their numbers, without those that only go along. */
  marked: number[];
  /** Each line as it is, without its marks. */
  lines: PadLine[];
  /** The same as a list in Markdown, in which each chosen line stands at the left. */
  text: string;
}

/**
 * Some lines with what is under them. An empty line is left out, unless something is written under it.
 * Null when one of the numbers is no line.
 */
export function chooseLines(body: string, numbers: number[]): Chosen | null {
  const all = readOutline(body).map((line) => ({ ...line, text: withoutMarks(line.text).trim() }));
  const chosen: Chosen = { marked: [], lines: [], text: "" };
  const rows: string[] = [];
  let gone = 0;
  for (const number of numbers.toSorted((a, b) => a - b)) {
    const top = all[number - 1];
    if (!top) return null;
    // It is under one that was chosen, and went along.
    if (number <= gone) continue;
    gone = branchEnd(all, number - 1);
    const branch = all.slice(number - 1, gone);
    const written = branch.filter((_, i) =>
      branch.slice(i, branchEnd(branch, i)).some(({ text }) => text),
    );
    if (!written.length) continue;
    chosen.marked.push(number);
    let level = -1;
    for (const { kind, depth, text } of written) {
      chosen.lines.push({ kind, depth, text });
      // Never more than one deeper than the line before, or it would be read as code.
      level = Math.min(depth - top.depth, level + 1);
      rows.push(`${"  ".repeat(level)}${BULLETS[kind]}${text}`.trimEnd());
    }
  }
  return { ...chosen, text: rows.join("\n") };
}

const BULLETS = { bullet: "- ", open: "- [ ] ", done: "- [x] " } as const;

/** A line that was sent, and what it said. */
export interface Sent {
  line: number;
  text: string;
}

/** The lines of a body with these numbers, as they are found again when the pad has changed. */
export const sentFrom = (body: string, numbers: number[]): Sent[] =>
  readOutline(body)
    .filter(({ line }) => numbers.includes(line))
    .map(({ line, text }) => ({ line, text: withoutMarks(text) }));

/**
 * Puts the mark at the end of each line that was sent: the one that says the same and is nearest to
 * where it was. One that no longer says it gets none.
 */
export function withSentMark(body: string, sent: Sent[], thread: string): string {
  const mark = ` [sent](/chat/${thread})`;
  const raw = body.split("\n");
  const lines = readOutline(body);
  const taken = new Set<number>();
  for (const { line: was, text } of sent) {
    const [found] = lines
      .filter((one) => !taken.has(one.line) && withoutMarks(one.text) === text)
      .toSorted((a, b) => Math.abs(a.line - was) - Math.abs(b.line - was));
    if (!found) continue;
    taken.add(found.line);
    const as = raw[found.line - 1] ?? "";
    // One from another editor that is no line of a list becomes one, as when it is typed in.
    raw[found.line - 1] = LINE.test(as)
      ? as + mark
      : `${"  ".repeat(found.depth)}- ${found.text}${mark}`;
  }
  return raw.join("\n");
}

/** Lines of the bot's at the end of a body, each with its mark. */
export function withBotLines(body: string, lines: BotLine[]): string {
  const added = lines.map(({ text, todo }) => `${BULLETS[todo ? "open" : "bullet"]}${text} ^bot`);
  return [...(body ? [body] : []), ...added].join("\n");
}

/** What the record says of its body. */
export function countLines(body: string): { lines: number; open_todos: number } {
  const written = writtenLines(body);
  return {
    lines: written.length,
    open_todos: written.filter(({ kind }) => kind === "open").length,
  };
}
