import { describe, expect, test } from "bun:test";
import type { ThreadNames, ThreadSummary } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { Desk, type DeskState, namesOf } from "@/lib/desk.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { offeredIcons } from "@/lib/thread-icon.ts";
import { ThreadName } from "./ThreadName.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

/* What a chat is called: in the list, in its header, and what the picker offers. Editing is in e2e. */

const row = (id: string, change: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id,
  title: `Chat ${id}`,
  title_by: "auto",
  icon: null,
  icon_by: "auto",
  started_by: "person",
  from: null,
  created_at: "2026-05-01T10:00:00.000Z",
  updated_at: "2026-05-01T10:00:00.000Z",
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
  renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>
        <ThreadRow thread={thread} presence={null} bot="Robin" now={0} />
      </DeskContext>
    </MemoryRouter>,
  );

const header = (names: Partial<ThreadNames>) =>
  renderToStaticMarkup(
    <DeskContext value={new Desk()}>
      <ThreadName id="a" names={row("a", names)} threads={[]} bot="Robin" />
    </DeskContext>,
  );

describe("the icon", () => {
  test("is before the title in the list, and not read out", () => {
    const html = inList(row("a", { icon: "🏕️", icon_by: "bot" }));
    expect(html).toMatch(/aria-hidden="true"[^>]*>🏕️<.*Chat a/u);
    // The menu beside the link has drawings of its own.
    expect(html.split("</a>")[0]).not.toContain("<svg");
  });

  test("gives its place to the drawing of a thread where there is none", () => {
    expect(inList(row("a"))).toMatch(/<svg.*Chat a/u);
  });
});

describe("the header", () => {
  test("has a control for each, with a name, and does not say who set them", () => {
    const html = header({ icon: "🏕️", icon_by: "person", title_by: "person" });
    expect(html).toContain('aria-label="Icon: 🏕️. Change it"');
    expect(html).toMatch(/<h2[^>]*><button[^>]*title="Rename"/u);
    expect(html).not.toContain("Set by you");
    expect(header({})).toContain('aria-label="Choose an icon"');
  });
});

describe("what the picker offers", () => {
  test("is one row, with nothing another thread has but what the person chose", () => {
    const offered = offeredIcons("a", [
      row("a", { icon: "🔧", icon_by: "person" }),
      row("b", { icon: "🚲", icon_by: "bot" }),
      row("c", { icon: "🐌", icon_by: "person" }),
      row("d", { icon: "🐌", icon_by: "person" }),
      row("e", { icon_by: "person" }),
    ]);
    expect(offered).toHaveLength(8);
    expect(new Set(offered).size).toBe(8);
    expect(offered[0]).toBe("🐌");
    expect(offered).not.toContain("🚲");
    expect(offered).toContain("🔧");
  });
});

test("an open thread that is not in the list is called what was asked for apart", () => {
  const summary = row("old", { title: "From last year" });
  const state = { thread: { id: "old", summary }, list: { threads: [row("a")] } };
  expect(namesOf(state as unknown as DeskState)?.title).toBe("From last year");
  expect(namesOf({ ...state, thread: { id: "a", summary } } as unknown as DeskState)?.title).toBe(
    "Chat a",
  );
});
