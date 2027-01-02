import { type Line, branchEnd } from "./outline.ts";

/*
 * Selecting lines of a pad. What is under a selected line goes along with it in all that is done,
 * and is not selected by that. It can be, and is then still acted on once.
 */

export interface Choice {
  /** The lines that were selected, by their ids, from the top, without those that only go along. */
  ids: readonly number[];
  /** Where choosing with Shift began, and the line it has come to. The keyboard is in that one. */
  anchor: number;
  at: number;
}

const placeOf = (lines: Line[], id: number) => lines.findIndex((line) => line.id === id);

/** Without those that are under another of them, and those that are no longer there. */
export function topsOf(lines: Line[], ids: readonly number[]): number[] {
  const tops: number[] = [];
  let gone = 0;
  for (const [i, { id }] of lines.entries()) {
    if (i >= gone && ids.includes(id)) {
      tops.push(id);
      gone = branchEnd(lines, i);
    }
  }
  return tops;
}

/** All that goes: the chosen lines with what is under them. */
export function goingWith(lines: Line[], ids: readonly number[]): Line[] {
  return topsOf(lines, ids).flatMap((id) => {
    const at = placeOf(lines, id);
    return lines.slice(at, branchEnd(lines, at));
  });
}

/** The same as they are sent: what was chosen stands at the left, and nothing empty is among them. */
export const asSent = (
  lines: Line[],
  ids: readonly number[],
): Pick<Line, "id" | "kind" | "depth" | "text">[] =>
  topsOf(lines, ids).flatMap((top) => {
    const branch = goingWith(lines, [top]);
    const edge = branch[0]?.depth ?? 0;
    return branch
      .filter(({ text }) => text.trim())
      .map(({ id, kind, depth, text }) => ({ id, kind, depth: depth - edge, text }));
  });

/** Whether there is anything to send of them. */
export const saysAnything = (lines: Line[], ids: readonly number[]): boolean =>
  goingWith(lines, ids).some(({ text }) => text.trim());

export const choose = (id: number): Choice => ({ ids: [id], anchor: id, at: id });

/** A tap on a line, or Space. It changes that line and no other. */
export function toggleChoice(lines: Line[], { ids }: Choice, id: number): Choice {
  const isOn = (one: number) => (one === id ? !ids.includes(one) : ids.includes(one));
  return { ids: lines.map((line) => line.id).filter(isOn), anchor: id, at: id };
}

/** Up and Down: to another line, which chooses nothing. */
export function stepTo(lines: Line[], choice: Choice, step: -1 | 1): Choice {
  const to = lines[placeOf(lines, choice.at) + step];
  return to ? { ...choice, anchor: to.id, at: to.id } : choice;
}

/** From one line to another, whichever is first. */
function between(lines: Line[], from: number, to: number): number[] {
  const [first = 0, last = 0] = [from, to].toSorted((a, b) => a - b);
  return topsOf(
    lines,
    lines.slice(first, last + 1).map(({ id }) => id),
  );
}

/** Shift with Up or Down: all from where it began to the next line that makes it more or less. */
export function stretch(lines: Line[], choice: Choice, step: -1 | 1): Choice {
  const from = placeOf(lines, choice.anchor);
  const at = placeOf(lines, choice.at);
  const size = (ids: number[]) => goingWith(lines, ids).length;
  const now = between(lines, from, at);
  if (!choice.ids.includes(choice.at) && from === at) {
    return { ...choice, ids: now };
  }
  for (let to = at + step; lines[to]; to += step) {
    const ids = between(lines, from, to);
    if (size(ids) !== size(now)) {
      // Of a line that goes along, the keyboard is in the one it goes with.
      const top = ids.findLast((id) => placeOf(lines, id) <= to);
      return { ids, anchor: choice.anchor, at: top ?? choice.at };
    }
  }
  return choice;
}
