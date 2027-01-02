import { describe, expect, test } from "bun:test";
import type { Message, ThreadLink, ThreadSummary } from "@opsbot-desk/server/api";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { Desk } from "@/lib/desk.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { OwedContext } from "@/lib/owed.ts";
import { MessageView } from "./MessageView.tsx";
import { StartedLine, ThreadLinks } from "./Started.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

/* A chat the bot started: its mark in the list and the header, and the line where it came from. */

const HERE = "a".repeat(20);
const OTHER = "b".repeat(20);
const MESSAGE = "c".repeat(20);
const at = "2026-01-05T12:00:00.000Z";
const now = Date.parse(at);

const other = (change: Partial<ThreadLink> = {}): ThreadLink => ({
  id: OTHER,
  title: "Hut trip in May",
  icon: "🏕️",
  unread: 0,
  needs: null,
  archived: false,
  messages: [MESSAGE],
  ...change,
});
const draw = (view: ReactNode, links: ThreadLink[] | null = [other()]) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>
        <OwedContext value={{ bot: "Robin", staleMs: 1 }}>
          <ThreadLinks thread={HERE} links={links}>
            {view}
          </ThreadLinks>
        </OwedContext>
      </DeskContext>
    </MemoryRouter>,
  );
const words = (markup: string) =>
  markup
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();

const row = (change: Partial<ThreadSummary>): ThreadSummary => ({
  id: HERE,
  title: "Hut for the May trip",
  title_by: "bot",
  icon: null,
  icon_by: "auto",
  started_by: "person",
  from: null,
  created_at: at,
  updated_at: at,
  unread: 0,
  cursor: 1,
  last: null,
  pending: null,
  work: null,
  needs: null,
  owed: null,
  ready: false,
  archived: null,
  ...change,
});

const inList = (thread: ThreadSummary) =>
  draw(<ThreadRow thread={thread} presence={null} bot="Robin" now={now} />);
const MARK = 'role="img" aria-label="Started by Robin"';

test("the row of the list says who started it only where that was the bot", () => {
  expect(inList(row({ started_by: "bot" }))).toContain(MARK);
  // Also once the person has named it.
  expect(inList(row({ started_by: "bot", title_by: "person" }))).toContain(MARK);
  expect(inList(row({}))).not.toContain("Started by");
});

describe("the header", () => {
  test("has a chip that leads to where it came from, at the message", () => {
    const shown = draw(<StartedLine bot="Robin" from={{ thread: OTHER, message: MESSAGE }} />);
    expect(words(shown)).toBe("Started by Robin from Thread: 🏕️ Hut trip in May");
    expect(shown).toContain(`href="/chat/${OTHER}?at=${MESSAGE}"`);
  });

  test("says no more where it came from nowhere", () => {
    expect(words(draw(<StartedLine bot="Robin" from={null} />))).toBe("Started by Robin");
  });
});

test("the message it grew out of has one line with a chip, whoever wrote it", () => {
  for (const author of ["person", "bot"] as const) {
    const message: Message = {
      id: MESSAGE,
      thread: HERE,
      author,
      text: "The big room is taken.",
      created_at: at,
      run: null,
      cards: [{ id: "d".repeat(20), kind: "started", thread: OTHER }],
      references: [],
      files: [],
      page: null,
      answers: [],
      replaced_by: null,
      stage: null,
      record: null,
      landed: 1,
    };
    const shown = draw(
      <MessageView
        message={message}
        fixable={null}
        resent={false}
        answered={false}
        presence={null}
        bot="Robin"
        now={now}
        found={false}
        lit={false}
      />,
    );
    expect(words(shown)).toEndWith("Robin started a thread Thread: 🏕️ Hut trip in May");
    expect(shown).toContain(`href="/chat/${OTHER}"`);
  }
});
