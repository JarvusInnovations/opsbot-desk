import { describe, expect, test } from "bun:test";
import type { LinkedWork, NeedsItem, Owed, Work } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { Desk, isOlder } from "@/lib/desk.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { withCards } from "@/lib/open-items.ts";
import { OwedContext, owedView } from "@/lib/owed.ts";
import { WorksContext, linkedLine, workersLine, worksOn } from "@/lib/work.ts";
import { NeedsPanel } from "./NeedsYou.tsx";
import { OwedCard } from "./OwedCard.tsx";
import { WorkCard } from "./WorkCard.tsx";

/* The workers at what the bot owes: on its card, in the view of all of it, and on the worker's card. */

const MINUTE = 60_000;
const now = Date.parse(new Date(2026, 0, 5, 12).toISOString());
const ago = (minutes: number) => new Date(now - minutes * MINUTE).toISOString();
const WHAT = "Write the title section";

const worker = (id: string, change: Partial<LinkedWork> = {}): LinkedWork => ({
  id,
  thread: "t",
  message: `m-${id}`,
  card: `c-${id}`,
  label: `Grid ${id}`,
  kind: "builder",
  state: "running",
  started_at: ago(30),
  ended_at: null,
  last_at: ago(1),
  steps: 4,
  outcome: null,
  rev: 2,
  ...change,
});
const ended = (id: string, state: "finished" | "failed" | "stopped", minutes: number) =>
  worker(id, { state, ended_at: ago(minutes), outcome: "Ready for your review" });
const owed = (workers: LinkedWork[], change: Partial<Owed> = {}): Owed => ({
  id: "o",
  thread: "t",
  message: "m",
  what: WHAT,
  waits_on: null,
  workers,
  promised_at: ago(40),
  state: "open",
  wakes_at: null,
  woke_at: null,
  ended_at: null,
  outcome: null,
  delivered: null,
  reason: null,
  nudged: null,
  rev: 1,
  ...change,
});
const work = (change: Partial<Work> = {}): Work => {
  const { card: _, ...known } = worker("a");
  return {
    ...known,
    step: "Edit grid.ts",
    link: null,
    waits_on: null,
    more_at: null,
    for: [],
    references: [],
    ...change,
  };
};
const html = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>
        <OwedContext value={{ bot: "Robin", staleMs: 120 * MINUTE }}>{node}</OwedContext>
      </DeskContext>
    </MemoryRouter>,
  );
const words = (markup: string) => markup.replaceAll(/<[^>]*>/gu, " ").replaceAll(/\s+/gu, " ");
const item = (workers: LinkedWork[]): NeedsItem => ({
  thread: { id: "t", title: "The grid", icon: null },
  message: "m",
  since: ago(40),
  card: { id: "o-card", kind: "owed", owed: owed(workers) },
});
const view = (...workers: LinkedWork[]) =>
  html(<NeedsPanel view={owedView("Robin", 120 * MINUTE)} items={[item(workers)]} now={now} />);

const card = (workers: LinkedWork[], change: Partial<Owed> = {}) =>
  html(<OwedCard owed={owed(workers, change)} now={now} />);
/** A message with nothing else on it that counts. */
const message = (one: NeedsItem["card"]) => ({ cards: [one] }) as Parameters<typeof isOlder>[0];

describe("the card of what is owed", () => {
  test("has a line for each worker, which says how it stands and leads to it", () => {
    const shown = card([ended("a", "finished", 5), worker("b")]);
    expect(shown.match(/<li/gu)).toHaveLength(2);
    expect(shown).toContain(
      `aria-label="Open the builder that worked on ${WHAT}: Grid a, finished: Ready for your review"`,
    );
    expect(shown).toContain(`aria-label="Open the builder working on ${WHAT}: Grid b, running"`);
    // At rest once it has ended, and the drawing of the work card while it runs.
    expect(shown).toMatch(/data-state="finished"[\s\S]*data-state="running"/u);
    expect(words(shown)).toContain("Grid a · finished: Ready for your review");
  });

  test("has none without a worker, or once it is settled", () => {
    expect(card([])).not.toContain("Workers");
    expect(
      card([worker("a")], { state: "done", ended_at: ago(0), outcome: "There" }),
    ).not.toContain("Grid a");
  });

  test("takes from the work's own card when it last took a step", () => {
    const quiet = worker("a", { last_at: ago(20) });
    expect(linkedLine(quiet, now)).toEqual({ state: "quiet", words: "no step for 20 min" });
    const shown = html(
      <WorksContext value={worksOn([{ kind: "work", id: "c-a", work: work({ rev: 9 }) }])}>
        <OwedCard owed={owed([quiet])} now={now} />
      </WorksContext>,
    );
    expect(shown).toContain('data-state="running"');
    expect(shown).not.toContain("no step for");
  });
});

describe("the view of all that is owed", () => {
  test.each<[string, LinkedWork[], string, string]>([
    ["one that runs", [ended("a", "finished", 5), worker("b")], "1 builder running", "b"],
    ["several that run, the first of them", [worker("a"), worker("b")], "2 running", "a"],
    ["one that waits", [worker("a", { state: "waiting" })], "1 builder waiting", "a"],
    [
      "what ended last, not what started last",
      [ended("a", "failed", 1), ended("b", "finished", 9)],
      "builder failed",
      "a",
    ],
    ["one without a kind", [worker("a", { kind: null })], "1 worker running", "a"],
  ])("has a chip for %s", (_, workers, said, id) => {
    expect(workersLine(workers)).toMatchObject({ words: said, worker: { id } });
    const shown = view(...workers);
    expect(words(shown)).toContain(said);
    expect(shown).toContain(`href="/chat/t?m=m-${id}&amp;c=c-${id}"`);
    expect(shown).toMatch(
      new RegExp(`aria-label="Open the \\w+ (working|that worked) on ${WHAT}: ${said}"`, "u"),
    );
    // The rest of the row leads where it did.
    expect(shown).toContain('href="/chat/t?m=m&amp;c=o-card"');
  });

  test("has no chip without a worker", () => {
    expect(workersLine([])).toBeNull();
    expect(view().match(/href="\/chat\/t/gu)).toHaveLength(1);
  });
});

test("the card of the work says what it is for, while it runs and after", () => {
  const two = ["Write the title section", "Tell them"].map((what, i) => ({
    id: `o${i}`,
    message: "m",
    card: `k${i}`,
    what,
  }));
  for (const change of [{}, { state: "finished", ended_at: ago(0) } as const]) {
    const shown = html(<WorkCard work={work({ ...change, for: two })} />);
    expect(words(shown)).toContain("For: Write the title section For: Tell them");
    expect(shown).toContain('aria-label="For: Tell them. Open what Robin owes"');
  }
  expect(html(<WorkCard work={work()} />)).not.toContain("For:");
});

test("a card with a worker less is the newer one, by its number", () => {
  const before = item([worker("a")]);
  const after = { ...before.card, owed: owed([], { rev: 2 }) } as NeedsItem["card"];
  expect(withCards([before], [after])[0]?.card).toBe(after);
  expect(withCards([{ ...before, card: after }], [before.card])[0]?.card).toBe(after);
  expect(isOlder(message(after), message(before.card))).toBe(false);
  expect(isOlder(message(before.card), message(after))).toBe(true);
});
