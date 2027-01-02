import { describe, expect, test } from "bun:test";
import type { Card, NeedsItem } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { left } from "@/lib/format.ts";
import { pathOf } from "@/lib/front.ts";
import { needsGroups, needsYou } from "@/lib/needs.ts";
import { needsCount, withCards } from "@/lib/open-items.ts";
import { NeedsPanel } from "./NeedsYou.tsx";
import { Then } from "./Then.tsx";

/* What needs the person in all chats: on top of the chat list, and in the view of its own. */

const HOUR = 60 * 60 * 1000;
const now = Date.parse(new Date(2026, 0, 5, 12).toISOString());
const at = (hours: number) => new Date(now + hours * HOUR).toISOString();

const item = (id: string, since: string, card: object): NeedsItem => ({
  thread: { id: `t-${id}`, title: `Chat ${id}`, icon: null },
  message: `m-${id}`,
  since,
  card: { id, ...card } as Card,
});
const ask = (id: string, hours = -1, change: object = {}) =>
  item(id, at(hours), {
    kind: "ask",
    ask: { text: `Ask ${id}`, options: [], answer: null, withdrawn: null, ...change },
  });
const approval = (id: string, ends: number) =>
  item(id, at(-2), {
    kind: "approval",
    request: { actions: [{ id: "1", line: `Do ${id}` }], ends: at(ends), answer: null },
  });

/** A step that comes back after so many hours. */
const putOff = (id: string, hours: number) =>
  item(id, at(hours), {
    kind: "step",
    step: {
      title: `Step ${id}`,
      answers: [{ answer: "later", until: at(hours), check: null }],
      withdrawn: null,
    },
  });

const ids = (items: NeedsItem[]) => items.map(({ card }) => card.id);
const then = (items: NeedsItem[]) => {
  const [, ...rest] = pathOf(items, [], now);
  return renderToStaticMarkup(
    <MemoryRouter>
      <Then rest={rest} count={rest.length + 1} now={now} />
    </MemoryRouter>,
  );
};
const panel = (items: NeedsItem[] | null) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={["/chat/needs-you"]}>
      <NeedsPanel items={items && needsYou(items, now)} sheets={[]} now={now} />
    </MemoryRouter>,
  );
const rowsIn = (html: string) => html.match(/<li/gu)?.length ?? 0;

describe("what follows the current item", () => {
  test("is not there when nothing follows", () => {
    expect(then([])).toBe("");
    expect(then([ask("only")])).toBe("");
  });

  test("is five at most, and leads to all of it with the whole number", () => {
    const many = Array.from({ length: 12 }, (_, i) => ask(`n${i}`, -i));
    const two = then(many.slice(0, 2));
    expect(rowsIn(two)).toBe(1);
    expect(two).toContain("All that needs you (2)");
    const all = then(many);
    expect(rowsIn(all)).toBe(5);
    expect(all).toContain("All that needs you (12)");
    expect(all).toContain('href="/chat/needs-you"');
    // The oldest is the current item, and then the next five.
    expect(all).not.toContain("Ask n11");
    expect(all).toContain("Ask n10");
    expect(all).toContain("Ask n6<");
    expect(all).not.toContain("Ask n5<");
  });

  test("a row says what it is, in which thread and how long it is there or has left", () => {
    const html = then([approval("first", 2), ask("a", -5), approval("b", 3)]);
    expect(html).toContain('href="/chat/t-b?m=m-b&amp;c=b"');
    expect(html).toMatch(/aria-label="Approval request: Do b\. Since [^"]+\. In Chat b\. Ends /u);
    expect(html).toContain("ends in 3 h");
    expect(html).toMatch(/aria-label="Question: Ask a\. Since 7:00 am\. In Chat a"/u);
    expect(html).toContain(">5h<");
  });

  test("a thread has its icon before its title, and one without has none", () => {
    const html = then([
      ask("first", -9),
      { ...ask("a"), thread: { id: "t", title: "The ride", icon: "\u{1f6b2}" } },
      ask("b"),
    ]);
    expect(html).toMatch(/<span aria-hidden="true" class="emoji[^"]*">\u{1f6b2}<\/span>The ride/u);
    expect(html.match(/class="emoji/gu)).toHaveLength(1);
    expect(html).toMatch(/aria-label="[^"]+ In The ride"/u);
  });
});

describe("the view of all of it", () => {
  const all = [ask("new", -1), approval("far", 100), ask("old", -9), approval("near", 20)];

  test("has a group for each step of the order, and none that is empty", () => {
    const named = (items: NeedsItem[], when = now) =>
      needsGroups(needsYou(items, when), when).map((group) => [group.name, ids(group.items)]);
    expect(named(all)).toEqual([
      ["Ends within 24 hours", ["near"]],
      ["Approvals", ["far"]],
      ["Questions", ["old", "new"]],
    ]);
    // By the page's own clock one moves up, and one is over.
    expect(named(all, now + 80 * HOUR)).toEqual([
      ["Ends within 24 hours", ["far"]],
      ["Questions", ["old", "new"]],
    ]);
    const html = panel(all);
    expect(html.match(/<h3[^>]*>[^<]+/gu)?.map((name) => name.split(">")[1])).toEqual([
      "Ends within 24 hours",
      "Approvals",
      "Questions",
    ]);
    expect(rowsIn(html)).toBe(4);
  });

  test("has a step that was put off from its day on, before a new one", () => {
    const fresh = item("fresh", at(-30), {
      kind: "step",
      step: { title: "Step fresh", answers: [], withdrawn: null },
    });
    const items = [fresh, putOff("back", 20), ask("a")];
    expect(ids(needsYou(items, now))).toEqual(["a", "fresh"]);
    const when = now + 20 * HOUR;
    expect(needsGroups(needsYou(items, when), when).at(-1)).toMatchObject({
      name: "Your steps",
      items: [{ card: { id: "back" } }, { card: { id: "fresh" } }],
    });
  });

  test("says when it is empty, and when it is not known yet", () => {
    expect(panel([])).toContain("Nothing needs you.");
    expect(panel(null)).toContain("Loading");
    expect(panel(null)).not.toContain("Nothing needs you.");
  });
});

test("it is as many as the thread list counts, as one ends and one comes back by the clock", () => {
  const items = [ask("a"), ask("b"), approval("c", 1), approval("d", 30), putOff("e", 20)];
  const needs = { asks: 2, steps: 0, later: [at(20)], approvals: [at(1), at(30)] };
  for (const hours of [0, 1, 19, 20, 30]) {
    const when = now + hours * HOUR;
    expect(needsYou(items, when)).toHaveLength(needsCount(needs, when));
  }
});

test("a card that was answered on the page leaves it at once", () => {
  const items = [ask("a"), ask("b")];
  const answered = ask("a", -1, { answer: { stage: null } }).card;
  expect(ids(needsYou(withCards(items, [answered]), now))).toEqual(["b"]);
});

test("the time left is short, and never none", () => {
  expect([0.001, 0.7, 3.9, 47, 49, 200].map((hours) => left(at(hours), now))).toEqual([
    "1 min",
    "42 min",
    "3 h",
    "47 h",
    "2 d",
    "8 d",
  ]);
});
