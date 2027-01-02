import { describe, expect, test } from "bun:test";
import { readOutline } from "../../../server/src/outline.ts";
import {
  type Outline,
  additionsTo,
  addressesIn,
  backspace,
  beside,
  cycle,
  deleteForward,
  enter,
  indent,
  isBots,
  marksOf,
  move,
  outdent,
  paste,
  piecesOf,
  readLines,
  toggle,
  typed,
  unmark,
  withAdditions,
  withKnownLines,
  wordsOfLine,
  writeLines,
} from "./outline.ts";

/* What each key does to the lines. `|` is the cursor, and two of them are what is selected. */

function from(drawing: string): Outline {
  const lines = readLines(drawing.replaceAll("|", ""));
  const at = drawing.split("\n").findIndex((line) => line.includes("|"));
  const line = lines[at];
  const row = drawing.split("\n")[at];
  if (!line || row === undefined) {
    return { lines, cursor: null };
  }
  const start = row.replaceAll("|", "").length - wordsOfLine(line).length;
  const [first = 0, last = first] = [...row.matchAll(/\|/gu)].map(({ index }, i) => index - i);
  return { lines, cursor: { line: line.id, from: first - start, to: last - start } };
}

function drawn({ lines, cursor }: Outline): string {
  const body = lines.map((line) => writeLines([line, line]).split("\n")[0] ?? "");
  return body
    .map((row, i) => {
      const line = lines[i];
      if (!line || line.id !== cursor?.line) {
        return row;
      }
      const start = row.length - wordsOfLine(line).length;
      const put = (text: string, at: number) =>
        `${text.slice(0, start + at)}|${text.slice(start + at)}`;
      const marked = put(row, cursor.to);
      return cursor.from === cursor.to ? marked : put(marked, cursor.from);
    })
    .join("\n");
}

type Key = (outline: Outline) => Outline;
const press = (before: string, key: Key) => drawn(key(from(before)));
/** The key did nothing at all, so there is nothing to undo or to save. */
const isIdle = (before: string, key: Key) => {
  const outline = from(before);
  return key(outline) === outline;
};

describe("a body", () => {
  test.each([
    "",
    "- One",
    "- Hut trip in May\n  - [ ] Ask the warden\n  - [x] Book the train\n- The ridge is closed",
    "-\n- \n- [ ]\n- [x] ",
    "- [X] With a capital\n   - Three spaces\n      - And six",
    "Words that are no list\n\n\tand a tab  \n* another bullet",
    "-  two spaces before, and after  \n- **bold** <b>and</b> `code`",
    "- Book it ^bot\n- Ask [sent](/chat/0123) [sent](/chat/4567)\n- Both ^bot [sent](/chat/89)",
    "- Zoë’s 🏕️ naïve café\n- \u00A0and \u200B odd spaces",
    "- a line\r\n- from Windows\r",
  ])("is written back byte for byte (%#)", (body) => {
    expect(writeLines(readLines(body))).toBe(body);
  });

  test("is read as the server reads it", () => {
    const body =
      "- a\n  - [ ] b\n    - [x] c ^bot\n-\n- [ ]\n- [X] d\nno list\n   - three\n- [y] e\n- x\r";
    expect(
      readLines(body).map((line, i) => ({
        line: i + 1,
        depth: line.depth,
        kind: line.kind,
        text: wordsOfLine(line),
      })),
    ).toEqual(readOutline(body));
  });

  test("keeps every line that was not touched as it was found", () => {
    const body = "   - odd\n-\n- [X] Capital\n- last|";
    expect(press(body, (now) => typed(now, now.cursor?.line ?? 0, "last one", 8))).toBe(
      "   - odd\n-\n- [X] Capital\n- last one|",
    );
  });

  test("of a pad with nothing in it is empty, also once it was typed in and emptied", () => {
    const [line] = readLines("");
    expect(line).toMatchObject({ depth: 0, kind: "bullet", text: "", marks: "" });
    const now = typed({ lines: readLines(""), cursor: null }, line?.id ?? 0, "", 0);
    expect(writeLines(now.lines)).toBe("");
    const outline = from("- a|");
    const id = outline.cursor?.line ?? 0;
    expect(writeLines(typed(outline, id, "", 0).lines)).toBe("");
  });

  test("keeps the marks at the end of a line apart from its text", () => {
    const [line] = readLines("  - [ ] Ask ^bot [sent](/chat/01ab) [sent](/chat/02cd)");
    expect(line).toMatchObject({
      text: "Ask",
      marks: " ^bot [sent](/chat/01ab) [sent](/chat/02cd)",
    });
    expect(marksOf(line?.marks ?? "")).toEqual([
      { words: "Bot" },
      { words: "Sent", path: "/chat/01ab" },
      { words: "Sent", path: "/chat/02cd" },
    ]);
    // In the middle of a line it is what somebody typed.
    expect(readLines("- a ^bot b")[0]?.marks).toBe("");
    expect(readLines("- a [sent](https://example.com)")[0]?.marks).toBe("");
  });

  test("that came again keeps the lines that are the same", () => {
    const known = readLines("- a\n- b\n- c");
    const next = withKnownLines(known, readLines("- a\n- new\n- b2\n- c"));
    expect(next[0]).toBe(known[0] as never);
    expect(next[3]).toBe(known[2] as never);
    expect(writeLines(next)).toBe("- a\n- new\n- b2\n- c");
    // No line is used twice.
    const same = withKnownLines(readLines("- a"), readLines("- a\n- a"));
    expect(new Set(same.map(({ id }) => id)).size).toBe(2);
  });
});

describe("Enter", () => {
  test.each([
    ["at the end, a new line as deep", "- a\n  - b|\n- c", "- a\n  - b\n  - |\n- c"],
    ["in the words, two lines", "- one| two", "- one\n- | two"],
    ["what is selected goes", "- one| or| two", "- one\n- | two"],
    ["at the start, a line above", "- a\n- |b", "- a\n- \n- |b"],
    ["after an open todo, an open one", "- [ ] a|", "- [ ] a\n- [ ] |"],
    ["after a done todo, an open one", "- [x] a|", "- [x] a\n- [ ] |"],
    ["an open todo in two is two open ones", "- [ ] a|b", "- [ ] a\n- [ ] |b"],
    ["a done todo in two leaves the second part open", "- [x] a|b", "- [x] a\n- [ ] |b"],
    ["at the start of an open todo, an open one above", "- [ ] |a", "- [ ] \n- [ ] |a"],
    ["at the start of a done todo, an open one above", "- [x] |a", "- [ ] \n- [x] |a"],
    ["an empty todo goes out as a bullet", "- a\n  - [ ] |", "- a\n- |"],
    ["also one that is done", "- a\n  - [x] |", "- a\n- |"],
    ["what is under it stays what it is", "- a\n  - [ ] |\n    - [ ] ", "- a\n- |\n  - [ ] "],
    ["at the left edge an empty todo becomes a bullet", "- a\n- [ ] |", "- a\n- |"],
    ["also one that is done, with what is under it", "- [x] |\n  - [x] b", "- |\n  - [x] b"],
    ["what is under a line stays under it", "- a|\n  - b\n- c", "- a\n  - b\n- |\n- c"],
    ["and goes with the second part", "- a|z\n  - b", "- a\n- |z\n  - b"],
    ["an empty line goes out", "- a\n  - |", "- a\n- |"],
    ["with what is under it", "- a\n  - |\n    - b", "- a\n- |\n  - b"],
    ["the marks stay with the first part", "- a|b ^bot", "- a ^bot\n- |b"],
    ["or the only one", "- |ab [sent](/chat/1)", "- \n- |ab [sent](/chat/1)"],
  ])("%s", (_, before, after) => {
    expect(press(before, enter)).toBe(after);
  });
  test("on an empty bullet at the left edge does nothing", () => {
    expect(isIdle("- a\n- |", enter)).toBe(true);
  });
});

describe("Tab and Shift+Tab", () => {
  test.each([
    ["in, with what is under it", "- a\n- b|\n  - c\n- d", "- a\n  - b|\n    - c\n- d", indent],
    ["in, as deep as the line above allows", "- a\n  - b\n- |c", "- a\n  - b\n  - |c", indent],
    ["out, with what is under it", "- a\n  - b|\n    - c", "- a\n- b|\n  - c", outdent],
    ["in, an empty todo becomes a bullet", "- a\n- [ ] |", "- a\n  - |", indent],
    ["in, and so does one that is done", "- a\n- [x] |", "- a\n  - |", indent],
    ["out, an empty todo becomes a bullet", "- a\n  - [ ] |", "- a\n- |", outdent],
    ["out, and so does one that is done", "- a\n  - [x] |", "- a\n- |", outdent],
    ["in, a todo with words stays one", "- a\n- [x] b|", "- a\n  - [x] b|", indent],
    ["out, a todo with words stays one", "- a\n  - [ ] b|", "- a\n- [ ] b|", outdent],
    ["in, one with only a mark stays one", "- a\n- [ ] | ^bot", "- a\n  - [ ] | ^bot", indent],
    [
      "in, an empty todo under it stays one",
      "- a\n- [ ] |\n  - [ ] ",
      "- a\n  - |\n    - [ ] ",
      indent,
    ],
  ])("%s", (_, before, after, key) => {
    expect(press(before, key)).toBe(after);
  });
  test("never more than one deeper than the line above, and never past the edge", () => {
    expect(isIdle("- a\n  - b|", indent)).toBe(true);
    expect(isIdle("- a|\n- b", indent)).toBe(true);
    expect(isIdle("- a|\n  - b", outdent)).toBe(true);
    // An empty todo that cannot go there stays what it is.
    expect(isIdle("- [ ] |", indent)).toBe(true);
    expect(isIdle("- [ ] |", outdent)).toBe(true);
  });
});

test("Ctrl+Enter goes round: bullet, open todo, done, bullet", () => {
  let now = from("- a\n  - b| c ^bot");
  const seen = [0, 1, 2].map(() => {
    now = cycle(now);
    return drawn(now);
  });
  expect(seen).toEqual(["- a\n  - [ ] b| c ^bot", "- a\n  - [x] b| c ^bot", "- a\n  - b| c ^bot"]);
});

/** A pad as it was known, or as it is by now, with what a saved body has more. */
const withSaved = (known: string, saved: string, now: Outline = { lines: [], cursor: null }) => {
  const lines = readLines(known);
  const added = additionsTo(lines, saved);
  return (
    added &&
    writeLines(withAdditions(now.lines.length ? now : { lines, cursor: null }, added).lines)
  );
};
describe("what the server puts in by itself", () => {
  test.each([
    ["- a\n- b", "- a\n- b [sent](/chat/1)\n- [ ] c ^bot"],
    ["- a ^bot", "- a ^bot [sent](/chat/1)"],
    ["", "- a ^bot\n- b ^bot"],
    ["- a\n- ", "- a\n- \n- b ^bot"],
  ])("is known: %j, then %j", (known, saved) => {
    expect(withSaved(known, saved)).toBe(saved);
  });
  test.each([
    ["- a", "- b"],
    ["- a", "- a\n- b"],
    ["- a\n- b", "- a"],
    ["- a", "- [ ] a ^bot"],
    ["- a ^bot", "- a"],
  ])("is not any other change: %j, then %j", (known, saved) => {
    expect(withSaved(known, saved)).toBeNull();
  });
  test("comes under what is typed by then, and takes the place of an empty pad", () => {
    const mine = { lines: readLines("- mine"), cursor: null };
    expect(withSaved("", "- a ^bot", mine)).toBe("- mine\n- a ^bot");
    const blank = readLines("");
    const added = additionsTo(blank, "- a ^bot");
    const cursor = { line: blank[0]?.id ?? 0, from: 0, to: 0 };
    const now = added && withAdditions({ lines: blank, cursor }, added);
    expect(now?.cursor).toEqual({ line: now?.lines[0]?.id ?? 0, from: 1, to: 1 });
  });
  test("the bot's mark is taken off alone", () => {
    const lines = readLines("- a ^bot [sent](/chat/1)");
    const next = unmark({ lines, cursor: null }, lines[0]?.id ?? 0);
    expect(writeLines(next.lines)).toBe("- a [sent](/chat/1)");
    expect(next.lines.some(isBots)).toBe(false);
  });
});

test("a tap on a box checks it or opens it again, and leaves the cursor", () => {
  const outline = from("- [ ] a\n- b|");
  const id = outline.lines[0]?.id ?? 0;
  const once = toggle(outline, id);
  expect(drawn(once)).toBe("- [x] a\n- b|");
  expect(drawn(toggle(once, id))).toBe("- [ ] a\n- b|");
  expect(toggle(outline, outline.lines[1]?.id ?? 0)).toBe(outline);
});

describe("Backspace at the start", () => {
  test.each([
    ["joins the line above", "- one\n- |two", "- one|two"],
    ["also a deeper one", "- one\n  - |two", "- one|two"],
    ["an empty one that is deeper goes out first", "- a\n  - b\n  - |", "- a\n  - b\n- |"],
    ["an empty todo goes out as a bullet", "- a\n  - [x] |", "- a\n- |"],
    ["and at the edge goes away", "- a\n  - b\n- |", "- a\n  - b|"],
    ["what is under it stays under it", "- a\n- |b\n  - c", "- a|b\n  - c"],
    [
      "however deep the line above is",
      "- a\n  - b\n- |c\n  - d\n- e",
      "- a\n  - b|c\n    - d\n- e",
    ],
    ["an empty line above gives way", "- \n- [ ] |b", "- [ ] |b"],
    ["an empty first line goes", "- |\n- [x] b", "- [x] |b"],
    [
      "the marks of both are kept",
      "- a ^bot\n- |b ^bot [sent](/chat/1)",
      "- a|b ^bot [sent](/chat/1)",
    ],
    ["and come in their order", "- a [sent](/chat/1)\n- |b ^bot", "- a|b ^bot [sent](/chat/1)"],
  ])("%s", (_, before, after) => {
    expect(press(before, backspace)).toBe(after);
  });
  test("is the browser's anywhere else, and does nothing on the first line", () => {
    expect(isIdle("- a\n- b|", backspace)).toBe(true);
    expect(isIdle("- a\n- |b|", backspace)).toBe(true);
    expect(isIdle("- |a\n- b", backspace)).toBe(true);
    expect(isIdle("- |", backspace)).toBe(true);
  });
});

test("Delete at the end takes the next line in", () => {
  expect(press("- a|\n  - b\n    - c", deleteForward)).toBe("- a|b\n  - c");
  expect(isIdle("- a|b\n- c", deleteForward)).toBe(true);
  expect(isIdle("- a|", deleteForward)).toBe(true);
});

const up: Key = (now) => move(now, -1);
const down: Key = (now) => move(now, 1);
describe("Alt with Up or Down", () => {
  test.each([
    [
      "past the one before, each with its own",
      "- a\n  - b\n- c|\n  - d",
      "- c|\n  - d\n- a\n  - b",
    ],
    ["the first of a branch to the branch before", "- a\n- b\n  - c|", "- a\n  - c|\n- b"],
  ])("up: %s", (_, top, bottom) => {
    expect(press(top, up)).toBe(bottom);
    // Down is the way back.
    expect(press(bottom, down)).toBe(top);
  });
  test("goes no further than there are lines it can be under", () => {
    expect(isIdle("- a|\n- b", up)).toBe(true);
    expect(isIdle("- a\n  - b|", up)).toBe(true);
    expect(isIdle("- a\n  - b|", down)).toBe(true);
    expect(isIdle("- a\n- b|\n  - c", down)).toBe(true);
    expect(isIdle("- a\n  - b\n    - c|\n- d", down)).toBe(true);
  });
});

const put = (before: string, text: string) => {
  const next = paste(from(before), text);
  return next && drawn(next);
};
describe("what is pasted", () => {
  test.each([
    ["lines", "- |", "one\ntwo\n\nthree\n", "- one\n- two\n- three|"],
    [
      "a list, under the line it is put in",
      "- a\n  - |",
      "* one\n    * [ ] two\n    * [x] three\n* four",
      "- a\n  - one\n    - [ ] two\n    - [x] three\n  - four|",
    ],
    ["with tabs", "- |", "- a\n\t- b\n\t\t- c\n- d", "- a\n  - b\n    - c\n- d|"],
    ["in the middle of words", "- be|fore", "one\r\ntwo", "- beone\n- two|fore"],
    ["in the place of what is selected", "- a|bc|d", "one\ntwo", "- aone\n- two|d"],
    ["a list that begins deeper than it goes on", "- |", "    - a\n- b", "- a\n- b|"],
    ["one line of a list, in an empty one", "- |", "- [ ] Ask", "- [ ] Ask|"],
    ["one line with its break", "- a|", "b\n", "- ab|"],
    ["marks", "- |", "- a ^bot\n- b", "- a ^bot\n- b|"],
    ["all else as it is", "- |", "1. **one**\n# two", "- 1. **one**\n- # two|"],
  ])("%s", (_, before, text, after) => {
    expect(put(before, text)).toBe(after);
  });
  test("is left to the browser where it is words for one line", () => {
    expect(put("- a|", " and b")).toBeNull();
    expect(put("- a|", "- b")).toBeNull();
    expect(put("- |", "\n\n")).toBeNull();
  });
});

const type = (before: string, value: string, caret = value.length, isComposing = false) => {
  const now = from(before);
  return drawn(typed(now, now.cursor?.line ?? 0, value, caret, isComposing));
};
describe("what the text of a line became", () => {
  test("is its text, and its marks are as they were", () => {
    expect(type("- a| ^bot", "ab")).toBe("- ab| ^bot");
  });
  test("with a break in it is Enter, as a phone's keyboard may put it", () => {
    expect(type("  - ab|", "a\nb", 2)).toBe("  - a\n  - |b");
    expect(type("- a\n  - |", "\n", 1)).toBe("- a\n- |");
  });
  test("with a box at its start is a todo, as it will be read the next time", () => {
    expect(type("- |", "[ ] ")).toBe("- [ ] |");
    expect(type("- a|", "[x] a", 4)).toBe("- [x] |a");
  });
  test("is not changed while a word is composed, and is once that is over", () => {
    const now = from("- |");
    const id = now.cursor?.line ?? 0;
    const during = typed(now, id, "[ ] a", 5, true);
    expect(during.lines[0]).toMatchObject({ kind: "bullet", text: "[ ] a" });
    expect(drawn(typed(during, id, "[ ] a", 5))).toBe("- [ ] a|");
  });
});

test("the lines beside the one with the cursor", () => {
  expect(beside(from("- a\n- |b"), -1)?.text).toBe("a");
  expect(beside(from("- a\n- |b"), 1)).toBeNull();
});

const found = (text: string) => addressesIn(text).map(({ href }) => href);
test("only an address written out in full is one, without what ends the sentence", () => {
  expect(found("See https://example.com/a?b=1, or (http://example.com/c_(d)).")).toEqual([
    "https://example.com/a?b=1",
    "http://example.com/c_(d)",
  ]);
  expect(found("mailto:sam@example.com and notes.md, javascript:alert(1)")).toEqual([
    "mailto:sam@example.com",
  ]);
  expect(piecesOf("a https://example.com.")).toEqual([
    { from: 0, text: "a " },
    { from: 2, text: "https://example.com", href: "https://example.com" },
    { from: 21, text: "." },
  ]);
});
