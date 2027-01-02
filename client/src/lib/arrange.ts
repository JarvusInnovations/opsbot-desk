import { goingWith, topsOf } from "./choose.ts";
import { type Line, type Outline, asBullet, branchEnd, deeper, newLine } from "./outline.ts";

/*
 * What is done to selected lines of a pad, one or many: copied, indented, unindented, deleted, moved.
 * What is under a selected line always goes with it, and nothing is acted on twice.
 */

const placeOf = (lines: Line[], id: number) => lines.findIndex((line) => line.id === id);

/** The selected branches, from the top, as the places of their first lines. */
const topPlaces = (lines: Line[], ids: readonly number[]) =>
  topsOf(lines, ids).map((id) => placeOf(lines, id));

const shallowest = (lines: Line[], ids: readonly number[]) =>
  Math.min(...topPlaces(lines, ids).map((at) => lines[at]?.depth ?? 0));

/** How many lines an action is about: the selected ones and all that are under them. */
export const countOf = (lines: Line[], ids: readonly number[]): number =>
  goingWith(lines, ids).length;

export const linesWords = (count: number): string => `${count} ${count === 1 ? "line" : "lines"}`;

// --------------------------------------------------------------------------------- copying

const MARKERS = { bullet: "-", open: "- [ ]", done: "- [x]" } as const;

/** One line alone, at the left and without what is under it. */
export const lineAsMarkdown = ({ kind, text }: Pick<Line, "kind" | "text">): string =>
  `${MARKERS[kind]} ${text}`.trimEnd();

/** A nested Markdown list, as deep as the lines stand below the shallowest of them. Without marks. */
export function asMarkdown(lines: Line[], ids: readonly number[]): string {
  const edge = shallowest(lines, ids);
  return goingWith(lines, ids)
    .map((line) => "  ".repeat(line.depth - edge) + lineAsMarkdown(line))
    .join("\n");
}

// ------------------------------------------------------------------------------ in and out

/** Moves whole branches in or out by one level. An empty todo at the top of one becomes a bullet. */
function shiftAll(outline: Outline, places: number[], by: 1 | -1): Outline {
  if (places.length === 0) {
    return outline;
  }
  let lines = [...outline.lines];
  for (const at of places) {
    const end = branchEnd(outline.lines, at);
    for (let i = at; i < end; i += 1) {
      lines[i] = deeper(lines[i] as Line, by);
    }
    lines = asBullet(lines, at);
  }
  return { ...outline, lines };
}

/** The line before this one that is as deep and under the same line. */
function siblingBefore(lines: Line[], at: number): number | null {
  const depth = lines[at]?.depth ?? 0;
  for (let i = at - 1; i >= 0; i -= 1) {
    const other = lines[i]?.depth ?? 0;
    if (other <= depth) {
      return other === depth ? i : null;
    }
  }
  return null;
}

/**
 * The branches that go one level in: each that has a line before it to go under. One whose line before
 * is selected and stays, stays too, or the one would end up under the other.
 */
function indentable(lines: Line[], ids: readonly number[]): number[] {
  const staying = new Set<number>();
  return topPlaces(lines, ids).filter((at) => {
    const before = siblingBefore(lines, at);
    if (before !== null && !staying.has(before)) {
      return true;
    }
    staying.add(at);
    return false;
  });
}

export const canIndent = (lines: Line[], ids: readonly number[]): boolean =>
  indentable(lines, ids).length > 0;

export const indentAll = (outline: Outline, ids: readonly number[]): Outline =>
  shiftAll(outline, indentable(outline.lines, ids), 1);

/** Only while all of them can go out together, so the selection is never flattened. */
export const canUnindent = (lines: Line[], ids: readonly number[]): boolean => {
  const edge = shallowest(lines, ids);
  return Number.isFinite(edge) && edge > 0;
};

export const unindentAll = (outline: Outline, ids: readonly number[]): Outline =>
  canUnindent(outline.lines, ids) ? shiftAll(outline, topPlaces(outline.lines, ids), -1) : outline;

// -------------------------------------------------------------------------------- deleting

/** Without them. The cursor goes to the end of the line above, or else to the first that is left. */
export function without(outline: Outline, ids: readonly number[]): Outline {
  const [first] = topPlaces(outline.lines, ids);
  if (first === undefined) {
    return outline;
  }
  const gone = new Set(goingWith(outline.lines, ids).map(({ id }) => id));
  const left = outline.lines.filter(({ id }) => !gone.has(id));
  // A pad with nothing in it has one empty line to type in.
  const lines =
    left.length > 0 ? left : [newLine({ depth: 0, kind: "bullet", text: "", marks: "" })];
  const at = lines[Math.max(0, first - 1)] as Line;
  const end = at.text.length;
  return { lines, cursor: { line: at.id, from: end, to: end } };
}

// ---------------------------------------------------------------------------------- moving

/** A place to move to: below a line, or null for the top, and how deep. */
export interface Target {
  after: number | null;
  depth: number;
}

/** A place between lines, with the depths that are valid there. */
export interface Gap {
  after: number | null;
  least: number;
  most: number;
}

const restOf = (lines: Line[], ids: readonly number[]): Line[] => {
  const going = new Set(goingWith(lines, ids).map(({ id }) => id));
  return lines.filter(({ id }) => !going.has(id));
};

/**
 * Every place the selection can go, from the top. None is inside the selection. What follows a place
 * limits how far out it is, so that no line there ends up under what was moved.
 */
export function gapsOf(lines: Line[], ids: readonly number[]): Gap[] {
  const rest = restOf(lines, ids);
  return [null, ...rest].map((above, i) => {
    const least = rest[i]?.depth ?? 0;
    return { after: above?.id ?? null, least, most: Math.max(least, above ? above.depth + 1 : 0) };
  });
}

const within = ({ after, least, most }: Gap, depth: number): Target => ({
  after,
  depth: Math.min(most, Math.max(least, depth)),
});

/** Where the cursor is at first: right above the selection, as deep as that is. */
export function startOf(lines: Line[], ids: readonly number[]): Target {
  const gaps = gapsOf(lines, ids);
  // As many lines stay above it as there are before the first selected one.
  const gap = gaps[topPlaces(lines, ids)[0] ?? 0] ?? (gaps[0] as Gap);
  const edge = shallowest(lines, ids);
  return within(gap, Number.isFinite(edge) ? edge : 0);
}

/** The target as it is valid now. One whose line is gone is back at the start. */
function checked(lines: Line[], ids: readonly number[], to: Target) {
  const gaps = gapsOf(lines, ids);
  const found = gaps.findIndex(({ after }) => after === to.after);
  const now = found < 0 ? startOf(lines, ids) : within(gaps[found] as Gap, to.depth);
  return { gaps, now, at: gaps.findIndex(({ after }) => after === now.after) };
}

/** The target, which gap of how many it is, and where that is, for someone who does not see it. */
export function placeOfTarget(lines: Line[], ids: readonly number[], to: Target) {
  const { gaps, now, at } = checked(lines, ids, to);
  const above = now.after === null ? "At the top" : `After line ${placeOf(lines, now.after) + 1}`;
  return { to: now, at, last: gaps.length - 1, words: `${above}, level ${now.depth + 1}` };
}

/** Another place, the given number of places down, and the depth, in or out. */
export function stepTarget(
  lines: Line[],
  ids: readonly number[],
  to: Target,
  { down = 0, deeper: by = 0 }: { down?: number; deeper?: number },
): Target {
  const { gaps, now, at } = checked(lines, ids, to);
  const next = gaps[Math.min(gaps.length - 1, Math.max(0, at + down))] as Gap;
  return within(next, now.depth + by);
}

/** The place nearest to a height, where `heightOf` says how high each place is. */
export function targetNear(
  gaps: Gap[],
  heightOf: (after: number | null) => number,
  height: number,
  depth: number,
): Target {
  const far = gaps.map(({ after }) => Math.abs(heightOf(after) - height));
  return within(gaps[far.indexOf(Math.min(...far))] as Gap, depth);
}

/**
 * Puts the selected branches there, in their order. The first is as deep as the target says. Those after
 * it are as deep as they were to the shallowest, as far as there is a selected line to be under.
 */
export function moveTo(outline: Outline, ids: readonly number[], target: Target): Outline {
  const { lines } = outline;
  const tops = topsOf(lines, ids);
  if (tops.length === 0) {
    return outline;
  }
  const { now } = checked(lines, ids, target);
  const rest = restOf(lines, ids);
  const at = now.after === null ? 0 : placeOf(rest, now.after) + 1;
  const edge = shallowest(lines, ids);
  const moved: Line[] = [];
  for (const top of tops) {
    const branch = goingWith(lines, [top]);
    const was = branch[0]?.depth ?? 0;
    const above = moved.at(-1);
    const depth = above ? Math.min(now.depth + was - edge, above.depth + 1) : now.depth;
    moved.push(...branch.map((line) => deeper(line, depth - was)));
  }
  const next = rest.toSpliced(at, 0, ...moved);
  return next.every((line, i) => line === lines[i]) ? outline : { ...outline, lines: next };
}
