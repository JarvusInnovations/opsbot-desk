import { describe, expect, test } from "bun:test";
import type {
  Card,
  LinkedWork,
  NeedsItem,
  OpenCard,
  Owed,
  ThreadSummary,
} from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { Desk } from "@/lib/desk.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { needsYou } from "@/lib/needs.ts";
import { cardCome, controlWords, needsCount, openItems, withCards } from "@/lib/open-items.ts";
import { OwedContext, lasting, nudgeLine, owedGroups, owedLine, owedView } from "@/lib/owed.ts";
import { NeedsPanel } from "./NeedsYou.tsx";
import { OpenItemsList } from "./OpenItems.tsx";
import { OwedCard } from "./OwedCard.tsx";
import { OwedChip } from "./OwedChip.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

/* What the bot owes: its card, its row in the drawer with the worker, the chat list and its header. */

const MINUTE = 60_000;
const now = Date.parse(new Date(2026, 0, 5, 12).toISOString());
const ago = (minutes: number) => new Date(now - minutes * MINUTE).toISOString();
const AROUND = { bot: "Robin", staleMs: 120 * MINUTE };

const owed = (change: Partial<Owed> = {}): Owed => ({
  id: "o",
  thread: "t",
  message: "m",
  what: "Write the title section",
  waits_on: null,
  workers: [],
  promised_at: ago(20),
  state: "open",
  ended_at: null,
  outcome: null,
  delivered: null,
  reason: null,
  nudged: null,
  rev: 0,
  ...change,
});
const item = (id: string, minutes: number, change: Partial<Owed> = {}): NeedsItem => ({
  thread: { id: `t-${id}`, title: `Chat ${id}`, icon: null },
  message: `m-${id}`,
  since: ago(minutes),
  card: {
    id,
    kind: "owed",
    owed: owed({ id, what: `Do ${id}`, promised_at: ago(minutes), ...change }),
  },
});
const ask = (id: string): OpenCard => ({
  message: `m-${id}`,
  since: ago(5),
  card: {
    id,
    kind: "ask",
    ask: { text: `Ask ${id}`, options: [], answer: null, withdrawn: null },
  } as unknown as Card,
});
const work = (id: string, change: object = {}): OpenCard => ({
  message: `m-${id}`,
  since: ago(9),
  card: {
    id: `c-${id}`,
    kind: "work",
    work: {
      id,
      label: `Builder ${id}`,
      state: "running",
      started_at: ago(9),
      ended_at: null,
      last_at: ago(1),
      steps: 3,
      step: "Edit grid.ts",
      for: [],
      rev: 1,
      ...change,
    },
  } as unknown as Card,
});

/** The same worker as the card of what it is for has it. */
const linked = (id: string, change: Partial<LinkedWork> = {}): LinkedWork => {
  const { message, card } = work(id);
  if (card.kind !== "work") {
    throw new Error("That is no work.");
  }
  return { ...card.work, kind: null, outcome: null, message, card: card.id, ...change };
};

const html = (node: React.ReactNode, at = "/chat") =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[at]}>
      <DeskContext value={new Desk()}>
        <OwedContext value={AROUND}>{node}</OwedContext>
      </DeskContext>
    </MemoryRouter>,
  );
const card = (given: Owed) => html(<OwedCard owed={given} now={now} />);
const words = (markup: string) => markup.replaceAll(/<[^>]*>/gu, " ").replaceAll(/\s+/gu, " ");

const nudged = (minutes: number) => ({ number: 1, at: ago(minutes), stage: null });
const drawn = (items: OpenCard[]) => openItems(items, {}, now);
const summary = (change: Partial<ThreadSummary>) =>
  ({
    id: "t",
    title: "The grid",
    icon: null,
    unread: 0,
    updated_at: ago(1),
    last: null,
    pending: null,
    work: null,
    needs: null,
    owed: null,
    ...change,
  }) as ThreadSummary;

const row = (change: Partial<ThreadSummary>) =>
  html(<ThreadRow thread={summary(change)} presence={null} bot="Robin" now={now} />);

describe("the card", () => {
  test("says who owes what, since when and what it waits on, and can be nudged", () => {
    const shown = card(owed({ waits_on: "the builder" }));
    expect(shown).toContain('aria-label="Robin owes: Write the title section"');
    expect(shown).toContain('aria-label="Nudge: Write the title section"');
    expect(shown).toContain('aria-disabled="false"');
    expect(shown).toContain('data-stale="false"');
    expect(words(shown)).toContain("Open since 11:40 am Waits on: the builder");
  });

  test("is stale from the set time on, in stronger words and not in the color of what needs you", () => {
    expect(card(owed({ promised_at: ago(119) }))).toContain('data-stale="false"');
    const shown = card(owed({ promised_at: ago(200) }));
    expect(shown).toContain('data-stale="true"');
    expect(words(shown)).toContain("Still open after 3 h");
    for (const color of ["-go", "-new", "border-ink"]) {
      expect(shown).not.toContain(color);
    }
  });

  test("cannot be nudged for ten minutes after a nudge, and says when that was", () => {
    const just = card(owed({ nudged: nudged(0) }));
    expect(just).toContain('aria-disabled="true"');
    expect(words(just)).toContain("Nudged just now");
    expect(nudgeLine(nudged(9.9), now)).toEqual({ words: "Nudged 9 min ago", canAgain: false });
    expect(nudgeLine(nudged(10), now)).toEqual({ words: "Nudged 10 min ago", canAgain: true });
  });

  test("is one line once it is done, with the way to what delivered it, or dropped, with why", () => {
    const done = card(
      owed({ state: "done", ended_at: ago(0), outcome: "It is in the spec", delivered: "d" }),
    );
    expect(words(done)).toContain("Write the title section done, 12:00 pm: It is in the spec");
    expect(done).toContain('href="/chat/t?m=d"');
    expect(done).not.toContain("<button");
    const dropped = card(owed({ state: "dropped", ended_at: ago(0), reason: "No need" }));
    expect(words(dropped)).toContain("Write the title section dropped, 12:00 pm: No need");
    expect(dropped).not.toContain("text-done");
  });

  test("points out letters that can pass for others", () => {
    expect(words(card(owed({ what: "Write to p\u0430ypal" })))).toContain("Look closely");
  });
});

describe("the drawer", () => {
  test("has it in flight before the workers, and does not count it as needing the person", () => {
    const { needs, flight } = drawn([work("w"), item("a", 10), ask("q")]);
    expect(needs.map(({ card: { id } }) => id)).toEqual(["q"]);
    expect(flight.map(({ card: { id } }) => id)).toEqual(["a", "c-w"]);
    expect(controlWords({ needs, flight })).toBe("Open items: 3, 1 thing needs you");
  });

  test("shows it and its running worker as one row, with the step as it happens", () => {
    const items = [item("a", 200, { workers: [linked("w")] }), work("w"), work("other")];
    const { flight } = drawn(items);
    expect(flight.map(({ card: { id } }) => id)).toEqual(["a", "c-other"]);
    expect(flight[0]?.workers?.map(({ label }) => label)).toEqual(["Builder w"]);
    const shown = html(
      <OpenItemsList items={drawn(items)} now={now} onLead={() => {}} onClose={() => {}} />,
    );
    expect(words(shown)).toContain("Do a 3h Builder w last: Edit grid.ts · 1 min ago");
    expect(shown).toMatch(
      /aria-label="Owed, still open after 3 h, Builder w, Running, [^"]+: Do a\. Since 8:40 am"/u,
    );
    // Two promises can wait on one worker.
    const two = drawn([...items, item("b", 5, { workers: [linked("w"), linked("other")] })]).flight;
    expect(two.map(({ workers }) => workers?.map(({ id }) => id))).toEqual([["w"], ["w", "other"]]);
  });

  test("lets go of a worker that ended, and keeps the promise", () => {
    const { flight } = drawn([
      item("a", 10, { workers: [linked("w")] }),
      work("w", { state: "finished", ended_at: ago(0) }),
    ]);
    expect(flight).toHaveLength(1);
    expect(flight[0]?.workers).toBeUndefined();
  });
});

test("a card only moves forward: nudged, read, nudged again, settled", () => {
  const stage = (name: "sent" | "reading") => ({ name, at: ago(0) });
  const come = [
    owed(),
    owed({ nudged: { number: 1, at: ago(20), stage: stage("sent") } }),
    owed({ nudged: { number: 1, at: ago(20), stage: stage("reading") } }),
    owed({ nudged: { number: 1, at: ago(20), stage: null } }),
    owed({ nudged: { number: 2, at: ago(0), stage: stage("sent") } }),
    owed({ nudged: { number: 2, at: ago(0), stage: null }, state: "done" }),
  ].map((one) => cardCome({ id: "c", kind: "owed", owed: one }));
  expect(come).toEqual(come.toSorted((a, b) => a - b));
  expect(new Set(come).size).toBe(come.length);
  const items = [item("a", 10)];
  const settled = item("a", 10, { state: "dropped", reason: "No need" }).card;
  expect(needsYou(withCards(items, [settled]), now)).toEqual([]);
});

describe("the chat list", () => {
  test("says how many the bot owes, and for how long once the oldest is stale", () => {
    expect(owedLine(null, now, AROUND)).toBeNull();
    expect(owedLine({ open: 1, since: ago(119) }, now, AROUND)).toEqual({
      text: "owes 1",
      words: "Robin owes 1 thing here",
      isStale: false,
    });
    expect(owedLine({ open: 2, since: ago(190) }, now, AROUND)).toEqual({
      text: "owes 2 · 3 h",
      words: "Robin owes 2 things here, the oldest for 3 h",
      isStale: true,
    });
  });

  test("keeps it apart from what needs the person", () => {
    const needs = { asks: 1, steps: 0, later: [], approvals: [] };
    const both = row({ needs, owed: { open: 2, since: ago(190) } });
    expect(needsCount(needs, now)).toBe(1);
    expect(both).toContain('aria-label="1 thing needs you"');
    expect(both).toContain('aria-label="Robin owes 2 things here, the oldest for 3 h"');
    expect(both.match(/bg-go/gu)).toHaveLength(1);
    const only = row({ owed: { open: 2, since: ago(190) } });
    expect(only).not.toContain("bg-go");
    expect(only).not.toContain("needs you");
  });
});

const chip = (items: NeedsItem[] | null, at = "/chat", staleMs = AROUND.staleMs) =>
  html(
    <OwedContext value={{ ...AROUND, staleMs }}>
      <OwedChip items={items && needsYou(items, now)} now={now} />
    </OwedContext>,
    at,
  );

describe("the chip in the header", () => {
  const few = [item("a", 10), item("b", 119), item("c", 30)];

  test("is a link to all of it, with the number and the bot's own name", () => {
    const shown = chip(few);
    expect(shown).toStartWith("<a ");
    expect(shown).toContain('href="/chat/owed"');
    expect(shown).toContain('aria-label="Robin owes 3"');
    expect(shown).toContain('data-stale="false"');
    expect(shown).toContain("text-muted");
    expect(words(shown).trim()).toBe("3");
  });

  test("is not there when nothing is owed, or while that is not known", () => {
    expect(chip(null)).toBe("");
    expect(chip([])).toBe("");
    expect(chip([item("a", 10, { state: "done" })])).toBe("");
  });

  test("is stronger once something is stale, says how many, and has no color", () => {
    const shown = chip([...few, item("d", 120), item("e", 400)]);
    expect(shown).toContain('aria-label="Robin owes 5, 2 past two hours"');
    expect(shown).toContain('data-stale="true"');
    expect(shown).toContain("font-bold");
    for (const color of ["text-muted", "-go", "-new", "border-ink"]) {
      expect(shown.replaceAll("hover:border-ink", "")).not.toContain(color);
    }
    expect(chip([item("a", 60)], "/chat", 60 * MINUTE)).toContain("1 past one hour");
    expect(chip([item("a", 95)], "/chat", 90 * MINUTE)).toContain("1 past 1 h 30 min");
  });

  test("shows when the view is open", () => {
    expect(chip(few)).not.toContain("aria-current");
    expect(chip(few, "/chat/t")).not.toContain("aria-current");
    expect(chip(few, "/chat/owed")).toContain('aria-current="page"');
  });
});

describe("the view of all of it", () => {
  const view = owedView(AROUND.bot, AROUND.staleMs);
  const many = Array.from({ length: 7 }, (_, i) => item(`n${i}`, 30 * (i + 1)));

  test("has what is stale in a group on top, and says when nothing is owed", () => {
    const groups = owedGroups(needsYou(many, now), now, AROUND.staleMs);
    expect(groups.map((group) => [group.name, group.items.length])).toEqual([
      ["For 2 h or more", 4],
      ["For less than 2 h", 3],
    ]);
    const panel = (items: NeedsItem[]) => html(<NeedsPanel view={view} items={items} now={now} />);
    expect(panel(needsYou(many, now)).match(/<li/gu)).toHaveLength(7);
    expect(panel([])).toContain("Robin owes you nothing.");
  });
});

test.each([
  [0, "0 min"],
  [59.9, "59 min"],
  [60, "1 h"],
  [47.9 * 60, "47 h"],
  [48 * 60, "2 d"],
])("%d minutes last %s", (minutes, said) => {
  expect(lasting(minutes * MINUTE)).toBe(said);
});
