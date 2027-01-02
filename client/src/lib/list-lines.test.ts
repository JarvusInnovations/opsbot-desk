import { expect, test } from "bun:test";
import { newLineInList } from "./list-lines.ts";

/** `|` is the cursor, and two of them are the ends of what is selected. */
function enter(marked: string): string | null {
  const start = marked.indexOf("|");
  const text = marked.replaceAll("|", "");
  const end = Math.max(start, marked.lastIndexOf("|") - 1);
  const change = newLineInList(text, start, end);
  return change && `${text.slice(0, change.from)}${change.insert}|${text.slice(change.to)}`;
}

test.each([
  ["- one|", "- one\n- |"],
  ["* one|", "* one\n* |"],
  ["+ one|", "+ one\n+ |"],
  ["1. one|", "1. one\n2. |"],
  ["9) one|", "9) one\n10) |"],
  ["- [ ] one|", "- [ ] one\n- [ ] |"],
  ["- [x] one|", "- [x] one\n- [ ] |"],
  ["- [X] one|", "- [X] one\n- [ ] |"],
  ["2. [x] one|", "2. [x] one\n3. [ ] |"],
  ["Buy:\n  - one|\nThanks", "Buy:\n  - one\n  - |\nThanks"],
  ["\t- one|", "\t- one\n\t- |"],
  ["    3. one|", "    3. one\n    4. |"],
  ["\n- one|", "\n- one\n- |"],
])("%j goes on as %j", (before, after) => {
  expect(enter(before)).toBe(after);
});

test.each([
  ["- |", "|"],
  ["- one\n- |", "- one\n|"],
  ["- one\n- |\nafter", "- one\n|\nafter"],
  ["1. one\n2. |", "1. one\n|"],
  ["- [ ] one\n- [ ] |", "- [ ] one\n|"],
  ["- [ ]|", "|"],
  ["- one\n  - |", "- one\n- |"],
  ["- one\n  - two\n    - [ ] |", "- one\n  - two\n  - [ ] |"],
  ["1. one\n   - two\n   - |", "1. one\n   - two\n- |"],
  ["    - |", "  - |"],
  ["\t- |", "- |"],
])("an empty item %j becomes %j", (before, after) => {
  expect(enter(before)).toBe(after);
});

test.each([
  ["- one| two", "- one\n- |two"],
  ["- one |two\n- three", "- one \n- |two\n- three"],
  ["1. one| two", "1. one\n2. |two"],
  ["- [x] one| two", "- [x] one\n- [ ] |two"],
  ["- |one", "- \n- |one"],
  ["- one| or so| two", "- one\n- |two"],
  ["- o|ne\n- tw|o", "- o\n- |o"],
])("%j is split as %j", (before, after) => {
  expect(enter(before)).toBe(after);
});

test.each([
  "|",
  "one|",
  "- one\n|",
  "-|",
  "-one|",
  "1.5|",
  "**one**|",
  "|- one",
  "-| one",
  "- [| ] one",
  "one|\n- two",
  "```\n- one|",
  "```sh\n- one|\n```",
  "~~~\n- one|",
  "````\n```\n- one|",
  "```\n~~~\n- one|",
  "- ```|",
  "- one\n  ```\n  - two|",
  "```\n- ```\n- one|",
])("%j gets a plain new line", (text) => {
  expect(enter(text)).toBeNull();
});

test.each(["```\ncode\n```\n- one|", "```code```\n- one|", "- one|\n```\ncode\n```"])(
  "code that is not around the item changes nothing: %j",
  (text) => {
    expect(enter(text)).toContain("- one\n- |");
  },
);
