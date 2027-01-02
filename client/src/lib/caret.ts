/*
 * Where a place in a line's text is on the screen. A text box does not say, so each line has a copy of
 * its text under it, set in the same way, and the copy is measured.
 */

/** Ends the copy, so the place after the last letter can be measured as well. */
export const LAST = "\u200B";

interface Point {
  top: number;
  left: number;
}

function pointAt(copy: Element, offset: number): Point {
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  let rest = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { length } = node.textContent ?? "";
    if (rest < length) {
      const range = document.createRange();
      range.setStart(node, rest);
      range.setEnd(node, rest + 1);
      const { top, left } = range.getBoundingClientRect();
      return { top, left };
    }
    rest -= length;
  }
  return copy.getBoundingClientRect();
}

const isSameRow = (one: Point, other: Point) => Math.abs(one.top - other.top) < 4;

/** The first place from which something holds on, where it holds for all after it. */
function firstWhere(from: number, to: number, holds: (at: number) => boolean): number {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (holds(middle)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

/** How far to the right a place is, when no row of the line's own is above it, or below. */
export function columnAtEdge(
  copy: Element,
  offset: number,
  length: number,
  step: -1 | 1,
): number | null {
  const point = pointAt(copy, offset);
  return isSameRow(point, pointAt(copy, step < 0 ? 0 : length)) ? point.left : null;
}

/** The place nearest to a column, in the first row of a line or in its last. */
export function placeInRow(
  copy: Element,
  length: number,
  column: number,
  row: "first" | "last",
): number {
  const edge = pointAt(copy, row === "first" ? 0 : length);
  const from =
    row === "first" ? 0 : firstWhere(0, length, (at) => isSameRow(pointAt(copy, at), edge));
  const to =
    row === "last"
      ? length
      : firstWhere(0, length + 1, (at) => at > length || !isSameRow(pointAt(copy, at), edge)) - 1;
  const after = firstWhere(from, to, (at) => pointAt(copy, at).left >= column);
  if (after === from) {
    return after;
  }
  const isNearerBefore =
    column - pointAt(copy, after - 1).left < Math.abs(pointAt(copy, after).left - column);
  return isNearerBefore ? after - 1 : after;
}
