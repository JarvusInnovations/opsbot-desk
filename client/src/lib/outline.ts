import { isLinkable } from "./address.ts";

/*
 * The body of a pad as the editor has it: lines, and what each key does to them. It knows of no
 * browser. A body is a plain nested list, where two spaces are a level, and server/src/outline.ts
 * reads it the same way. A line that nobody touched is written back as it was found, byte for byte.
 */

export type LineKind = "bullet" | "open" | "done";

export interface Line {
  /** Only for the page. It stays with the line wherever it moves. */
  id: number;
  /** From 0. */
  depth: number;
  kind: LineKind;
  /** What the person typed. Never with a line break. */
  text: string;
  /** What the Desk or the bot put at its end, as it stands in the body: ` ^bot [sent](/chat/a1)`. */
  marks: string;
  /** How it was written in the body it was read from. Gone once it was changed. */
  raw?: string;
}

/** Where the person types: a line, and what is selected in its text. */
export interface Cursor {
  line: number;
  from: number;
  to: number;
}

/** What every key takes and gives. The same one back means that nothing was changed. */
export interface Outline {
  lines: Line[];
  cursor: Cursor | null;
}

const LINE = /^( *)-(?: (?:\[([ xX])\](?: |$))?(.*)|)$/u;
const BOT = " ^bot";
const MARKS = /(?: \^bot| \[sent\]\(\/chat\/[^\s()]+\))+$/u;
/** A box at the start of a bullet's words would be read as a todo the next time. */
const BOX = /^\[([ xX])\] /u;
const BREAKS = /[\r\n\u2028\u2029]+/gu;

let made = 0;
const nextId = () => {
  made += 1;
  return made;
};

const isDone = (box: string) => box !== " ";

export function readLines(body: string): Line[] {
  return body.split("\n").map((raw) => {
    const [, space, box, words = ""] = LINE.exec(raw) ?? [];
    if (space === undefined) {
      // No line of a list, from another editor.
      const depth = Math.floor((raw.length - raw.trimStart().length) / 2);
      return { id: nextId(), depth, kind: "bullet", text: raw.trim(), marks: "", raw };
    }
    const marks = MARKS.exec(words)?.[0] ?? "";
    return {
      id: nextId(),
      depth: Math.floor(space.length / 2),
      kind: box === undefined ? "bullet" : isDone(box) ? "done" : "open",
      text: words.slice(0, words.length - marks.length),
      marks,
      raw,
    };
  });
}

const BULLETS: Record<LineKind, string> = { bullet: "- ", open: "- [ ] ", done: "- [x] " };

const writeLine = ({ raw, depth, kind, text, marks }: Line): string =>
  raw ?? `${"  ".repeat(depth)}${BULLETS[kind]}${text}${marks}`;

/** What a pad with nothing in it looks like: one empty line that no body has. */
const isBlank = ({ raw = "", depth, kind, text, marks }: Line) =>
  !raw && depth === 0 && kind === "bullet" && !text && !marks;

/** The lines that are in the body: all but the one of a blank pad, and breaks at the two ends. */
export function keptLines(lines: Line[]): Line[] {
  const [first] = lines;
  if (!first || (lines.length === 1 && isBlank(first))) {
    return [];
  }
  const from = lines.findIndex(writeLine);
  return from < 0 ? [] : lines.slice(from, lines.findLastIndex(writeLine) + 1);
}

/** The body, without line breaks at its two ends, as the server keeps it. */
export const writeLines = (lines: Line[]): string => keptLines(lines).map(writeLine).join("\n");

const cursorAt = (line: number, from: number, to = from): Cursor => ({ line, from, to });

/** What the server put into a body by itself. */
export interface Additions {
  /** Marks, by the line they are on. */
  marked: Map<number, { known: Line; saved: Line }>;
  /** Lines of the bot's at the end. */
  lines: Line[];
}

/** What is new in a saved body, beside the lines that are known. Null when it was changed otherwise. */
export function additionsTo(known: Line[], body: string): Additions | null {
  const before = keptLines(known);
  const saved = keptLines(readLines(body));
  const lines = saved.slice(before.length);
  if (saved.length < before.length || lines.some(({ marks }) => !marks.startsWith(BOT))) {
    return null;
  }
  const marked: Additions["marked"] = new Map();
  for (const [i, line] of before.entries()) {
    const now = saved[i] as Line;
    if (writeLine(line) === writeLine(now)) {
      continue;
    }
    const isSame = now.text === line.text && now.kind === line.kind && now.depth === line.depth;
    if (!isSame || !now.marks.startsWith(line.marks)) {
      return null;
    }
    marked.set(line.id, { known: line, saved: now });
  }
  return { marked, lines };
}

/** The same lines with what the server put in, also where they have changed since or had yet to. */
export function withAdditions(outline: Outline, { marked, lines: added }: Additions): Outline {
  if (marked.size === 0 && added.length === 0) {
    return outline;
  }
  const last = added.at(-1);
  if (last && keptLines(outline.lines).length === 0) {
    // They take the place of the one empty line of a blank pad, and the cursor comes after them.
    return { lines: added, cursor: outline.cursor && cursorAt(last.id, last.text.length) };
  }
  const lines = outline.lines.map((line) => {
    const { known, saved } = marked.get(line.id) ?? {};
    if (!known || !saved) {
      return line;
    }
    return writeLine(line) === writeLine(known)
      ? { ...saved, id: line.id }
      : changed(line, { marks: line.marks + saved.marks.slice(known.marks.length) });
  });
  return { ...outline, lines: [...lines, ...added] };
}

/** A line with a change to it. Words that begin with a box make it a todo. */
function changed(line: Line, change: Partial<Omit<Line, "id" | "raw">>): Line {
  const { raw: _, ...next } = { ...line, ...change };
  const box = next.kind === "bullet" ? BOX.exec(next.text) : null;
  if (box?.[1]) {
    return {
      ...next,
      kind: isDone(box[1]) ? "done" : "open",
      text: next.text.slice(box[0].length),
    };
  }
  return next;
}

export const newLine = (line: Omit<Line, "id" | "raw">): Line =>
  changed({ id: nextId(), ...line }, {});

export const deeper = (line: Line, by: number): Line =>
  by === 0 ? line : changed(line, { depth: Math.max(0, line.depth + by) });

/** The end of a line's branch: the index after the last line that is under it. */
export function branchEnd(lines: Line[], at: number): number {
  const depth = lines[at]?.depth ?? 0;
  let end = at + 1;
  while ((lines[end]?.depth ?? -1) > depth) {
    end += 1;
  }
  return end;
}

/** The line the cursor is in, and its place. Null without a cursor. */
function here({ lines, cursor }: Outline) {
  const at = cursor ? lines.findIndex(({ id }) => id === cursor.line) : -1;
  const line = lines[at];
  return line && cursor ? { at, line, cursor } : null;
}

/** The branch at a place, moved in or out as a whole. */
const shifted = (lines: Line[], at: number, by: number): Line[] => {
  const end = branchEnd(lines, at);
  return lines.map((line, i) => (i >= at && i < end ? deeper(line, by) : line));
};

const isEmpty = ({ text, marks }: Line) => !text && !marks;

/** A todo with nothing in it is no todo any more once it was moved in or out. */
export const asBullet = (lines: Line[], at: number): Line[] => {
  const line = lines[at];
  return line && isEmpty(line) && line.kind !== "bullet"
    ? lines.with(at, changed(line, { kind: "bullet" }))
    : lines;
};

export function indent(outline: Outline): Outline {
  const { at, line } = here(outline) ?? {};
  const above = at ? outline.lines[at - 1] : undefined;
  if (at === undefined || !line || !above || line.depth > above.depth) {
    return outline;
  }
  return { ...outline, lines: asBullet(shifted(outline.lines, at, 1), at) };
}

export function outdent(outline: Outline): Outline {
  const { at, line } = here(outline) ?? {};
  if (at === undefined || !line?.depth) {
    return outline;
  }
  return { ...outline, lines: asBullet(shifted(outline.lines, at, -1), at) };
}

const NEXT: Record<LineKind, LineKind> = { bullet: "open", open: "done", done: "bullet" };

/** Bullet, open todo, done, bullet. */
export function cycle(outline: Outline): Outline {
  const { at, line } = here(outline) ?? {};
  if (at === undefined || !line) {
    return outline;
  }
  return { ...outline, lines: outline.lines.with(at, changed(line, { kind: NEXT[line.kind] })) };
}

/** A tap on the box of a todo. The cursor stays where it is. */
export function toggle(outline: Outline, id: number): Outline {
  const at = outline.lines.findIndex((line) => line.id === id);
  const line = outline.lines[at];
  if (!line || line.kind === "bullet") {
    return outline;
  }
  const kind = line.kind === "open" ? "done" : "open";
  return { ...outline, lines: outline.lines.with(at, changed(line, { kind })) };
}

/** The person takes the bot's mark off a line. */
export function unmark(outline: Outline, id: number): Outline {
  const at = outline.lines.findIndex((line) => line.id === id);
  const line = outline.lines[at];
  if (!line?.marks.startsWith(BOT)) {
    return outline;
  }
  const marks = line.marks.slice(BOT.length);
  return { ...outline, lines: outline.lines.with(at, changed(line, { marks })) };
}

/** Whether the bot wrote it, as far as its mark says. */
export const isBots = ({ marks }: Line): boolean => marks.startsWith(BOT);

/**
 * Enter. In the words it splits the line, and what is under it goes with the second part. At the end
 * it makes a new line beside this one, after what is under it. At the start the new one is above. An
 * empty line goes one level out instead, and at the left edge an empty todo becomes a bullet. What is
 * new after a todo is an open one, also after one that is done.
 */
export function enter(outline: Outline): Outline {
  const { at, line, cursor } = here(outline) ?? {};
  if (at === undefined || !line || !cursor) {
    return outline;
  }
  const { lines } = outline;
  const { depth, kind, text } = line;
  if (isEmpty(line)) {
    if (depth > 0) {
      return outdent(outline);
    }
    return kind === "bullet" ? outline : { ...outline, lines: asBullet(lines, at) };
  }
  const before = text.slice(0, cursor.from);
  const after = text.slice(cursor.to);
  const next = kind === "bullet" ? kind : "open";
  const empty = { depth, kind: next, text: "", marks: "" } as const;
  if (!after) {
    const fresh = newLine(empty);
    const end = branchEnd(lines, at);
    const kept = before === text ? line : changed(line, { text: before });
    return {
      lines: [...lines.slice(0, at), kept, ...lines.slice(at + 1, end), fresh, ...lines.slice(end)],
      cursor: cursorAt(fresh.id, 0),
    };
  }
  if (!before) {
    const kept = after === text ? line : changed(line, { text: after });
    return {
      lines: [...lines.slice(0, at), newLine(empty), kept, ...lines.slice(at + 1)],
      cursor: cursorAt(line.id, 0),
    };
  }
  const second = newLine({ depth, kind: next, text: after, marks: "" });
  return {
    lines: lines.toSpliced(at, 1, changed(line, { text: before }), second),
    cursor: cursorAt(second.id, 0),
  };
}

/** The bot's mark once, and then every link of both. */
function bothMarks(one: string, other: string): string {
  const sent = `${one}${other}`.replaceAll(" ^bot", "");
  return one && other && `${one}${other}`.includes(" ^bot") ? ` ^bot${sent}` : `${one}${other}`;
}

/** Puts a line at the end of the one above. What is under it stays under it. */
function joined({ lines }: Outline, at: number): Outline | null {
  const above = lines[at - 1];
  const line = lines[at];
  if (!above || !line) {
    return null;
  }
  const end = branchEnd(lines, at);
  const by = above.depth - line.depth;
  // An empty line gives way, and the other stays what it is.
  const isAboveEmpty = isEmpty(above);
  const one = isAboveEmpty
    ? deeper(line, by)
    : isEmpty(line)
      ? above
      : changed(above, {
          text: above.text + line.text,
          marks: bothMarks(above.marks, line.marks),
        });
  const under = lines.slice(at + 1, end).map((child) => deeper(child, by));
  return {
    lines: [...lines.slice(0, at - 1), one, ...under, ...lines.slice(end)],
    cursor: cursorAt(one.id, above.text.length),
  };
}

/** Backspace at the start of a line. Anywhere else the browser does it. */
export function backspace(outline: Outline): Outline {
  const { at, line, cursor } = here(outline) ?? {};
  if (at === undefined || !line || cursor?.from !== 0 || cursor.to !== 0) {
    return outline;
  }
  if (isEmpty(line) && line.depth > 0) {
    return outdent(outline);
  }
  if (at === 0) {
    // A phone has no other key to take away an empty first line.
    return (isEmpty(line) && joined(outline, 1)) || outline;
  }
  return joined(outline, at) ?? outline;
}

/** Delete at the end of a line: the next one joins it. */
export function deleteForward(outline: Outline): Outline {
  const { at, line, cursor } = here(outline) ?? {};
  if (at === undefined || !line || cursor?.from !== line.text.length || cursor.to !== cursor.from) {
    return outline;
  }
  return joined(outline, at + 1) ?? outline;
}

/**
 * Moves a line with what is under it past the one beside it, and keeps how deep it is. The first of a
 * branch goes to the end of the branch before, and the last to the beginning of the one after.
 */
export function move(outline: Outline, step: -1 | 1): Outline {
  const { at, line } = here(outline) ?? {};
  if (at === undefined || !line) {
    return outline;
  }
  const { lines } = outline;
  const end = branchEnd(lines, at);
  const branch = lines.slice(at, end);
  const rest = [...lines.slice(0, at), ...lines.slice(end)];
  let to: number;
  if (step < 0) {
    to = at - 1;
    while ((rest[to]?.depth ?? -1) > line.depth) {
      to -= 1;
    }
  } else {
    to = (rest[at]?.depth ?? -1) === line.depth ? branchEnd(rest, at) : at + 1;
  }
  // What it lands under has to be there.
  if (to < 0 || to > rest.length || line.depth > (rest[to - 1]?.depth ?? -1) + 1) {
    return outline;
  }
  return { ...outline, lines: rest.toSpliced(to, 0, ...branch) };
}

/** A line of text that came from elsewhere. */
interface Pasted {
  depth: number;
  kind: LineKind;
  text: string;
  marks: string;
  hasMarker: boolean;
}

const PASTED = /^([ \t]*)([-*+•] +(?=\S)|[-*+•]$)?(?:\[([ xX])\](?: +|$))?(.*)$/u;
const TAB = 4;

/** The lines of a text, by their own indentation. Empty ones are left out. */
function pastedLines(text: string): Pasted[] {
  const levels: number[] = [];
  return text
    .split(/\r\n|[\r\n\u2028\u2029]/u)
    .filter((line) => line.trim())
    .map((line) => {
      const [, space = "", marker, box, rest = ""] = PASTED.exec(line) ?? [];
      const width = [...space].reduce((sum, one) => sum + (one === "\t" ? TAB : 1), 0);
      while (levels.length > 0 && (levels.at(-1) ?? 0) >= width) {
        levels.pop();
      }
      levels.push(width);
      const marks = MARKS.exec(rest)?.[0] ?? "";
      return {
        depth: levels.length - 1,
        kind: box === undefined ? "bullet" : isDone(box) ? "done" : "open",
        text: rest.slice(0, rest.length - marks.length).trimEnd(),
        marks,
        hasMarker: marker !== undefined || box !== undefined,
      };
    });
}

/**
 * Text with line breaks becomes lines, under each other as it has them. Null: it is plain words for
 * one line, which the browser puts in by itself.
 */
export function paste(outline: Outline, text: string): Outline | null {
  const { at, line, cursor } = here(outline) ?? {};
  const found = pastedLines(text);
  const [first, ...more] = found;
  if (at === undefined || !line || !cursor || !first) {
    return null;
  }
  const isBare = isEmpty(line);
  if (more.length === 0 && !(first.hasMarker && isBare) && !/[\r\n]/u.test(text)) {
    return null;
  }
  const before = line.text.slice(0, cursor.from);
  const after = line.text.slice(cursor.to);
  const top = changed(line, {
    text: before + first.text,
    marks: more.length > 0 ? bothMarks(line.marks, first.marks) : line.marks || first.marks,
    ...(isBare && first.hasMarker ? { kind: first.kind } : {}),
  });
  const fresh = more.map(({ depth, kind, text: words, marks }) =>
    newLine({ depth: line.depth + depth, kind, text: words, marks }),
  );
  // What was behind the cursor goes behind the last of them.
  const last = fresh.at(-1) ?? top;
  const end = last.text.length;
  const all = [top, ...fresh];
  if (after) {
    all.splice(-1, 1, changed(last, { text: last.text + after }));
  }
  return { lines: outline.lines.toSpliced(at, 1, ...all), cursor: cursorAt(last.id, end) };
}

/**
 * The text of a line as it became in its box, whatever put it there. A phone's keyboard may send no
 * key for Enter, and then there is a line break in the text. While the keyboard still composes a
 * word, the text is only taken as it is: to change it would break the word.
 */
export function typed(
  outline: Outline,
  id: number,
  value: string,
  caret: number,
  isComposing = false,
): Outline {
  const at = outline.lines.findIndex((line) => line.id === id);
  const line = outline.lines[at];
  if (!line) {
    return outline;
  }
  const broken = /\r\n|[\r\n\u2028\u2029]/u.exec(value);
  if (broken) {
    const before = value.slice(0, broken.index);
    const after = value.slice(broken.index + broken[0].length).replaceAll(BREAKS, " ");
    const whole = before + after;
    const one = whole === line.text ? line : changed(line, { text: whole });
    return enter({
      lines: outline.lines.with(at, one),
      cursor: cursorAt(id, before.length),
    });
  }
  if (isComposing) {
    const { raw: _, ...bare } = line;
    return value === line.text
      ? outline
      : {
          lines: outline.lines.with(at, { ...bare, text: value }),
          cursor: cursorAt(id, caret),
        };
  }
  if (value === line.text && !(line.kind === "bullet" && BOX.test(value))) {
    return outline;
  }
  const next = changed(line, { text: value });
  // A box that was typed is no longer part of the words.
  const gone = value.length - next.text.length;
  return {
    lines: outline.lines.with(at, next),
    cursor: cursorAt(id, Math.max(0, caret - gone)),
  };
}

/** The line above or below the one the cursor is in. */
export function beside(outline: Outline, step: -1 | 1): Line | null {
  const at = here(outline)?.at;
  return at === undefined ? null : (outline.lines[at + step] ?? null);
}

// ------------------------------------------------------------------------- what is in a line

/** A web or mail address in the text of a line. */
export interface Address {
  from: number;
  to: number;
  href: string;
}

const ADDRESS = /(?:https?:\/\/|mailto:)[^\s<>"]+/giu;
/** What ends a sentence after an address, and is no part of it. */
const AFTER = /[.,;:!?'’”]+$/u;

/** Whether its last bracket closes one that is not in it. */
function closesMore(text: string): boolean {
  const close = text.slice(-1);
  const count = (one: string) => text.split(one).length;
  return count(close) > count(close === ")" ? "(" : "[");
}

export function addressesIn(text: string): Address[] {
  return [...text.matchAll(ADDRESS)].flatMap(({ 0: whole, index }) => {
    let href = whole.replace(AFTER, "");
    // A bracket that was opened before the address closes after it.
    while (/[)\]]$/u.test(href) && closesMore(href)) {
      href = href.slice(0, -1).replace(AFTER, "");
    }
    return isLinkable(href) ? [{ from: index, to: index + href.length, href }] : [];
  });
}

/** The text with its addresses apart. */
export function piecesOf(text: string): { from: number; text: string; href?: string }[] {
  let from = 0;
  const pieces: { from: number; text: string; href?: string }[] = [];
  for (const { from: start, to, href } of addressesIn(text)) {
    pieces.push(
      { from, text: text.slice(from, start) },
      { from: start, text: text.slice(start, to), href },
    );
    from = to;
  }
  return [...pieces, { from, text: text.slice(from) }].filter((piece) => piece.text);
}

/** One mark at the end of a line, as a tag says it. */
export interface Mark {
  words: string;
  /** The chat a sent line went to. */
  path?: string;
}

export const marksOf = (marks: string): Mark[] =>
  [...marks.matchAll(/ \^bot| \[sent\]\((\/chat\/[^\s()]+)\)/gu)].map(({ 1: path }) =>
    path ? { words: "Sent", path } : { words: "Bot" },
  );

export const KIND_WORDS: Record<LineKind, string> = {
  bullet: "bullet",
  open: "open todo",
  done: "done todo",
};

/** All that stands after the bullet and the box, as the server gives it. */
export const wordsOfLine = ({ text, marks }: Line): string => text + marks;

/** The same words, apart. */
export function withoutMarks(words: string): { text: string; marks: string } {
  const marks = MARKS.exec(words)?.[0] ?? "";
  return { text: words.slice(0, words.length - marks.length), marks };
}

/** New lines, where those that are the same at the beginning and the end stay the lines they were. */
export function withKnownLines(known: Line[], lines: Line[]): Line[] {
  const isSame = (one?: Line, other?: Line) => one && other && writeLine(one) === writeLine(other);
  const next = [...lines];
  const shorter = Math.min(known.length, lines.length);
  let top = 0;
  while (top < shorter && isSame(known[top], lines[top])) {
    next[top] = known[top] as Line;
    top += 1;
  }
  for (let i = 1; i <= shorter - top && isSame(known.at(-i), lines.at(-i)); i += 1) {
    next[lines.length - i] = known.at(-i) as Line;
  }
  return next;
}
