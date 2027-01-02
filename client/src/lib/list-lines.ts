/*
 * What a new line does in a list that is typed as Markdown in the box to write in. It knows of no
 * browser.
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

/** Whether a block of code is open at the end of the text. */
function isInCode(text: string): boolean {
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const [, fence = "", rest = ""] = FENCE.exec(line) ?? [];
    if (open === null) {
      // With a backtick after it, it is code within a line.
      if (fence && !(fence.startsWith("`") && rest.includes("`"))) {
        open = fence;
      }
    } else if (fence.startsWith(open) && !rest.trim() && /^[ \t]*[`~]/u.test(line)) {
      open = null;
    }
  }
  return open !== null;
}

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
