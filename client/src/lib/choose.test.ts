import { describe, expect, test } from "bun:test";
import {
  type Choice,
  asSent,
  choose,
  saysAnything,
  stepTo,
  stretch,
  toggleChoice,
  topsOf,
} from "./choose.ts";
import { type Line, readLines } from "./outline.ts";

/* Which lines are chosen to be sent, and what goes along with them. */

const lines = readLines("- a\n  - a1\n    - a2\n- b\n- c\n  - c1");
const id = (text: string) => lines.find((line) => line.text === text)?.id ?? 0;
const words = (ids: readonly number[]) =>
  ids.map((one) => lines.find((line) => line.id === one)?.text).join(" ");
const shown = ({ ids, at }: Choice) => `${words(ids)} @${words([at])}`;

describe("Shift with Up and Down", () => {
  let now: Choice | null = null;
  const go = (from: string, ...steps: (1 | -1)[]) =>
    steps.map((step) => {
      now = stretch(lines, now ?? choose(id(from)), step);
      return shown(now);
    });
  test("takes one branch more with each, and lets go of it again", () => {
    now = null;
    expect(go("a", 1, 1, 1, -1, -1, -1)).toEqual([
      "a b @b",
      "a b c @c",
      "a b c @c",
      "a b @b",
      "a @a",
      "a @a",
    ]);
  });
  test("goes up into what a line is under", () => {
    now = null;
    expect(go("a2", -1, -1, 1)).toEqual(["a1 @a1", "a @a", "a1 @a1"]);
  });
});

test("a tap chooses a line or lets it go, and one that goes along stays", () => {
  let now = toggleChoice(lines, choose(id("a2")), id("b"));
  expect(shown(now)).toBe("a2 b @b");
  // What is over one that was chosen takes it along.
  now = toggleChoice(lines, now, id("a"));
  expect(shown(now)).toBe("a b @a");
  now = toggleChoice(lines, now, id("a1"));
  expect(shown(now)).toBe("a b @a1");
  now = toggleChoice(lines, now, id("a"));
  expect(shown(now)).toBe("b @a");
  // Then Shift begins at the line the keyboard is in.
  expect(shown(stretch(lines, now, 1))).toBe("a @a");
});

test("Up and Down go to each line and choose none", () => {
  const now = stepTo(lines, choose(id("a")), 1);
  expect(shown(now)).toBe("a @a1");
  expect(stepTo(lines, choose(id("a")), -1)).toEqual(choose(id("a")));
});

test("what goes stands at the left, without what is empty", () => {
  const some = readLines("- a\n  - \n  - [ ] b\n    - c\n- \n- d");
  const ids = [some[2], some[4], some[5]].map((line) => (line as Line).id);
  expect(asSent(some, ids).map(({ depth, text }) => [depth, text])).toEqual([
    [0, "b"],
    [1, "c"],
    [0, "d"],
  ]);
  expect(saysAnything(some, [(some[4] as Line).id])).toBe(false);
  expect(topsOf(some, [99_999])).toEqual([]);
});
