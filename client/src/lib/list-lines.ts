/*
 * What a new line and Tab do in a list that is typed as Markdown in the box to write in. It knows of
 * no browser.
 */

/** Takes the place of the text between two offsets. The cursor then stands after what was put in. */
export interface Change {
  from: number;
  to: number;
  insert: string;
}

/** Indent, bullet or number with its sign, the space after it, and a checkbox. */
const ITEM = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\](?:[ \t]+|$))?/u;
/** The start or the end of a block of code, which can be in an item itself. */
const FENCE = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/u;

/** The sign that opened the block of code which is open after this line, given the one before it. */
function codeAfter(open: string | null, line: string): string | null {
  const [, fence = "", rest = ""] = FENCE.exec(line) ?? [];
  if (open === null) {
    // With a backtick after it, it is code within a line.
    return fence && !(fence.startsWith("`") && rest.includes("`")) ? fence : null;
  }
  return fence.startsWith(open) && !rest.trim() && /^[ \t]*[`~]/u.test(line) ? null : open;
}

/** Whether a block of code is open at the end of the text. */
const isInCode = (text: string): boolean => text.split("\n").reduce(codeAfter, null) !== null;

/** The indent one level out: that of the nearest item above with less, or else two spaces less. */
function outdented(indent: string, above: string): string {
  const outer = above
    .split("\n")
    .map((line) => ITEM.exec(line)?.[1])
    .findLast((other) => other !== undefined && other.length < indent.length);
  return outer ?? indent.replace(/(?: {1,2}|\t)$/u, "");
}

/** What a new line changes at this selection, or null where it is only a new line. */
export function newLineInList(text: string, start: number, end: number): Change | null {
  const from = text.slice(0, start).lastIndexOf("\n") + 1;
  const next = text.indexOf("\n", end);
  const to = next === -1 ? text.length : next;
  const item = ITEM.exec(text.slice(from, to));
  if (!item || start < from + item[0].length || isInCode(text.slice(0, start))) {
    return null;
  }
  const [marker, indent = "", bullet, number, sign = "", gap = "", box] = item;

  if (start === end && !text.slice(from + marker.length, to).trim()) {
    const insert = indent
      ? outdented(indent, text.slice(0, from)) + marker.slice(indent.length)
      : "";
    return { from, to, insert };
  }

  const again = bullet ?? `${Number(number) + 1}${sign}`;
  const spaces = /^[ \t]*/u.exec(text.slice(end, to))?.[0].length ?? 0;
  return {
    from: start,
    to: end + spaces,
    insert: `\n${indent}${again}${gap}${box ? "[ ] " : ""}`,
  };
}

/** A change with what is selected after it, which is the same text as before. */
export interface Shift extends Change {
  start: number;
  end: number;
}

/**
 * What Tab changes at this selection, or Shift+Tab when it goes back, or null where it does nothing.
 * It moves the lines of a list and of a block of code. At a cursor in code Tab is two spaces.
 */
export function tabInList(text: string, start: number, end: number, isBack: boolean): Shift | null {
  let open: string | null = null;
  let at = 0;
  let from = -1;
  let to = 0;
  let insert = "";
  let [newStart, newEnd] = [start, end];
  for (const line of text.split("\n")) {
    // A line of which only the break before it is selected is not one of those selected.
    if (at > end || (at === end && start < end)) {
      break;
    }
    const isCode = open !== null;
    if (start <= at + line.length && (isCode || ITEM.test(line))) {
      if (isCode && !isBack && start === end) {
        return { from: start, to: start, insert: "  ", start: start + 2, end: start + 2 };
      }
      const gone = isBack ? (/^(?: {1,2}|\t)/u.exec(line)?.[0].length ?? 0) : 0;
      // An empty line of code gets no spaces that nobody sees.
      const added = isBack || !line ? "" : "  ";
      if (gone || added) {
        // What is between this line and the one moved before it stays as it is.
        insert += (from === -1 ? "" : text.slice(to, at)) + added;
        from = from === -1 ? at : from;
        to = at + gone;
        const moved = (place: number) =>
          place < at ? 0 : added.length - Math.min(gone, place - at);
        newStart += moved(start);
        newEnd += moved(end);
      }
    }
    open = codeAfter(open, line);
    at += line.length + 1;
  }
  return from === -1 ? null : { from, to, insert, start: newStart, end: newEnd };
}
