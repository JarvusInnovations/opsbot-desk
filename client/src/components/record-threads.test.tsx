import { describe, expect, test } from "bun:test";
import type { RecordSheet, ThreadRecord, ToldRecord } from "@opsbot-desk/server/api";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, type DeskState } from "@/lib/desk.ts";
import {
  RecordsContext,
  recordKey,
  recordKind,
  recordOf,
  recordOfBox,
  startBox,
  startPath,
} from "@/lib/records.ts";
import { MessageText } from "./Markdown.tsx";
import { NeedsPanel, NeedsSection } from "./NeedsYou.tsx";
import { OpenItemsList } from "./OpenItems.tsx";
import { StartPanel } from "./StartPanel.tsx";

/* A record and its thread: the row that leads there or starts one, the drawer, and names in words. */

const now = Date.parse(new Date(2026, 0, 5, 12).toISOString());
const HUT = { id: "a".repeat(20), message: "b".repeat(20), title: "Hut trip", icon: "🛖" };
const task = (change: Partial<ToldRecord> = {}): ToldRecord => ({
  sheet: "tasks",
  id: "call-the-hut",
  title: "Call the hut",
  due: null,
  url: null,
  rank: null,
  since: new Date(now).toISOString(),
  sent: null,
  sent_read: false,
  note: null,
  thread: null,
  ...change,
});
const sheet = (...records: ToldRecord[]): RecordSheet[] => [
  { sheet: "tasks", told_at: new Date(now).toISOString(), records },
];
const shown = (view: ReactNode, state: Partial<DeskState> = {}, path = "/chat") => {
  const desk = new Desk();
  const whole = { ...desk.state(), me: { bot: "Hopper" } as DeskState["me"], ...state };
  desk.state = () => whole;
  return renderToStaticMarkup(
    <DeskContext value={desk}>
      <MemoryRouter initialEntries={[path]}>{view}</MemoryRouter>
    </DeskContext>,
  );
};
const words = (html: string) =>
  html
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
const rows = (record: ToldRecord, state?: Partial<DeskState>) =>
  [NeedsSection, NeedsPanel].map((View) =>
    shown(<View items={[]} sheets={sheet(record)} now={now} isWholeShown={false} />, state),
  );

describe("the row of a record", () => {
  test("leads to its thread at the message, and says which thread that is", () => {
    for (const html of rows(task({ thread: HUT, due: "2026-01-09" }))) {
      expect(html).toContain(`href="/chat/${HUT.id}?at=${HUT.message}"`);
      expect(html).toContain('aria-label="Open the thread for Call the hut"');
      expect(words(html)).toContain("Call the hut Due Fri, Jan 9 In 🛖 Hut trip Done");
      expect(html).not.toContain("Start a thread");
    }
    const [html = ""] = rows(task({ thread: { ...HUT, message: null, icon: null } }));
    expect(html).toContain(`href="/chat/${HUT.id}"`);
    expect(words(html)).toContain("Call the hut In Hut trip Done");
  });

  test("starts one where there is none", () => {
    for (const html of rows(task())) {
      expect(html).toContain('href="/chat/start?record=tasks%3Acall-the-hut"');
      expect(html).toContain('aria-label="Start a thread about Call the hut"');
      expect(html).not.toContain("Open the thread");
      // A narrow row has it in the menu.
      expect(html.match(/href="\/chat\/start/gu)).toHaveLength(2);
    }
  });

  test("has a menu, which in a narrow place has what stands beside it in a wide one", () => {
    const url = "https://example.com/hut";
    for (const html of rows(task({ url }))) {
      expect(html).toContain('aria-label="More for Call the hut"');
      expect(html.match(/role="menuitem"/gu)).toHaveLength(3);
    }
    for (const html of rows(task({ url, thread: HUT }))) {
      expect(html.match(/role="menuitem"/gu)).toHaveLength(2);
      expect(html).toContain('aria-label="Open example.com in a new tab: Call the hut"');
    }
  });

  test("starts nothing once it is with the bot, and still leads to its thread", () => {
    const sent = new Date(now).toISOString();
    for (const html of rows(task({ sent }))) {
      expect(html).not.toContain("Start a thread");
    }
    const held = { dones: { "tasks:call-the-hut": { state: "held" as const, problem: null } } };
    for (const html of rows(task(), held)) {
      expect(html).not.toContain("Start a thread");
    }
    for (const html of rows(task({ sent, thread: HUT }))) {
      expect(html).toContain("Open the thread for Call the hut");
    }
  });
});

const panel = (sheets: RecordSheet[] | null, state?: Partial<DeskState>) =>
  shown(<StartPanel sheets={sheets} now={now} />, state, startPath(task()));

describe("a thread that is about to be started", () => {
  test("has the record's title, the record, and the message to change", () => {
    const box = startBox(task());
    const draft = { ...new Desk().draft(box), text: "About: Call the hut" };
    const html = panel(sheet(task({ due: "2026-01-09" })), { drafts: { [box]: draft } });
    expect(html).toContain('aria-label="Start a thread about Call the hut"');
    expect(html).toContain(">About: Call the hut</textarea>");
    expect(words(html)).toContain("Call the hut Due Fri, Jan 9 Nothing is sent yet.");
    expect(words(html)).toContain("Task: Call the hut");
  });

  test("says so when the record is gone or has a thread", () => {
    expect(words(panel(null))).toContain("Loading");
    expect(words(panel(sheet()))).toContain("This is not in the list any more.");
    const html = panel(sheet(task({ thread: HUT })));
    expect(words(html)).toContain("This has a thread by now. Open the thread");
    expect(html).not.toContain("<textarea");
  });

  test("the words proposed do not take the place of what was typed", () => {
    const desk = new Desk();
    desk.begin(task());
    const box = startBox(task());
    expect(desk.draft(box).text).toBe("About: Call the hut");
    desk.type(box, "");
    desk.begin(task());
    expect(desk.draft(box).text).toBe("");
  });
});

const known = (change: Partial<ThreadRecord> = {}): ThreadRecord => ({
  sheet: "tasks",
  id: "call-the-hut",
  title: "Call the hut",
  due: null,
  stands: "open",
  sent: null,
  sent_read: false,
  note: null,
  link: { thread: HUT.id, message: HUT.message },
  card: null,
  ...change,
});

describe("the records of a thread", () => {
  const nothing = { needs: [], flight: [] };
  const drawer = (...records: ThreadRecord[]) =>
    shown(
      <OpenItemsList
        items={nothing}
        records={records}
        now={now}
        onLead={() => {}}
        onClose={() => {}}
      />,
    );

  test("are on top of its drawer, with Done while they need the person", () => {
    const html = drawer(known({ due: "2026-01-09" }));
    expect(words(html)).toContain("Task: Call the hut Due Fri, Jan 9 Done");
    expect(html).not.toContain("Nothing is open");
    const sent = words(drawer(known({ stands: "sent", sent: new Date(now).toISOString() })));
    expect(sent).toContain("Task: Call the hut Sent to Hopper");
    const card = drawer(known({ stands: "card", card: HUT.message }));
    expect(words(card)).toContain("Task: Call the hut On a card");
    expect(card).not.toContain("Done: ");
    expect(words(drawer())).toContain("Nothing is open in this chat.");
  });
});

const said = (text: string, record = known(), thread = HUT.id) =>
  shown(
    <RecordsContext value={{ thread, records: new Map([[recordKey(record), record]]) }}>
      <MessageText text={text} />
    </RecordsContext>,
  );

describe("a record named in words", () => {
  test("is shown by its title and how it stands", () => {
    const html = said("First tasks:call-the-hut. Then note:this");
    expect(words(html)).toBe("First Task: Call the hut · Needs you . Then note:this");
    expect(html).not.toContain("href");
    expect(words(said("tasks:call-the-hut", known({ stands: "gone" })))).toContain(
      "Not in the list",
    );
  });

  test("leads to its thread from another one", () => {
    const html = said("tasks:call-the-hut", known(), "c".repeat(20));
    expect(html).toContain(`href="/chat/${HUT.id}?at=${HUT.message}"`);
  });

  test("stays as typed in code, in a link, and where it is not known", () => {
    for (const text of ["`tasks:call-the-hut`", "[tasks:call-the-hut](https://example.com)"]) {
      expect(words(said(text))).toBe("tasks:call-the-hut");
    }
    expect(words(said("tasks:pay-the-club"))).toBe("tasks:pay-the-club");
  });
});

test("a key names a record, and a box says which one it is about", () => {
  const record = { sheet: "tasks", id: "a/b=1" };
  expect(recordOf("tasks:a/b=1")).toEqual(record);
  expect([recordOf("tasks"), recordOf(":a"), recordOf("tasks:")]).toEqual([null, null, null]);
  expect(recordOfBox(startBox(record))).toEqual(record);
  expect([recordOfBox("new"), recordOfBox(HUT.id)]).toEqual([null, null]);
});

test("one of a sheet has a name to read", () => {
  const sheets = ["tasks", "errands", "house-chores", "entries", "boxes", "status", "to_do"];
  expect(sheets.map(recordKind)).toEqual([
    "Task",
    "Errand",
    "House chore",
    "Entry",
    "Box",
    "Status",
    "To do",
  ]);
});
