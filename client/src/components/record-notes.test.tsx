import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { NeedsYou, RecordDone, RecordSheet, ToldRecord } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { api } from "@/lib/api.ts";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, type DeskState } from "@/lib/desk.ts";
import { noteFrom, noteProblem, withNotes } from "@/lib/records.ts";
import { NeedsPanel, NeedsSection } from "./NeedsYou.tsx";

/* A note of the person's on a record they mark as done: the row, and when the note is sent. */

const KEY = "tasks:call-the-hut";
const now = Date.parse(new Date(2026, 0, 5, 12).toISOString());
const at = new Date(now).toISOString();
const task = (change: Partial<ToldRecord> = {}): ToldRecord => ({
  sheet: "tasks",
  id: "call-the-hut",
  title: "Call the hut",
  due: null,
  url: null,
  rank: null,
  since: at,
  sent: null,
  sent_read: false,
  note: null,
  thread: null,
  ...change,
});
const sheet = (...records: ToldRecord[]): RecordSheet => ({ sheet: "tasks", told_at: at, records });

const shown = (record: ToldRecord, state: Partial<DeskState> = {}) =>
  [NeedsSection, NeedsPanel].map((View) => {
    const desk = new Desk();
    const whole = { ...desk.state(), me: { bot: "Hopper" } as DeskState["me"], ...state };
    desk.state = () => whole;
    return renderToStaticMarkup(
      <DeskContext value={desk}>
        <MemoryRouter>
          <View items={[]} sheets={[sheet(record)]} now={now} isWholeShown={false} />
        </MemoryRouter>
      </DeskContext>,
    );
  });
const writing = { words: "Two beds", done: null, isSending: false, problem: null };

describe("the row", () => {
  test("offers a note in its menu, and as a control only while the Done is held", () => {
    for (const html of shown(task())) {
      expect(html).toContain('aria-label="Done with a note: Call the hut"');
      expect(html).not.toContain("Add a note");
    }
    for (const html of shown(task(), { dones: { [KEY]: { state: "held", problem: null } } })) {
      expect(html).toContain('aria-label="Add a note: Call the hut"');
      expect(html).toContain('aria-label="Undo: Call the hut"');
      expect(html).not.toContain("Done with a note");
    }
    for (const html of shown(task({ sent: at }))) {
      expect(html).not.toContain("Add a note");
      expect(html).not.toContain("Done with a note");
    }
  });

  test("has the field in place, which says whether it marks the record as well", () => {
    for (const html of shown(task(), { notes: { [KEY]: writing } })) {
      expect(html).toContain('aria-label="Note on Call the hut"');
      expect(html).toContain('maxLength="500"');
      expect(html).toContain('aria-label="Done with this note: Call the hut"');
      expect(html).not.toContain('aria-label="Done: Call the hut"');
    }
    for (const html of shown(task(), { notes: { [KEY]: { ...writing, done: "d" } } })) {
      expect(html).toContain('aria-label="Save the note on Call the hut"');
      expect(html).toContain("Sent to Hopper");
    }
  });

  test("shows the note at rest, before it is sent and after", () => {
    const held = { dones: { [KEY]: { state: "held" as const, problem: null, note: "Two beds" } } };
    for (const html of [...shown(task(), held), ...shown(task({ sent: at, note: "Two beds" }))]) {
      expect(html).toContain("“Two beds”");
      expect(html).not.toContain("Add a note");
    }
  });
});

const settle = () => Bun.sleep(5);

describe("the note", () => {
  const spies: { mockRestore: () => void }[] = [];
  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
  });
  /** A Desk whose server answers when it is told to. */
  function desk() {
    const sent: unknown[] = [];
    const done = Promise.withResolvers<RecordDone>();
    spies.push(
      spyOn(api, "needsYou").mockResolvedValue({
        count: 0,
        items: [],
        later: [],
        sheets: [],
      } satisfies NeedsYou),
      spyOn(api, "recordDone").mockImplementation(({ id }, note) => {
        sent.push(["done", id, note]);
        return done.promise;
      }),
      spyOn(api, "recordNote").mockImplementation((id, note) => {
        sent.push(["note", id, note]);
        return Promise.resolve({} as RecordDone);
      }),
    );
    return { desk: new Desk(), sent, arrive: () => done.resolve({ id: "d" } as RecordDone) };
  }
  /** Lets the time to undo pass at once. */
  const fast = () => {
    const real = setTimeout;
    spies.push(
      spyOn(globalThis, "setTimeout").mockImplementation(((act: () => void, ms?: number) =>
        real(act, ms === 6000 ? 0 : ms)) as typeof setTimeout),
    );
  };

  test("that is saved while the Done is held goes with it, and Undo takes both back", async () => {
    const { desk: page, sent, arrive } = desk();
    page.markDone(task());
    page.openNote(task());
    page.writeNote(task(), "  Two   beds ");
    page.saveNote(task());
    expect(page.state().dones[KEY]).toEqual({ state: "held", problem: null, note: "Two beds" });
    expect(page.state().notes).toEqual({});
    page.undoDone(task());
    expect(page.state().dones).toEqual({});
    fast();
    page.openNote(task());
    page.writeNote(task(), "Three beds");
    page.saveNote(task());
    await settle();
    arrive();
    await settle();
    expect(sent).toEqual([["done", "call-the-hut", "Three beds"]]);
  });

  test.each([true, false])(
    "that is saved after the Done follows it, on its way: %j",
    async (isOnItsWay) => {
      const { desk: page, sent, arrive } = desk();
      fast();
      page.markDone(task());
      page.openNote(task());
      page.writeNote(task(), "Two beds");
      await settle();
      if (!isOnItsWay) {
        arrive();
        await settle();
        expect(page.state().notes[KEY]).toMatchObject({ done: "d", words: "Two beds" });
      }
      page.saveNote(task());
      arrive();
      await settle();
      expect(sent).toEqual([
        ["done", "call-the-hut", null],
        ["note", "d", "Two beds"],
      ]);
      expect(page.state().notes).toEqual({});
    },
  );

  test("that did not arrive stays in the field, and is sent at the second try", async () => {
    const { desk: page, sent, arrive } = desk();
    fast();
    page.markDone(task());
    page.openNote(task());
    page.writeNote(task(), "Two beds");
    await settle();
    arrive();
    await settle();
    spyOn(api, "recordNote").mockImplementationOnce(() => Promise.reject(new Error("No line")));
    page.saveNote(task());
    await settle();
    expect(page.state().notes[KEY]).toMatchObject({ words: "Two beds", isSending: false });
    expect(page.state().notes[KEY]?.problem).not.toBeNull();
    page.saveNote(task());
    await settle();
    expect(sent.at(-1)).toEqual(["note", "d", "Two beds"]);
  });

  test("is one line, and what cannot be seen is refused before anything is sent", () => {
    expect(noteFrom(" a\u00a0 b\n c ")).toBe("a b c");
    expect(noteProblem("Two beds \u{1f6cf}")).toBeNull();
    expect(noteProblem("Two\u200bbeds")).not.toBeNull();
    const { desk: page, sent } = desk();
    page.openNote(task());
    page.writeNote(task(), "Two\u200bbeds");
    page.saveNote(task());
    expect(page.state().notes[KEY]?.problem).not.toBeNull();
    expect(page.state().dones).toEqual({});
    expect(sent).toEqual([]);
  });

  test("keeps its row while it is written, when the bot closes the record meanwhile", () => {
    const before = [sheet(task({ sent: at }))];
    const on = { [KEY]: { ...writing, done: "d" } };
    expect(withNotes([], before, on)).toEqual(before);
    expect(withNotes([], before, { [KEY]: writing })).toEqual([]);
    const other = task({ id: "pay", title: "Pay the club" });
    expect(withNotes([sheet(other)], before, on)).toEqual([sheet(other, task({ sent: at }))]);
    expect(withNotes([sheet(task())], before, on)).toEqual([sheet(task())]);
  });
});
