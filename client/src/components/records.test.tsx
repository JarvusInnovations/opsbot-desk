import { describe, expect, test } from "bun:test";
import type { Card, NeedsItem, RecordSheet, ToldRecord } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, type DeskState } from "@/lib/desk.ts";
import { asOf, firstRecords, sheetName } from "@/lib/records.ts";
import { NeedsPanel, NeedsSection } from "./NeedsYou.tsx";

/* The bot's records that need the person and have no card, after the cards in what needs them. */

const HOUR = 60 * 60 * 1000;
const now = Date.parse(new Date(2026, 0, 5, 12).toISOString());
const at = (hours: number) => new Date(now + hours * HOUR).toISOString();

const record = (id: string, change: Partial<ToldRecord> = {}): ToldRecord => ({
  sheet: "tasks",
  id,
  title: `Task ${id}`,
  due: null,
  url: null,
  rank: null,
  since: at(-5),
  sent: null,
  sent_read: false,
  note: null,
  thread: null,
  ...change,
});
const tasks = (records: ToldRecord[], hours: number | null = 0): RecordSheet => ({
  sheet: "tasks",
  told_at: hours === null ? null : at(-hours),
  records,
});
const ask = (id: string): NeedsItem => ({
  thread: { id: `t-${id}`, title: `Chat ${id}`, icon: null },
  message: `m-${id}`,
  since: at(-1),
  card: {
    id,
    kind: "ask",
    ask: { text: `Ask ${id}`, options: [], answer: null, withdrawn: null },
  } as unknown as Card,
});

/** A Desk that holds this much of its state. */
function deskWith(change: Partial<DeskState>): Desk {
  const desk = new Desk();
  const state = { ...desk.state(), ...change };
  desk.state = () => state;
  return desk;
}
const me = { bot: "Hopper" } as DeskState["me"];
const shown = (
  View: typeof NeedsSection | typeof NeedsPanel,
  items: NeedsItem[],
  sheets: RecordSheet[],
  state: Partial<DeskState> = {},
) =>
  renderToStaticMarkup(
    <DeskContext value={deskWith({ me, ...state })}>
      <MemoryRouter>
        <View items={items} sheets={sheets} now={now} isWholeShown={false} />
      </MemoryRouter>
    </DeskContext>,
  );
const rowsIn = (html: string) => html.match(/<li/gu)?.length ?? 0;
const words = (html: string) =>
  html
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();

describe("the rows", () => {
  const sheets = [
    tasks([
      record("a", { due: "2026-01-09", url: "https://example.com/tasks/a" }),
      record("b", { title: "Pay ex\u0430mple.com" }),
    ]),
  ];

  test("have what is due, a way to the page and a Done, under the name of their sheet", () => {
    for (const View of [NeedsSection, NeedsPanel] as const) {
      const html = shown(View, [], sheets);
      expect(rowsIn(html)).toBe(2);
      expect(html).toMatch(/<h3[^>]*><span[^>]*>Tasks<\/span>/u);
      expect(words(html)).toContain("Needs you 2");
      expect(words(html)).toMatch(/Task a Due Fri, Jan 9 .*Done/u);
      expect(html).toContain('aria-label="Open example.com in a new tab: Task a"');
      expect(html).toContain('href="https://example.com/tasks/a" target="_blank" rel="noreferrer"');
      expect(html).toContain('aria-label="Done: Task a"');
      expect(html).not.toContain("as of");
      // As on a card, what can pass for other letters is pointed out.
      expect(words(html)).toContain("Look closely: “ex\u0430mple.com”");
    }
  });

  test("come after the cards, and both are in the number", () => {
    const html = shown(NeedsPanel, [ask("x")], sheets);
    expect(words(html)).toContain("Needs you 3");
    expect(html.indexOf("Ask x")).toBeLessThan(html.indexOf("Task a"));
  });

  test("have the room that the cards leave of five, and more lead to the rest", () => {
    const many = [tasks(["a", "b", "c", "d"].map((id) => record(id)))];
    const html = shown(NeedsSection, [ask("x"), ask("y"), ask("z")], many);
    expect(rowsIn(html)).toBe(5);
    expect(html).toContain("Task b");
    expect(html).not.toContain("Task c");
    expect(html).toContain("Show all (7)");
    const full = shown(NeedsSection, ["1", "2", "3", "4", "5"].map(ask), many);
    expect(rowsIn(full)).toBe(5);
    expect(full).not.toContain("Tasks");
    expect(full).toContain("Show all (9)");
  });

  test("say that one was sent, and then it no longer counts", () => {
    const html = shown(NeedsSection, [], [tasks([record("a", { sent: at(0) }), record("b")])]);
    expect(words(html)).toContain("Needs you 1");
    expect(words(html)).toContain("Task a Sent to Hopper");
    expect(html).not.toContain('aria-label="Done: Task a"');
    const read = [tasks([record("a", { sent: at(0), sent_read: true })])];
    expect(words(shown(NeedsSection, [], read))).toContain("has read this");
    const alone = words(shown(NeedsSection, [], [tasks([record("a", { sent: at(0) })])]));
    expect(alone).toBe("Needs you Tasks Task a Sent to Hopper");
  });

  test("can be taken back while nothing is sent, and say what went wrong", () => {
    const one = [tasks([record("a")])];
    const held = { dones: { "tasks:a": { state: "held" as const, problem: null } } };
    const html = shown(NeedsSection, [], one, held);
    expect(html).toContain('aria-label="Undo: Task a"');
    expect(words(html)).toContain("Not sent yet.");
    const failed = { dones: { "tasks:a": { state: "failed" as const, problem: "No answer." } } };
    const after = shown(NeedsSection, [], one, failed);
    expect(words(after)).toContain("This was not sent. No answer.");
    expect(after).toContain('aria-label="Done: Task a"');
  });
});

describe("how old it is", () => {
  test.each<[number, string | null]>([
    [0.9, null],
    [1, null],
    [1.1, "as of 1 h ago"],
    [3.9, "as of 3 h ago"],
    [47, "as of 47 h ago"],
    [49, "as of 2 d ago"],
  ])("after %p hours: %p", (hours, said) => {
    expect(asOf(at(-hours), now)).toBe(said);
  });

  test("is said beside the name of the sheet", () => {
    expect(words(shown(NeedsSection, [], [tasks([record("a")], 3)]))).toContain(
      "Tasks as of 3 h ago",
    );
  });

  test("a sheet that was never told of has a line and no rows", () => {
    const html = words(shown(NeedsSection, [ask("x")], [tasks([], null)]));
    expect(html).toContain("Tasks: Hopper has not sent this list yet");
    expect(html).toContain("Needs you 1");
    expect(shown(NeedsSection, [], [tasks([], null)])).toBe("");
  });
});

test("a sheet has a name to read", () => {
  expect(["tasks", "house-chores", "to_do"].map(sheetName)).toEqual([
    "Tasks",
    "House chores",
    "To do",
  ]);
});

test("the first few go through the sheets in order", () => {
  const sheets = [tasks([record("a")]), { ...tasks([record("b"), record("c")]), sheet: "errands" }];
  const first = (most: number) =>
    firstRecords(sheets, most).map(({ records }) => records.map(({ id }) => id));
  expect([first(0), first(1), first(2), first(9)]).toEqual([
    [],
    [["a"]],
    [["a"], ["b"]],
    [["a"], ["b", "c"]],
  ]);
});
