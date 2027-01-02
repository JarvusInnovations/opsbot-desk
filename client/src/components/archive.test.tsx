import { describe, expect, test } from "bun:test";
import type { ThreadSummary } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { archivedWords, openWords } from "@/lib/archive.ts";
import { Desk, type PendingArchive } from "@/lib/desk.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { ArchivedLine } from "./Archive.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

/* A chat on its way out of the list, and what is said of it. What is pressed is in e2e. */

const now = Date.parse("2026-01-05T12:00:00.000Z");
const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

const row = (change: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id: "a",
  title: "Hut trip",
  title_by: "bot",
  icon: null,
  icon_by: "auto",
  started_by: "person",
  from: null,
  created_at: ago(9),
  updated_at: ago(5),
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
const html = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>{node}</DeskContext>
    </MemoryRouter>,
  );
const words = (markup: string) => markup.replaceAll(/<[^>]*>/gu, " ").replaceAll(/\s+/gu, " ");

describe("the question before", () => {
  const needs = { asks: 0, steps: 0, later: [], approvals: [] };
  test.each<[Partial<ThreadSummary>, string | null]>([
    [{}, null],
    [{ needs: { ...needs, later: [ago(-1)], approvals: [ago(1)] } }, null],
    [{ needs: { ...needs, asks: 1 } }, "1 question waits on you. Archive anyway?"],
    [
      { needs: { ...needs, asks: 1 }, owed: { open: 2, since: ago(1) } },
      "1 question waits on you and Hari owes 2 here. Archive anyway?",
    ],
    [
      {
        needs: { asks: 2, steps: 1, later: [ago(1)], approvals: [ago(-1)] },
        owed: { open: 1, since: ago(1) },
        work: { open: 1, running: 1, last_at: ago(0) },
      },
      "2 questions, 2 steps and 1 approval request wait on you, Hari owes 1 here and 1 worker is at it. Archive anyway?",
    ],
    [{ work: { open: 2, running: 0, last_at: null } }, "2 workers are at it. Archive anyway?"],
  ])("names what is open by the page's clock (%#)", (change, said) => {
    expect(openWords(row(change), "Hari", now)).toBe(said);
  });
});

test("when and by whom", () => {
  const archived = { at: ago(50), by: "person", reason: null } as const;
  expect(archivedWords(archived, "Hari", now)).toBe("Archived 2d ago by you");
  expect(archivedWords({ ...archived, at: ago(0), by: "bot" }, "Hari", now)).toBe(
    "Archived just now by Hari",
  );
});

const shown = (archiving?: PendingArchive) =>
  html(<ThreadRow thread={row()} presence={null} archiving={archiving} bot="Hari" now={now} />);

describe("the row", () => {
  test("has a menu of its own beside the link, and not in it", () => {
    const markup = shown();
    expect(markup).toContain('aria-label="More for Hut trip"');
    expect(markup.indexOf("</a>")).toBeLessThan(markup.indexOf("More for Hut trip"));
    expect(markup).toContain('role="menuitem"');
  });

  test("gives way to Undo while nothing was sent, and then says that it is", () => {
    const held = shown({ state: "held", from: "row", problem: null });
    expect(held).toContain('aria-label="Undo: archive Hut trip"');
    expect(words(held)).toContain("Not sent yet.");
    expect(held).not.toContain("<a ");
    const sending = shown({ state: "sending", from: "row", problem: null });
    expect(words(sending)).toContain("Sending.");
    expect(sending).not.toContain("Undo");
  });

  test("is there again with the reason when it was refused", () => {
    const failed = shown({ state: "failed", from: "row", problem: "Something new came." });
    expect(failed).toContain("<a ");
    expect(failed).toContain('role="alert"');
    expect(words(failed)).toContain("Nothing was moved. Something new came.");
  });
});

const line = (reason: string | null) =>
  words(
    html(
      <ArchivedLine
        archived={{ at: ago(5), by: "bot", reason }}
        bot="Hari"
        now={now}
        onBack={() => {}}
      />,
    ),
  );

test("the header says by whom and why, and points out what can pass for other letters", () => {
  expect(line("All is paid")).toContain("Archived 5h ago by Hari All is paid Move back");
  expect(line(null)).not.toContain("null");
  expect(line("See раypal.example")).toContain("Look closely");
});
