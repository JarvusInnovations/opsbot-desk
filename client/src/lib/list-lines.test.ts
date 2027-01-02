import { expect, test } from "bun:test";
import { newLineInList, tabInList } from "./list-lines.ts";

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

/** As above, and what is selected after it is marked as well. Null where nothing changes. */
function tab(marked: string, isBack = false): string | null {
  const start = marked.indexOf("|");
  const text = marked.replaceAll("|", "");
  const end = Math.max(start, marked.lastIndexOf("|") - 1);
  const shift = tabInList(text, start, end, isBack);
  if (!shift) {
    return null;
  }
  const after = text.slice(0, shift.from) + shift.insert + text.slice(shift.to);
  const selected = start === end ? "" : `${after.slice(shift.start, shift.end)}|`;
  return `${after.slice(0, shift.start)}|${selected}${after.slice(shift.end)}`;
}

test.each([
  ["- one|", "  - one|"],
  ["* one|", "  * one|"],
  ["+ one|", "  + one|"],
  ["2. one|", "  2. one|"],
  ["2) one|", "  2) one|"],
  ["- [ ] one|", "  - [ ] one|"],
  ["- [x] one|", "  - [x] one|"],
  ["- |", "  - |"],
  ["|- one", "  |- one"],
  ["- o|n|e", "  - o|n|e"],
  ["  - one|", "    - one|"],
  ["\t- one|", "  \t- one|"],
  ["1. one\n2. t|wo\n3. three", "1. one\n  2. t|wo\n3. three"],
  ["- o|ne\n- two\n- th|ree\n- four", "  - o|ne\n  - two\n  - th|ree\n- four"],
  ["|- one\n\nplain\n1. two|", "  |- one\n\nplain\n  1. two|"],
  ["pl|ain\n- one\npla|in", "pl|ain\n  - one\npla|in"],
  ["|- one\n|- two", "  |- one\n|- two"],
  ["```\ncode\n```\n- one|", "```\ncode\n```\n  - one|"],
])("Tab makes %j into %j", (before, after) => {
  expect(tab(before)).toBe(after);
});

test.each([
  ["  - one|", "- one|"],
  ["    - one|", "  - one|"],
  [" - one|", "- one|"],
  ["\t- one|", "- one|"],
  ["\t\t- one|", "\t- one|"],
  ["   10. [ ] one|", " 10. [ ] one|"],
  ["|  - one", "|- one"],
  [" | - one", "|- one"],
  ["  |- one", "|- one"],
  ["|  - o|ne", "|- o|ne"],
  ["  - o|ne\n- two\n plain\n\t- th|ree", "- o|ne\n- two\n plain\n- th|ree"],
  ["- o|ne\n  - tw|o", "- o|ne\n- tw|o"],
])("Shift+Tab makes %j into %j", (before, after) => {
  expect(tab(before, true)).toBe(after);
});

test.each([
  ["```\n|", "```\n  |"],
  ["```\nab|cd", "```\nab  |cd"],
  ["~~~sh\n- one|\n~~~", "~~~sh\n- one  |\n~~~"],
  ["```\na|b\n\nc|d\n```", "```\n  a|b\n\n  c|d\n```"],
  ["```\na|b|c", "```\n  a|b|c"],
  ["- o|ne\n```\ncode\n```\npla|in", "  - o|ne\n```\n  code\n  ```\npla|in"],
])("in code Tab makes %j into %j", (before, after) => {
  expect(tab(before)).toBe(after);
});

test.each([
  ["```\n    code|", "```\n  code|"],
  ["~~~\n\tco|de", "~~~\nco|de"],
  ["```\n  a|\n b|", "```\na|\nb|"],
])("in code Shift+Tab makes %j into %j", (before, after) => {
  expect(tab(before, true)).toBe(after);
});

test.each(["|", "one|", "  one|", "-|", "**one**|", "- one\n|", "o|ne\ntw|o", "```|"])(
  "%j is no list, and neither key changes it",
  (text) => {
    expect(tab(text)).toBeNull();
    expect(tab(text, true)).toBeNull();
  },
);

test.each(["- one|", "- o|ne\n- tw|o", "```\ncode|"])("%j has no level to go out", (text) => {
  expect(tab(text, true)).toBeNull();
});
