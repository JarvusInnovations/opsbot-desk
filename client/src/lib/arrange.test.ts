import { describe, expect, test } from "bun:test";
import {
  asMarkdown,
  canIndent,
  canUnindent,
  countOf,
  gapsOf,
  indentAll,
  lineAsMarkdown,
  moveTo,
  placeOfTarget,
  startOf,
  stepTarget,
  targetNear,
  unindentAll,
  without,
} from "./arrange.ts";
import { type Line, type Outline, readLines, writeLines } from "./outline.ts";

/* What is done to selected lines. In the drawings a `*` is before each selected one. */

function from(drawing: string): { outline: Outline; lines: Line[]; ids: number[] } {
  const rows = drawing.split("\n");
  const lines = readLines(rows.map((row) => row.replace("*", "")).join("\n"));
  const ids = lines.flatMap(({ id }, i) => (rows[i]?.startsWith("*") ? [id] : []));
  return { outline: { lines, cursor: null }, lines, ids };
}
const after = (drawing: string, does: (outline: Outline, ids: number[]) => Outline) => {
  const { outline, ids } = from(drawing);
  const next = does(outline, ids);
  return next === outline ? "the same" : writeLines(next.lines);
};
const copied = (drawing: string) => {
  const { lines, ids } = from(drawing);
  return asMarkdown(lines, ids);
};
const named = (lines: Line[], text: string) => lines.find((line) => line.text === text)?.id ?? 0;
const moved = (drawing: string, below: string | null, depth: number) =>
  after(drawing, (outline, ids) =>
    moveTo(outline, ids, { after: below === null ? null : named(outline.lines, below), depth }),
  );
/** No line is more than one level deeper than the one above it. */
const isSound = (body: string) =>
  readLines(body).every(({ depth }, i, all) => depth <= (all[i - 1]?.depth ?? -1) + 1);

test("a line under a selected one is counted once, selected or not", () => {
  const { lines, ids } = from("*- a\n*  - b\n  - c\n- d");
  expect(countOf(lines, ids)).toBe(3);
});

describe("Markdown", () => {
  test("is a nested list with boxes, and without marks", () => {
    expect(copied("- a\n*  - [ ] b ^bot [sent](/chat/01ab)\n    - [x] c\n      - d\n- e")).toBe(
      "- [ ] b\n  - [x] c\n    - d",
    );
  });
  test("is as deep as the lines are below the shallowest, in their order", () => {
    expect(copied("- a\n*  - b\n- c\n*- d\n*  - e")).toBe("  - b\n- d\n  - e");
  });
  test("is one line alone where that is asked for, at the left and without what is under it", () => {
    const { lines } = from("- a\n  - [x] b ^bot\n    - c");
    expect(lines.slice(0, 2).map(lineAsMarkdown)).toEqual(["- a", "- [x] b"]);
  });
  test("keeps an empty line that something is under", () => {
    expect(copied("*- \n  - a")).toBe("-\n  - a");
  });
});

describe("indent", () => {
  test.each([
    ["with what is under it", "- a\n*- b\n  - c", "- a\n  - b\n    - c"],
    ["several beside each other", "- a\n*- b\n*- c\n- d", "- a\n  - b\n  - c\n- d"],
    ["a line under a selected one only once", "- a\n*- b\n*  - c", "- a\n  - b\n    - c"],
    [
      "each where it is, and the first of a branch stays",
      "- a\n*  - b\n  - c\n*  - d\n*- e",
      "- a\n  - b\n  - c\n    - d\n  - e",
    ],
    // Or it would go under the one that stays, and the two would not be side by side any more.
    ["not what follows one that stays", "*- a\n*- b\n- c", "the same"],
    ["an empty todo, which becomes a bullet", "- a\n*- [ ] ", "- a\n  - "],
  ])("%s", (_, before, then) => {
    expect(after(before, indentAll)).toBe(then);
    const { lines, ids } = from(before);
    expect(canIndent(lines, ids)).toBe(then !== "the same");
  });
});

describe("unindent", () => {
  test("goes until the shallowest is at the left, and no further", () => {
    const { outline, ids } = from("- a\n  - b\n*    - c\n      - d\n*  - e");
    const one = unindentAll(outline, ids);
    expect(writeLines(one.lines)).toBe("- a\n  - b\n  - c\n    - d\n- e");
    expect(canUnindent(one.lines, ids)).toBe(false);
    expect(unindentAll(one, ids)).toBe(one);
  });
  test("does nothing with one at the left among them, or with none", () => {
    expect(after("*- a\n  - b\n*    - c", unindentAll)).toBe("the same");
    expect(after("- a\n  - b", unindentAll)).toBe("the same");
  });
});

describe("delete", () => {
  test("takes what is under them along, and the cursor to the line above", () => {
    const { outline, ids } = from("- a\n*- b\n  - c\n- d\n*  - e\n- f");
    const { lines, cursor } = without(outline, ids);
    expect(writeLines(lines)).toBe("- a\n- d\n- f");
    expect(cursor).toEqual({ line: lines[0]?.id ?? 0, from: 1, to: 1 });
  });
  test("leaves an empty line to type in", () => {
    const { outline, ids } = from("*- a\n  - b");
    const { lines, cursor } = without(outline, ids);
    expect(lines).toMatchObject([{ depth: 0, kind: "bullet", text: "" }]);
    expect(writeLines(lines)).toBe("");
    expect(cursor?.line).toBe(lines[0]?.id);
  });
});

describe("move", () => {
  const BODY = "- a\n  - b\n    - c\n*- d\n  - e\n- f";

  test("offers each place outside the selection, with the depths that are valid there", () => {
    const { lines, ids } = from(BODY);
    expect(
      gapsOf(lines, ids).map(({ after: id, least, most }) => [
        lines.find((line) => line.id === id)?.text ?? null,
        least,
        most,
      ]),
    ).toEqual([
      [null, 0, 0],
      ["a", 1, 1],
      ["b", 2, 2],
      ["c", 0, 3],
      ["f", 0, 1],
    ]);
  });

  test("begins right above the selection, where it changes nothing", () => {
    for (const drawing of [BODY, "*- a\n- b", "- a\n*  - b\n  - c\n*- d", "- a\n  - b\n*  - c"]) {
      const { outline, lines, ids } = from(drawing);
      const start = startOf(lines, ids);
      const above = lines[lines.findIndex(({ id }) => id === ids[0]) - 1];
      expect(start.after).toBe(above?.id ?? null);
      if (ids.length === 1) {
        expect(moveTo(outline, ids, start)).toBe(outline);
      }
    }
  });

  test("takes a branch there, as deep as was said", () => {
    expect(moved(BODY, null, 0)).toBe("- d\n  - e\n- a\n  - b\n    - c\n- f");
    expect(moved(BODY, "a", 1)).toBe("- a\n  - d\n    - e\n  - b\n    - c\n- f");
    expect(moved(BODY, "c", 2)).toBe("- a\n  - b\n    - c\n    - d\n      - e\n- f");
    expect(moved(BODY, "f", 1)).toBe("- a\n  - b\n    - c\n- f\n  - d\n    - e");
  });

  test("never goes where a line would end up under what was moved, or under none", () => {
    expect(moved(BODY, "a", 0)).toBe(moved(BODY, "a", 1));
    expect(moved(BODY, "f", 9)).toBe(moved(BODY, "f", 1));
  });

  test("keeps several in their order, as deep as they are to each other", () => {
    expect(moved("- a\n*- b\n- c\n  - d\n*  - e\n    - f\n- g", "g", 0)).toBe(
      "- a\n- c\n  - d\n- g\n- b\n  - e\n    - f",
    );
    // The first was the deeper one. It goes where the line says, and not under what is there.
    expect(moved("- a\n*  - b\n*- c\n- d", "d", 0)).toBe("- a\n- d\n- b\n- c");
    expect(moved("- a\n*  - b\n*- c", null, 0)).toBe("- b\n- c\n- a");
  });

  test("is sound wherever it goes", () => {
    const drawing = "- a\n*  - b\n    - c\n  - d\n*    - e\n- f\n*- g\n  - h\n- i";
    const { outline, lines, ids } = from(drawing);
    for (const { after: id, least, most } of gapsOf(lines, ids)) {
      for (let depth = least; depth <= most; depth += 1) {
        const body = writeLines(moveTo(outline, ids, { after: id, depth }).lines);
        expect(body.split("\n")).toHaveLength(lines.length);
        expect(isSound(body)).toBe(true);
      }
    }
  });

  test("goes from place to place, in and out, and says where it is", () => {
    const { lines, ids } = from(BODY);
    const words = (to: ReturnType<typeof startOf>) => placeOfTarget(lines, ids, to).words;
    const start = startOf(lines, ids);
    expect(words(start)).toBe("After line 3, level 1");
    const inside = stepTarget(lines, ids, start, { deeper: 1 });
    expect(words(inside)).toBe("After line 3, level 2");
    // Past the selection itself, to the next line that stays.
    const below = stepTarget(lines, ids, inside, { down: 1 });
    expect(words(below)).toBe("After line 6, level 2");
    expect(stepTarget(lines, ids, below, { down: 1, deeper: 1 })).toEqual(below);
    expect(words(stepTarget(lines, ids, below, { down: -9 }))).toBe("At the top, level 1");
    // A line that went away meanwhile.
    expect(placeOfTarget(lines, ids, { after: -1, depth: 3 }).to).toEqual(start);
  });

  test("finds the place nearest to a height", () => {
    const { lines, ids } = from(BODY);
    const gaps = gapsOf(lines, ids);
    const heightOf = (id: number | null) => (lines.findIndex((line) => line.id === id) + 1) * 40;
    expect(targetNear(gaps, heightOf, -50, 0).after).toBeNull();
    expect(targetNear(gaps, heightOf, 90, 0)).toEqual({ after: named(lines, "b"), depth: 2 });
    expect(targetNear(gaps, heightOf, 900, 1)).toEqual({ after: named(lines, "f"), depth: 1 });
  });
});
