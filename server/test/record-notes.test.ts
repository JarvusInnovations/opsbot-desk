import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { NeedsYou, RecordDone, RecordNote, ThreadRecord } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/* A note of the person's on a record they mark as done: with the Done, or right after it. */

const HUT = { sheet: "tasks", id: "call-the-hut" };
const TOLD = [{ id: "call-the-hut", title: "Call the hut" }];
const NOTE = "They keep two beds until Friday";

/** A Desk whose time moves only when it is told to, and one task on it. */
async function told() {
  let now = Date.parse("2026-01-05T17:00:00Z");
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const { store } = desk.app;
  store.syncRecords("tasks", TOLD);
  return {
    desk,
    store,
    at: () => new Date(now).toISOString(),
    later: (minutes: number) => void (now += minutes * 60_000),
    done: (note?: string) =>
      desk.person("POST", "/api/records/done", { ...HUT, ...(note === undefined ? {} : { note }) }),
    add: (id: string, note: string) =>
      desk.person("POST", `/api/records/done/${id}/note`, { note }),
    handed: async (query = "") =>
      (
        await desk.bot("GET", `/api/bot/records/done?since=2020-01-01T00:00:00Z${query}`)
      ).json() as { done: RecordDone[]; notes: RecordNote[] },
    row: async () =>
      ((await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou).sheets[0]?.records[0],
    woken: async () => (await desk.wakeLines()).map((line) => JSON.parse(line).record),
  };
}

describe("a note on a Done", () => {
  test("goes with it, and is on the row until the bot's word", async () => {
    const { store, done, handed, row, woken, at } = await told();
    const { json } = await done(NOTE);
    const given = json() as RecordDone;
    expect(given).toMatchObject({ note: NOTE, number: 1, at: at() });
    expect(await handed()).toEqual({ done: [given], notes: [] });
    expect(await woken()).toEqual([{ ...HUT, number: 1 }]);
    expect(await row()).toMatchObject({ sent: at(), note: NOTE });
    store.markStage([given.id], "reading");
    store.syncRecords("tasks", TOLD);
    // The bot still names it, so it can be marked again, with another note.
    expect(await row()).toMatchObject({ sent: null, note: null });
    expect((await done("Again")).json()).toMatchObject({ number: 2, note: "Again" });
  });

  test("written before the bot has the Done is a part of it, and wakes nothing more", async () => {
    const { done, add, handed, woken, row } = await told();
    const { id } = (await done()).json() as RecordDone;
    // A peek hands nothing over.
    expect((await handed("&peek=true")).done).toMatchObject([{ id, note: null }]);
    expect((await add(id, NOTE)).json()).toMatchObject({ id, note: NOTE });
    expect(await handed()).toMatchObject({ done: [{ id, note: NOTE }], notes: [] });
    expect(await woken()).toHaveLength(1);
    expect((await row())?.note).toBe(NOTE);
  });

  test("written after that follows it as a thing of its own, and is read by itself", async () => {
    const { store, done, add, handed, woken, row, later, at } = await told();
    const given = (await done()).json() as RecordDone;
    await handed();
    store.setPresence({ state: "working" });
    store.markStage([given.id], "reading");
    store.setPresence({ state: "idle" });
    expect(await row()).toMatchObject({ sent_read: true });
    later(2);
    const from = store.latestCursor();
    expect((await add(given.id, NOTE)).statusCode).toBe(200);
    // By this the bot's check knows that there is something.
    expect(store.changesAfter(from)?.map(({ type }) => type)).toEqual(["record.done"]);
    const { done: first, notes } = await handed();
    expect(first).toEqual([given]);
    expect(notes).toEqual([{ ...given, id: expect.any(String), at: at(), note: NOTE }]);
    expect(notes[0]?.id).not.toBe(given.id);
    expect(await woken()).toEqual([
      { ...HUT, number: 1 },
      { ...HUT, number: 1, note: true },
    ]);
    // It is with the bot again, and a mark of the Done that comes late says nothing of the note.
    expect(await row()).toMatchObject({ note: NOTE, sent_read: false });
    expect(store.markStage([given.id], "reading")).toBe(0);
    store.syncRecords("tasks", TOLD);
    expect(await row()).toMatchObject({ sent: given.at, note: NOTE });
    expect(store.markStage([notes[0]?.id ?? ""], "reading")).toBe(1);
  });

  test("is not lost when the record has left the list, or the Done is an old one", async () => {
    const { store, done, add, handed, row, later } = await told();
    const { id } = (await done()).json() as RecordDone;
    await handed();
    store.recordClosed(HUT);
    later(3 * 24 * 60);
    expect((await add(id, NOTE)).statusCode).toBe(200);
    expect(await row()).toBeUndefined();
    const lately = new Date(Date.parse("2026-01-08T00:00:00Z")).toISOString();
    expect(store.doneRecords(lately)).toMatchObject({ done: [], notes: [{ note: NOTE }] });
  });

  test("is not lost when another device was first with the Done", async () => {
    const { done, handed } = await told();
    const { id } = (await done()).json() as RecordDone;
    expect((await done(NOTE)).json()).toMatchObject({ id, number: 1, note: NOTE });
    expect((await handed()).done).toMatchObject([{ id, note: NOTE }]);
  });

  test("is there once: the same again changes nothing, and another is refused", async () => {
    const { store, done, add } = await told();
    const { id } = (await done(NOTE)).json() as RecordDone;
    const from = store.latestCursor();
    expect((await add(id, NOTE)).statusCode).toBe(200);
    const other = await add(id, "Something else");
    expect([other.statusCode, other.json().error]).toEqual([409, "already_answered"]);
    expect((await add("f".repeat(20), NOTE)).statusCode).toBe(404);
    expect(store.latestCursor()).toBe(from);
  });

  test("is the person's, makes no thread and posts nothing", async () => {
    const { desk, store, done } = await told();
    expect((await desk.bot("POST", "/api/records/done", { ...HUT, note: NOTE })).statusCode).toBe(
      403,
    );
    const { id } = (await done()).json() as RecordDone;
    const path = `/api/records/done/${id}/note`;
    expect((await desk.bot("POST", path, { note: NOTE })).statusCode).toBe(403);
    await desk.person("POST", path, { note: NOTE });
    expect(store.threads(PERSON).threads).toEqual([]);
  });

  test.each([
    ["", false],
    [" ", false],
    ["a".repeat(501), false],
    ["a".repeat(500), true],
    ["They\u200b said yes", false],
    ["They said\nyes", false],
  ])("is one line of at most 500 characters with nothing hidden: %j", async (note, isFine) => {
    const { done, add, row } = await told();
    expect((await done(note)).statusCode).toBe(isFine ? 200 : 400);
    expect(Boolean((await row())?.sent)).toBe(isFine);
    if (!isFine) {
      const { id } = (await done()).json() as RecordDone;
      expect((await add(id, note)).statusCode).toBe(400);
    }
  });
});

test("the thread of a record shows the note as well", async () => {
  const { desk, store, done } = await told();
  const said = await desk.say("The hut");
  store.linkRecord(HUT, said.thread);
  await done(NOTE);
  const reply = await desk.person("GET", `/api/threads/${said.thread}/records`);
  expect((reply.json() as { records: ThreadRecord[] }).records).toMatchObject([{ note: NOTE }]);
});

test("a backup holds the notes, and which of them follow", async () => {
  const { desk, store, done, add, handed } = await told();
  const { id } = (await done()).json() as RecordDone;
  await handed();
  await add(id, NOTE);
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to);
  try {
    expect(restored.doneRecords("2020")).toEqual(store.doneRecords("2020"));
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there were notes opens in place, and takes its Dones for handed over", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("record_dones_by_note"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const id = "a".repeat(20);
  old.run(
    `INSERT INTO record_dones (id, sheet, record, title, number, at, by)
     VALUES (?, 'tasks', 'call-the-hut', 'Call the hut', 1, '2026-01-05T12:00:00.000Z', ?)`,
    [id, PERSON],
  );
  old.close();
  const store = new Store(dir);
  try {
    expect(store.doneRecords("2020")).toMatchObject({ done: [{ id, note: null }], notes: [] });
    expect(store.noteRecordDone(id, NOTE).follows).toMatchObject({ note: NOTE });
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
