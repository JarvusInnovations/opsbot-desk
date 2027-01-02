import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import {
  daysAfter,
  isDay,
  monthsAfter,
  nearWords,
  padPath,
  shortDay,
  todayIn,
  weeksOf,
} from "@/lib/days.ts";
import { Desk } from "@/lib/desk.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { readLines } from "@/lib/outline.ts";
import { OpenPad, type PadState } from "@/lib/pads.ts";
import { Month } from "./DayCalendar.tsx";
import { FromPad } from "./FromPad.tsx";
import { PadEditor } from "./PadEditor.tsx";
import { KeptText, PadLockNotice } from "./PadLock.tsx";
import { PadSend } from "./PadSend.tsx";
import { SaveBar } from "./SaveBar.tsx";
import { PadRow } from "./SearchSheet.tsx";
import { Annotations } from "@/pages/EventPadPage.tsx";
import { TodoRow } from "./TodoList.tsx";

/* What is on the screen of a pad as it stands. What is pressed and typed is in e2e. */

const TODAY = "2027-03-14";
const nothing = () => {};
const html = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>{node}</DeskContext>
    </MemoryRouter>,
  );
const words = (markup: string) => markup.replaceAll(/<[^>]*>/gu, " ").replaceAll(/\s+/gu, " ");

const pad = new OpenPad("day:2027-03-14");
const state = (body: string, change: Partial<PadState> = {}): PadState => ({
  ...pad.state(),
  state: "ready",
  outline: { lines: readLines(body), cursor: null },
  ...change,
});
const editor = (body: string, change: Partial<PadState> = {}, lit: number | null = null) =>
  html(
    <PadEditor
      pad={pad}
      state={state(body, change)}
      lit={lit}
      onTyping={nothing}
      onEscape={nothing}
    />,
  );
const BODY = "- Hut\n  - [ ] Ask ^bot [sent](/chat/01ab)\n  - [x] See https://example.com/a";

describe("the outline", () => {
  test("is a list with a box for each line, which says where it is and what", () => {
    const shown = editor(BODY);
    expect(shown.match(/<textarea/gu)).toHaveLength(3);
    expect(shown).toContain('aria-label="Line 1, level 1, bullet"');
    expect(shown).toContain('aria-label="Line 2, level 2, open todo"');
    expect(shown).toContain('aria-label="Line 3, level 2, done todo"');
    expect(shown.match(/aria-level="2"/gu)).toHaveLength(2);
    expect(shown).toContain('aria-checked="false" aria-label="Done: Ask"');
    // One line is in the order of the Tab key.
    expect(shown.match(/<textarea[^>]*tabindex="0"/giu)).toHaveLength(1);
  });

  test("shows a mark as a tag, and never in the text that is typed", () => {
    const shown = editor(BODY);
    expect(shown).toMatch(/<textarea[^>]*>Ask<\/textarea>/u);
    expect(shown).toContain('href="/chat/01ab"');
    expect(words(shown)).toContain("Bot");
    expect(shown).not.toContain("^bot");
  });

  test("opens an address apart, and formats nothing", () => {
    const shown = editor("- See https://example.com/a and **b** <i>c</i>");
    expect(shown).toContain(
      'href="https://example.com/a" target="_blank" rel="noopener noreferrer"',
    );
    expect(shown).toContain('aria-label="Open example.com in a new tab"');
    expect(shown).toContain("**b** &lt;i&gt;c&lt;/i&gt;");
  });

  const A = "https://example.com/a";
  const B = "https://example.com/b";
  test.each([
    ["at the start", `${A}, and a new tube`, [A]],
    ["in the middle", `See ${A}, and a new tube`, [A]],
    ["at the end", `See ${A}`, [A]],
    ["more than one", `${A} or ${B}, then ${A}.`, [A, B, A]],
  ])("draws a link where it is in the text: %s", (_, text, links) => {
    // Under the box of a line that can be typed in, and in one that can only be read.
    const copy =
      /<span[^>]*data-copy[^>]*>(.*?)\u200B<\/span>/u.exec(editor(`- ${text}`))?.[1] ?? "";
    const read = /<span class="[^"]*min-h-\[1lh\][^"]*">(.*?)<\/span>/u.exec(
      editor(`- ${text}`, { reading: "locked" }),
    )?.[1];
    for (const [drawn = "", tag] of [
      [copy, "span"],
      [read, "a"],
    ] as const) {
      expect(drawn.replaceAll(/<[^>]*>/gu, "")).toBe(text);
      const found = drawn.matchAll(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`, "gu"));
      expect([...found].map(({ 1: link }) => link)).toEqual(links);
    }
  });

  test("can only be read while another device edits it", () => {
    const shown = editor(BODY, { reading: "locked" });
    expect(shown).not.toContain("<textarea");
    expect(shown.match(/role="checkbox"[^>]*disabled=""/gu)).toHaveLength(2);
  });

  test("marks the line that was led to", () => {
    expect(editor(BODY, {}, 2).match(/animate-lit/gu)).toHaveLength(1);
  });
});

const sendWords = (change: Partial<PadState>) =>
  words(html(<PadSend pad={pad} state={state("", change)} />));
/** The outline with the menu of one line. */
const menuOf = (outline: PadState["outline"], line?: number) =>
  editor("", { outline: { ...outline, cursor: { line: Number(line), from: 0, to: 0 } } });

describe("selecting lines", () => {
  const { outline } = state(`${BODY}\n- Last`);
  const [hut, ask] = outline.lines.map(({ id }) => id);
  const chosen = (ids: (number | undefined)[]) => {
    const some = ids.map(Number);
    return { outline, choice: { ids: some, anchor: Number(hut), at: Number(hut) } };
  };
  /** The names of the controls of the bar, with a line through what cannot be done. */
  const controls = (change: Partial<PadState>) =>
    [
      ...html(<PadSend pad={pad} state={state("", change)} />).matchAll(
        /<button([^>]*)>(.*?)<\/button>/gu,
      ),
    ].map(([, attributes = "", inside = ""]) => {
      const name = /aria-label="([^"]*)"/u.exec(attributes)?.[1] ?? words(inside).trim();
      return attributes.includes('aria-disabled="true"') ? `-${name}-` : name;
    });

  test("makes each line a box that says what it is and whether it is selected", () => {
    const shown = editor("", chosen([hut]));
    expect(shown).not.toContain("<textarea");
    expect(shown).toContain('aria-checked="true" aria-label="Select line 1,');
    expect(shown).toContain(
      'aria-checked="false" aria-label="Select line 2, level 2, open todo, goes along: Ask"',
    );
    expect(shown).toContain(
      'aria-checked="false" aria-label="Select line 4, level 1, bullet: Last"',
    );
    // Only the line the keyboard is in is in the order of the Tab key.
    expect(shown.match(/role="checkbox" data-choose[^>]*tabindex="0"/giu)).toHaveLength(1);
  });

  test("says how many are selected, and how many go", () => {
    expect(sendWords(chosen([hut]))).toContain("1 selected, 3 in all");
    expect(sendWords(chosen([hut, ask]))).toContain("2 selected, 3 in all");
    expect(sendWords(chosen([ask]))).toContain("1 selected Take off");
    expect(sendWords(chosen([]))).toContain("None selected");
  });

  const ALL = ["Copy", "Send to the bot", "Move", "Indent", "Unindent", "Delete"];
  test("has the same things to do in the menu of a line and in the bar", () => {
    const itemsOf = (line?: number) =>
      [...menuOf(outline, line).matchAll(/role="menuitem"[^>]*>(.*?)<\/button>/gu)].map(
        ({ 1: inside = "" }) => words(inside).trim(),
      );
    // With lines under it, the line can be copied alone, and the other copy says what it takes.
    expect(itemsOf(hut)).toEqual([
      "Select line(s)",
      "Copy line",
      "Copy with nested lines",
      ...ALL.slice(1),
    ]);
    const menu = menuOf(outline, ask);
    expect(itemsOf(ask)).toEqual(["Select line(s)", ...ALL, "Take off the tag “Bot”"]);
    expect(menu).toMatch(/Select line\(s\)<\/button><div role="separator"/u);
    expect(controls(chosen([ask])).filter((name) => name !== "Done")).toEqual([
      "Take off the tag “Bot”",
      // It is the first under its line.
      ...ALL.map((name) => (name === "Indent" ? "-Indent-" : name)),
    ]);
  });

  test("offers only what can be done with them", () => {
    expect(controls(chosen([hut]))).toEqual([
      "Done",
      ...ALL.map((name) => (/ndent/u.test(name) ? `-${name}-` : name)),
    ]);
    expect(controls(chosen([]))).toEqual(["Done", ...ALL.map((name) => `-${name}-`)]);
  });

  test("has only Move and Cancel while they are moved, and a line that says where to", () => {
    const moving = { to: { after: null, depth: 0 }, isAlone: false };
    const now = { ...chosen([ask]), moving };
    expect(controls(now)).toEqual(["Cancel", "Move"]);
    expect(sendWords(now)).toContain("Moving 1 line");
    const shown = editor("", now);
    expect(shown).toContain('role="slider"');
    expect(shown).toContain('aria-valuetext="At the top, level 1"');
    expect(shown.match(/data-choose="\d+" disabled=""/gu)).toHaveLength(4);
  });

  test("says what was done, with Undo while it was the last change", () => {
    const told = { words: "Deleted 2 lines", lines: outline.lines };
    expect(sendWords({ outline, told })).toContain("Deleted 2 lines Undo");
    expect(sendWords({ outline, told: { ...told, lines: [] } })).not.toContain("Deleted");
    expect(sendWords({ outline, told: { words: "Copied 1 line", lines: null } })).not.toContain(
      "Undo",
    );
  });
});

test("a message with lines of a pad says which pad", () => {
  const from = { kind: "day", key: "day:2026-03-14", day: "2026-03-14", lines: [] } as const;
  expect(words(html(<FromPad pad={{ ...from, lines: [] }} />))).toContain(
    "From your pad: Sat, Mar 14, 2026",
  );
  const event = { kind: "event", key: "event:a", day: "2026-03-14", title: "Trail committee" };
  expect(words(html(<FromPad pad={{ ...event, kind: "event", lines: [] }} />))).toContain(
    "From your pad: Trail committee, Sat, Mar 14, 2026",
  );
});

const bar = (change: Partial<PadState>) =>
  html(<SaveBar pad={pad} state={state("- a", change)} onLeave={nothing} />);
describe("the bar", () => {
  test("is there only with something to save", () => {
    expect(bar({})).not.toContain("<button");
    const shown = bar({ isDirty: true, saveAt: Date.now() + 20_000 });
    expect(words(shown)).toContain("Saves in 20 s");
    expect(words(shown)).toContain("Discard Save now");
  });
  test("says why it could not save", () => {
    const shown = bar({ isDirty: true, saveProblem: "The Desk did not answer." });
    expect(shown).toContain('role="alert"');
    expect(words(shown)).toContain("Not saved. The Desk did not answer.");
  });
});

const notice = (change: Partial<PadState>) =>
  words(
    html(<PadLockNotice pad={pad} state={state("", change)} ref={null} onFocus={nothing} />),
  ).trim();
describe("the lock", () => {
  const lock = { device: "d", name: "Safari on iPhone", mine: false, until: "" };
  test.each<[Partial<PadState>, string]>([
    [{}, ""],
    [{ reading: "locked", lock }, "Editing on Safari on iPhone Edit here"],
    [
      { reading: "lost", lock },
      "This pad is now being edited on Safari on iPhone, and no longer here. Edit here",
    ],
    [{ reading: "lost" }, "This pad was taken over by another device. Edit here"],
  ])("is said in words (%#)", (change, said) => {
    expect(notice(change)).toBe(said);
  });
  test("what was typed is beside it, to copy and not to put back", () => {
    const one = { id: "1", body: "- a\n  - b", base: null, at: "" };
    const kept = [{ ...one, why: "lost" as const }];
    const shown = html(<KeptText pad={pad} state={state("", { kept })} />);
    expect(shown).toContain("- a\n  - b</pre>");
    expect(shown).toContain("Copy");
    expect(shown).not.toContain("Put it back");
    const discarded = html(
      <KeptText pad={pad} state={state("", { kept: [{ ...one, why: "discarded" }] })} />,
    );
    expect(words(discarded)).toContain("Restore what you discarded");
  });
});

describe("days", () => {
  test("are counted without a clock", () => {
    expect(daysAfter("2027-02-28", 1)).toBe("2027-03-01");
    expect(daysAfter("2027-01-01", -1)).toBe("2026-12-31");
    expect(monthsAfter("2027-01-31", 1)).toBe("2027-02-28");
    expect(monthsAfter("2027-01-31", -2)).toBe("2026-11-30");
    expect([isDay("2028-02-29"), isDay("2027-02-29"), isDay("today")]).toEqual([
      true,
      false,
      false,
    ]);
  });
  test("today is the one in the Desk's time zone", () => {
    const at = Date.parse("2027-03-14T23:30:00Z");
    expect(todayIn("Europe/Zurich", at)).toBe("2027-03-15");
    expect(todayIn("America/New_York", at)).toBe("2027-03-14");
  });
  test("have names", () => {
    expect(nearWords("2027-03-13", TODAY)).toBe("Yesterday");
    expect(nearWords("2027-03-16", TODAY)).toBeNull();
    expect(shortDay("2026-12-31", TODAY)).toBe("Thu, Dec 31, 2026");
  });
  test("a month has whole weeks", () => {
    const weeks = weeksOf(TODAY);
    expect([weeks.length, weeks[0]?.[0], weeks.at(-1)?.[6]]).toEqual([
      5,
      "2027-02-28",
      "2027-04-03",
    ]);
    expect(weeksOf("2026-02-10")).toHaveLength(4);
  });
  test("the calendar marks the ones with notes, in words as well", () => {
    const shown = html(
      <Month
        at="2027-03-20"
        day="2027-03-18"
        today={TODAY}
        marked={new Set(["2027-03-11"])}
        onMove={nothing}
        onPick={nothing}
      />,
    );
    expect(shown).toContain('aria-label="Thursday, March 11, 2027, has notes"');
    expect(shown.match(/data-notes="true"/gu)).toHaveLength(1);
    expect(shown).toContain('aria-label="Sunday, March 14, 2027" aria-current="date"');
    expect(shown.match(/aria-selected="true"/gu)).toHaveLength(1);
    expect(shown.match(/tabindex="0"/giu)).toHaveLength(1);
  });
});

const ofOne = (value: string) => html(<Annotations all={[{ label: "room", value }]} />);

describe("the annotations of an event", () => {
  test("are labels and values in their order, and nothing where there are none", () => {
    const all = [
      { label: "room", value: "3B" },
      { label: "agenda", value: "On paper" },
    ];
    expect(words(html(<Annotations all={all} />))).toContain("room 3B agenda On paper");
    expect(html(<Annotations all={[]} />)).toBe("");
  });
  test("are a link only where the value is the address of a web page", () => {
    for (const address of ["https://example.com/a?b=c", "http://example.com/"]) {
      expect(ofOne(address)).toContain(`<a href="${address}" target="_blank"`);
    }
    for (const value of [
      "javascript:alert(1)",
      "JavaScript://example.com/%0aalert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:x",
      "file:///etc/passwd",
      "mailto:sam@example.com",
      "//example.com",
      "https:example.com",
      "see https://example.com",
      "https://example.com or so",
    ]) {
      expect(ofOne(value)).not.toContain("<a ");
    }
  });
  test("are never read as HTML", () => {
    expect(ofOne('<img src=x onerror="alert(1)">')).toContain("&lt;img src=x onerror=");
    expect(ofOne('https://example.com/"><script>')).not.toContain("<script>");
  });
});

describe("where a line is found", () => {
  const hit = { kind: "pad", key: "day:2027-03-11", day: "2027-03-11", line: 3, text: "Ask ^bot" };
  test("search says that it is from a pad and which day, and leads to the line", () => {
    const shown = html(<PadRow hit={{ ...hit, kind: "pad" }} today={TODAY} />);
    expect(shown).toContain('href="/chat?day=2027-03-11&amp;line=3"');
    expect(words(shown)).toContain("Thu, Mar 11 Pad Ask");
    expect(shown).not.toContain("^bot");
  });
  test("an event's pad has its title, and leads to its own page", () => {
    const event = { ...hit, kind: "pad" as const, key: "event:work--1", title: "Committee" };
    const shown = html(<PadRow hit={event} today={TODAY} />);
    expect(shown).toContain('href="/chat/event/work--1?day=2027-03-11&amp;line=3"');
    expect(words(shown)).toContain("Committee Pad");
    expect(padPath(hit, "2027-03-11", 2)).toBe("/chat?line=2");
  });
  test("an open todo has its box beside the way to its line", () => {
    const todo = { ...hit, kind: "day" as const, depth: 1 };
    const shown = html(<TodoRow todo={todo} today={TODAY} onDone={nothing} />);
    expect(shown).toContain('aria-label="Done: Ask"');
    expect(shown).toContain('href="/chat?day=2027-03-11&amp;line=3"');
  });
});
