import { describe, expect, test } from "bun:test";
import type { AllDone, Message, ThreadSummary } from "@opsbot-desk/server/api";
import { isOpen, needsPerson } from "@opsbot-desk/server/cards";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, isOlder } from "@/lib/desk.ts";
import { openItems } from "@/lib/open-items.ts";
import { DoneCard } from "./DoneCard.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

/* What a card that says all is done shows, as it stands, and the mark on the row. What is pressed is in e2e. */

const at = (hour: number) => new Date(2026, 0, 5, hour).toISOString();
const now = Date.parse(at(14));

const done = (change: Partial<AllDone> = {}): AllDone => ({
  id: "d",
  thread: "t",
  message: "m",
  summary: "The trip is booked.",
  did: ["The hut", "Both trains"],
  left: ["A taxi from the station"],
  said_at: at(9),
  answer: null,
  withdrawn: null,
  ...change,
});
const answer = (change: Partial<NonNullable<AllDone["answer"]>>): AllDone["answer"] => ({
  answer: "archived",
  at: at(13),
  by: "person",
  words: null,
  stage: null,
  ...change,
});
const draw = (node: React.ReactNode, desk = new Desk()) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={desk}>{node}</DeskContext>
    </MemoryRouter>,
  );
const html = (given: AllDone, desk?: Desk) => draw(<DoneCard done={given} now={now} />, desk);
const words = (markup: string) => markup.replaceAll(/<[^>]*>/gu, " ").replaceAll(/\s+/gu, " ");

describe("while it stands", () => {
  test("says what was done and left out, and offers two controls", () => {
    const shown = html(done());
    expect(shown).toContain('aria-label="All done: The trip is booked."');
    expect(words(shown)).toContain(
      "The trip is booked. The hut Both trains Left out on purpose A taxi from the station",
    );
    expect(shown).toContain('aria-label="Archive this thread"');
    expect(words(shown)).toContain("Not yet");
    expect(words(shown)).toContain("Archiving deletes nothing. You can also leave it here.");
    // The heavy edge and the accent are for what needs the person.
    expect(shown).not.toMatch(/border-ink|bg-go|text-go/u);
  });

  test("has no list where there is none", () => {
    const shown = html(done({ did: [], left: [] }));
    expect(shown).not.toContain("<ul");
    expect(words(shown)).not.toContain("Left out");
  });

  test("points out letters that can pass for others, in each of its lines", () => {
    expect(words(html(done()))).not.toContain("Look closely");
    for (const change of [
      { summary: "Sent to ex\u0430mple.com" },
      { did: ["Sent to ex\u0430mple.com"] },
      { left: ["ex\u0430mple.com"] },
    ]) {
      expect(words(html(done(change)))).toContain("Look closely");
    }
  });

  test("a Not yet can be taken back, and what was typed is there again", () => {
    const desk = new Desk();
    desk.answerNotYet(done(), { words: "The seats" });
    const held = html(done(), desk);
    expect(words(held)).toContain("You said: The seats");
    expect(words(held)).toContain("Saying not yet. Not sent yet. Undo");
    expect(held).not.toContain("Archive this thread");
    desk.undoNotYet("d");
    const shown = html(done(), desk);
    expect(shown).toMatch(/<textarea[^>]*>The seats<\/textarea>/u);
    expect(words(shown)).toContain("What is missing? (optional)");
  });
});

describe("after it", () => {
  test("archived, it keeps what was done and has nothing to press", () => {
    const shown = html(done({ answer: answer({}) }));
    expect(words(shown)).toContain("Both trains");
    expect(words(shown)).toContain("Archived , 1:00 pm");
    expect(shown).not.toContain("<button");
    expect(words(html(done({ answer: answer({ by: "bot" }) })))).toContain("Archived by the bot");
  });

  test("not yet, it shows the words and how far they have come", () => {
    const given = done({ answer: answer({ answer: "not_yet", words: "The seats" }) });
    const shown = draw(
      <DoneCard done={given} now={now} line={{ state: "read", words: "Robin has read this" }} />,
    );
    expect(shown).toContain('aria-label="Said to be done: The trip is booked."');
    expect(words(shown)).toContain("Not yet You said: The seats You said so, 1:00 pm.");
    expect(words(shown)).toContain("Robin has read this");
    expect(shown).not.toContain("<button");
    expect(shown).not.toContain("text-done");
  });

  test("withdrawn, it says why", () => {
    const withdrawn = { at: at(13), reason: "something new came up" };
    const shown = html(done({ withdrawn }));
    expect(words(shown)).toContain("Withdrawn, 1:00 pm: something new came up");
    expect(shown).not.toContain("<button");
    expect(shown).not.toContain("text-done");
  });
});

test("it is nothing that is open, and a newer copy is known", () => {
  const card = { id: "c", kind: "done", done: done() } as const;
  expect([isOpen(card, at(14)), needsPerson(card)]).toEqual([false, false]);
  expect(openItems([{ message: "m", since: at(9), card }], {}, now)).toEqual({
    needs: [],
    flight: [],
  });
  const message = (given: AllDone) =>
    ({ run: null, cards: [{ ...card, done: given }] }) as unknown as Message;
  const after = message(done({ withdrawn: { at: at(13), reason: null } }));
  expect(isOlder(message(done()), after)).toBe(true);
  expect(isOlder(after, message(done()))).toBe(false);
});

const row = (change: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id: "a",
  title: "Hut trip",
  title_by: "bot",
  icon: null,
  icon_by: "auto",
  started_by: "person",
  from: null,
  created_at: at(9),
  updated_at: at(10),
  unread: 0,
  cursor: 1,
  last: null,
  pending: null,
  work: null,
  needs: null,
  owed: null,
  ready: true,
  archived: null,
  ...change,
});
const shown = (change?: Partial<ThreadSummary>) =>
  draw(<ThreadRow thread={row(change)} presence={null} bot="Robin" now={now} />);

describe("the row", () => {
  test("says that it is ready to archive, and not that it needs the person", () => {
    expect(words(shown())).toContain("Ready to archive");
    expect(shown()).not.toContain("needs you");
    expect(words(shown({ ready: false }))).not.toContain("Ready to archive");
  });

  test("says what needs the person instead, by the page's own clock", () => {
    const needs = { asks: 0, steps: 0, later: [at(13)], approvals: [] };
    expect(words(shown({ needs }))).not.toContain("Ready to archive");
    expect(words(shown({ needs: { ...needs, later: [at(15)] } }))).toContain("Ready to archive");
  });
});
