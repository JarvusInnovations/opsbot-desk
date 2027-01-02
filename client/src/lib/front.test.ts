import { describe, expect, test } from "bun:test";
import type { Card, NeedsItem, RecordSheet, ToldRecord } from "@opsbot-desk/server/api";
import {
  type PathItem,
  actionOf,
  hasDraft,
  isBusy,
  needWords,
  pathOf,
  splitPath,
} from "./front.ts";

const now = Date.parse("2027-01-04T12:00:00Z");
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const NONE = { answers: {}, asks: {}, steps: {}, dones: {}, notes: {} };

const step = (change: object = {}) =>
  ({
    id: "card-step",
    kind: "step",
    step: {
      id: "step",
      title: "Call the hut",
      answers: [],
      withdrawn: null,
      record: null,
      returns: null,
      returns_optional: false,
      ...change,
    },
  }) as unknown as Card;
const ask = (change: object = {}) =>
  ({
    id: "card-ask",
    kind: "ask",
    ask: {
      id: "ask",
      text: "Which weekend?",
      options: [{ label: "The first" }, { label: "The second" }],
      recommended: null,
      multi: false,
      answer: null,
      withdrawn: null,
      ...change,
    },
  }) as unknown as Card;
const approval = (...lines: string[]) =>
  ({
    id: "card-approval",
    kind: "approval",
    request: {
      id: "request",
      actions: lines.map((line, i) => ({ id: `${i + 1}`, line })),
      ends: at(3),
      answer: null,
    },
  }) as unknown as Card;

describe("the one action of a card", () => {
  test.each<[string, Card, boolean, object]>([
    ["a step with no field", step(), true, { does: "done" }],
    [
      "a step with an optional field",
      step({ returns: "The number", returns_optional: true }),
      true,
      { does: "done" },
    ],
    ["a step with a required field", step({ returns: "The number" }), true, { does: "open" }],
    ["a request with one action", approval("Deploy"), true, { does: "approve", action: "1" }],
    ["the same where approvals are off", approval("Deploy"), false, { does: "open" }],
    ["a request with two actions", approval("Deploy", "Tell them"), true, { does: "open" }],
    [
      "an ask with a recommended option",
      ask({ recommended: 2 }),
      true,
      { does: "choose", number: 2, words: "The second" },
    ],
    ["an ask without one", ask(), true, { does: "open" }],
    ["an ask that takes several", ask({ recommended: 2, multi: true }), true, { does: "open" }],
    ["decisions", { id: "d", kind: "decisions" } as unknown as Card, true, { does: "open" }],
    [
      "a kind it does not know",
      { id: "x", kind: "later" } as unknown as Card,
      true,
      { does: "open" },
    ],
  ])("%s", (_, card, areApprovalsOn, action) => {
    expect(actionOf(card, areApprovalsOn)).toEqual(action as ReturnType<typeof actionOf>);
  });

  test("is to open a step whose card offers to merge", () => {
    expect(actionOf(step(), true, true)).toEqual({ does: "open" });
  });

  test("is not taken where words wait on the card", () => {
    const pending = { state: "undone" as const, problem: null, answer: "done" as const };
    expect(hasDraft(step(), NONE)).toBe(false);
    expect(hasDraft(step(), { ...NONE, steps: { step: pending } })).toBe(false);
    expect(hasDraft(step(), { ...NONE, steps: { step: { ...pending, value: "12" } } })).toBe(true);
    expect(hasDraft(step(), { ...NONE, steps: { step: { ...pending, words: "So" } } })).toBe(true);
  });
});

const item = (card: Card, since: string): NeedsItem => ({
  thread: { id: "t", title: "Hut trip", icon: null },
  message: "m",
  since,
  card,
});
const record = (id: string, sent: string | null = null) =>
  ({ sheet: "tasks", id, title: `Task ${id}`, sent }) as unknown as ToldRecord;
const sheets: RecordSheet[] = [
  { sheet: "tasks", told_at: at(0), records: [record("a"), record("b", at(-1)), record("c")] },
];
const cards = [item(step(), at(-9)), item(ask(), at(-1)), item(approval("Deploy"), at(0))];
const keys = (path: PathItem[]) => path.map(({ key }) => key);

describe("the path", () => {
  test("has the cards in their one order and then the records, without what is with the bot", () => {
    const path = pathOf(cards, sheets, now);
    expect(keys(path)).toEqual(["card-approval", "card-ask", "card-step", "tasks:a", "tasks:c"]);
    // By the page's own clock the request is over.
    expect(keys(pathOf(cards, sheets, now + 4 * 3_600_000))[0]).toBe("card-ask");
    expect(keys(pathOf([], sheets, now, "tasks:b"))).toEqual(["tasks:a", "tasks:b", "tasks:c"]);
  });

  test("keeps the current item while it is held, also when another would come first", () => {
    const path = pathOf(cards, sheets, now);
    const first = splitPath(path, "card-ask", NONE);
    expect(first.current?.key).toBe("card-approval");
    expect(keys(first.rest)).toEqual(["card-ask", "card-step", "tasks:a", "tasks:c"]);
    const asks = { ask: { chosen: [1], state: "held" as const, problem: null } };
    const held = splitPath(path, "card-ask", { ...NONE, asks });
    expect(held.current?.key).toBe("card-ask");
    expect(keys(held.rest)).toEqual(["card-approval", "card-step", "tasks:a", "tasks:c"]);
    expect(splitPath([], null, NONE)).toEqual({ current: null, rest: [] });
  });

  test("keeps a record while a note is written on it", () => {
    const [one] = pathOf([], sheets, now);
    if (!one) {
      throw new Error("There is none.");
    }
    expect(isBusy(one, NONE)).toBe(false);
    const note = { words: "", done: "d", isSending: false, problem: null };
    expect(isBusy(one, { ...NONE, notes: { "tasks:a": note } })).toBe(true);
    expect(
      isBusy(one, { ...NONE, dones: { "tasks:a": { state: "sending", problem: null } } }),
    ).toBe(true);
  });
});

test("the line of another day says how many need the person, and guesses nothing", () => {
  expect([null, 0, 1, 3].map(needWords)).toEqual([
    "Back to today",
    "Nothing needs you today",
    "1 needs you today",
    "3 need you today",
  ]);
});
