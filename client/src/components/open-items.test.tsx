import { describe, expect, test } from "bun:test";
import type { Card, OpenCard } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import {
  controlWords,
  needsCount,
  needsWords,
  openItems,
  rowWords,
  withCards,
} from "@/lib/open-items.ts";
import { withReferences } from "@/lib/references.ts";
import { OpenItemsList } from "./OpenItems.tsx";

/* What the drawer of a chat holds, in which order, and when something leaves it. */

const at = (hour: number, minute = 0) => new Date(2026, 0, 5, hour, minute).toISOString();
const now = Date.parse(at(12));

const item = (id: string, since: string, card: object): OpenCard => ({
  message: `m-${id}`,
  since,
  card: { id, ...card } as Card,
});
const ask = (id: string, hour: number, change: object = {}) =>
  item(id, at(hour), {
    kind: "ask",
    ask: { text: `Ask ${id}`, options: [], answer: null, withdrawn: null, ...change },
  });
const approval = (id: string, hour: number, change: object = {}) =>
  item(id, at(hour), {
    kind: "approval",
    request: { actions: [{ id: "1", line: `Do ${id}` }], ends: at(13), answer: null, ...change },
  });
const step = (id: string, hour: number, change: object = {}) =>
  item(id, at(hour), {
    kind: "step",
    step: { title: `Step ${id}`, asked_at: at(hour), answers: [], withdrawn: null, ...change },
  });
const work = (id: string, hour: number, change: object = {}) =>
  item(id, at(hour), {
    kind: "work",
    work: {
      label: `Work ${id}`,
      state: "running",
      started_at: at(hour),
      ended_at: null,
      last_at: at(11, 59),
      steps: 2,
      rev: 1,
      ...change,
    },
  });
const reference = (id: string, number: number, hour: number, change: object = {}) =>
  item(id, at(hour), {
    kind: "reference",
    reference: {
      id,
      repo: "example/trail",
      number,
      type: "pr",
      tag: "TRAIL",
      state: "open",
      title: `Change ${id}`,
      checks: null,
      check_list: [],
      check_count: 0,
      review: null,
      opened_at: at(hour),
      rev: 1,
      ...change,
    },
  });

const ids = (items: OpenCard[]) => items.map(({ card }) => card.id);
const list = (items: OpenCard[] | null) =>
  renderToStaticMarkup(
    <OpenItemsList
      items={items && openItems(items, {}, now)}
      now={now}
      onLead={() => {}}
      onClose={() => {}}
    />,
  );

describe("the drawer", () => {
  const all = [
    reference("issue", 7, 1, { type: "issue" }),
    reference("new", 13, 9),
    reference("old", 12, 2),
    work("w", 3),
    approval("yes", 4),
    step("mine", 5),
    ask("late", 11),
    ask("early", 10),
  ];

  test("has what needs the person first, by kind, and the oldest of a kind first", () => {
    const { needs, flight } = openItems(all, {}, now);
    expect(ids(needs)).toEqual(["early", "late", "mine", "yes"]);
    expect(ids(flight)).toEqual(["w", "old", "new", "issue"]);
    const html = list(all);
    expect(html.indexOf("Needs you")).toBeLessThan(html.indexOf("In flight"));
  });

  test("leaves out a group with nothing in it, and says when nothing is open", () => {
    expect(list([ask("a", 10)])).not.toContain("In flight");
    expect(list([work("w", 3)])).not.toContain("Needs you");
    expect(list([])).toContain("Nothing is open in this thread.");
    expect(list(null)).toContain("Loading");
    expect(list(null)).not.toContain("Nothing is open");
  });

  test("shows the checks and the review of a pull request as its card does", () => {
    const html = list([reference("r", 12, 2, { checks: "failing", review: "changes_requested" })]);
    expect(html).toContain('data-reference="pr open" data-checks="failing"');
    expect(html).toContain("Changes requested</span>");
  });

  test.each([
    ["a pull request", {}, "TRAIL PR#12"],
    ["an issue", { type: "issue" }, "TRAIL#12"],
    ["one of a repository without a tag", { tag: null }, "example/trail PR#12"],
  ])("has the short name of %s before its title, and only the title is cut", (_, change, name) => {
    const row = reference("r", 12, 2, change);
    expect(rowWords(row, now).name).toBe(name);
    const html = list([row]);
    const [, named = "", title = ""] =
      new RegExp(`<span class="([^"]*)">${name}</span><span class="([^"]*)">Change r<`, "u").exec(
        html,
      ) ?? [];
    expect(named).not.toContain("truncate");
    expect(title).toContain("truncate");
  });

  test("says the short name once where there is no title", () => {
    const row = reference("r", 12, 2, { title: null });
    expect(rowWords(row, now).name).toBeUndefined();
    expect(list([row])).toContain(">TRAIL PR#12</span>");
  });
});

describe("an item leaves the drawer", () => {
  test("when its card on the page says it was answered, withdrawn or has ended", () => {
    const items = [ask("a", 10), ask("b", 10), approval("c", 10), work("d", 10), ask("e", 10)];
    const cards = [
      ask("a", 10, { answer: { at: at(11), chosen: [1] } }),
      ask("b", 10, { withdrawn: { at: at(11), reason: null } }),
      approval("c", 10, { answer: { actions: { 1: { decision: "approved" } } } }),
      work("d", 10, { ended_at: at(11), state: "finished", rev: 2 }),
    ].map(({ card }) => card);
    const { needs, flight } = openItems(withCards(items, cards), {}, now);
    expect(ids([...needs, ...flight])).toEqual(["e"]);
  });

  test("as soon as the answer is written, however far it has come with the bot", () => {
    const stages = ["sent", "delivered", "waiting", "reading", null];
    for (const [i, name] of stages.entries()) {
      const answer = { at: at(11), chosen: [1], actions: {}, stage: name && { name, at: at(11) } };
      const cards = [ask("a", 10, { answer }).card, approval("b", 10, { answer }).card];
      const items = withCards([ask("a", 10), approval("b", 10)], cards);
      expect([i, openItems(items, {}, now).needs]).toEqual([i, []]);
    }
  });

  test("when a step is answered, and is back when it is not done or its day begins", () => {
    const needs = (card: OpenCard, hour = 12) =>
      ids(openItems(withCards([step("s", 1)], [card.card]), {}, Date.parse(at(hour))).needs);
    const stage = { name: "sent", at: at(11) };
    const done = { answer: "done", until: null, check: null, stage };
    expect(needs(step("s", 1, { answers: [done] }))).toEqual([]);
    const failed = { ...done, stage: null, check: { at: at(11), ok: false, text: "No" } };
    expect(needs(step("s", 1, { answers: [failed] }))).toEqual(["s"]);
    expect(needs(step("s", 1, { answers: [failed, done] }))).toEqual([]);
    const later = { ...done, answer: "later", until: at(15) };
    expect(needs(step("s", 1, { answers: [later] }))).toEqual([]);
    expect(needs(step("s", 1, { answers: [later] }), 15)).toEqual(["s"]);
    expect(needs(step("s", 1, { answers: [later], withdrawn: { at: at(11) } }), 15)).toEqual([]);
  });

  test("and does not come back with an older card", () => {
    const items = [ask("a", 10, { answer: { at: at(11), chosen: [1] } }), work("w", 3, { rev: 5 })];
    expect(withCards(items, [ask("a", 10).card, work("w", 3).card])).toBe(items);
  });

  test("when the page hears that it was merged", () => {
    const merged = reference("r", 12, 2, { state: "merged", rev: 2 }).card;
    const known = withReferences({}, merged.kind === "reference" ? [merged.reference] : []);
    expect(openItems([reference("r", 12, 2)], known, now).flight).toEqual([]);
    expect(openItems([reference("r", 12, 2, { rev: 3 })], known, now).flight).toHaveLength(1);
  });

  test("when the time to answer has passed, with no word from the server", () => {
    const items = [approval("c", 10)];
    expect(openItems(items, {}, now).needs).toHaveLength(1);
    expect(openItems(items, {}, Date.parse(at(13))).needs).toEqual([]);
  });
});

const words = (...items: OpenCard[]) => controlWords(openItems(items, {}, now));

describe("in words", () => {
  test.each([
    [ask("a", 10), "Ask a", "Question: Ask a. Since 10:00 am"],
    [step("s", 10), "Step s", "Your step: Step s. Since 10:00 am"],
    [
      step("s", 10, { answers: [{ answer: "done", check: { ok: false } }] }),
      "Step s",
      "Your step, checked, and not done yet: Step s. Since 10:00 am",
    ],
    [approval("b", 10), "Do b", "Approval request: Do b. Since 10:00 am"],
    [
      approval("b", 10, { actions: [{ line: "Do it" }, { line: "And that" }] }),
      "2 actions: Do it",
      "Approval request: 2 actions: Do it. Since 10:00 am",
    ],
    [work("w", 9), "Work w", "Work, Running, started 9:00 am, 2 steps: Work w. Since 9:00 am"],
    [
      reference("r", 12, 9, { checks: "passing", review: "approved" }),
      "Change r",
      "Pull request, TRAIL PR#12: Change r. Open, Checks passing, Approved. Since 9:00 am",
    ],
    [
      reference("i", 7, 9, { type: "issue", title: null }),
      "TRAIL#7",
      "Issue, TRAIL#7. Open. Since 9:00 am",
    ],
  ])("%#: %p", (row, text, said) => {
    expect(rowWords(row, now)).toMatchObject({ text, words: said });
  });

  test("the control says how much is open, and how much of it needs the person", () => {
    expect(controlWords(null)).toBe("Open items");
    expect(words()).toBe("Open items: none");
    expect(words(work("w", 3))).toBe("Open items: 1");
    expect(words(work("w", 3), ask("a", 10))).toBe("Open items: 2, 1 thing needs you");
  });

  test("the list counts asks and steps, requests until they end, and what was put off from its day on", () => {
    const needs = { asks: 2, steps: 1, later: [at(11), at(14)], approvals: [at(11), at(13)] };
    expect(needsCount(needs, now)).toBe(5);
    expect(needsCount(needs, Date.parse(at(13)))).toBe(4);
    expect(needsCount(needs, Date.parse(at(14)))).toBe(5);
    expect(needsCount(null, now)).toBe(0);
    expect(needsWords(3)).toBe("3 things need you");
  });
});
