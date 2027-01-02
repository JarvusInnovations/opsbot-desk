import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Message, NeedsYou, Synced, ThreadRecord } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { recordsIn } from "../src/record-names.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import {
  TestDesk,
  sendKey,
  startedByBot,
  tempDir,
  withoutBotStarts,
  withoutDoneNotes,
  withoutCalendar,
  withoutLooks,
  withoutOwedWakes,
  withoutSentLines,
  withoutWorkReports,
  withoutOwedWorkers,
  withoutPads,
  withoutActs,
  withoutWorkReferences,
} from "./helpers.ts";

/* Which thread a record of the bot's belongs to, and a thread the person starts from one. */

const HUT = { sheet: "tasks", id: "call-the-hut" };
const TOLD = [
  { id: "call-the-hut", title: "Call the hut" },
  { id: "pay-the-club", title: "Pay the club", due: "2030-01-09" },
];
const NOBODY = "f".repeat(20);

async function opened() {
  const desk = await TestDesk.start();
  const said = await desk.say("The weekend at the hut");
  const answer = (await desk.post(said, { text: "I will ask them." })).json() as Message;
  const other = await desk.say("The club");
  const { store } = desk.app;
  const needs = async () =>
    (await desk.person("GET", "/api/open?needs=you")).json() as unknown as NeedsYou;
  return {
    desk,
    store,
    said,
    answer,
    other,
    sync: async (records: object[] = TOLD) =>
      (await desk.bot("PUT", "/api/bot/records/tasks", { records })).json() as unknown as Synced,
    /** What one record is linked to, as the page is told. */
    link: async (id = HUT.id) => {
      const row = (await needs()).sheets[0]?.records.find((record) => record.id === id);
      return row?.thread && [row.thread.id, row.thread.message];
    },
    needs,
    start: (body: object = {}) =>
      desk.person("POST", "/api/threads", {
        text: "About: Call the hut",
        key: sendKey(),
        record: HUT,
        ...body,
      }),
    inbox: async () =>
      (await desk.bot("GET", "/api/bot/inbox?since=2020-01-01T00:00:00Z")).json().messages as {
        id: string;
        record: object | null;
      }[],
    records: async (thread: string) =>
      (await desk.person("GET", `/api/threads/${thread}/records`)).json().records as ThreadRecord[],
  };
}

describe("the link of a record", () => {
  test("comes with a telling, and the row has the title and the icon of its thread", async () => {
    const { desk, sync, needs, said, answer } = await opened();
    await desk.bot("PATCH", `/api/bot/threads/${said.thread}`, { title: "Hut trip", icon: "🛖" });
    const thread = { thread: said.thread, message: answer.id };
    expect((await sync([{ ...TOLD[0], ...thread }, TOLD[1] ?? {}])).dropped).toEqual([]);
    const [hut, club] = (await needs()).sheets[0]?.records.toReversed() ?? [];
    expect(hut?.thread).toEqual({
      id: said.thread,
      message: answer.id,
      title: "Hut trip",
      icon: "🛖",
    });
    expect(club?.thread).toBeNull();
  });

  test("that leads nowhere is left out with a note, and the rest is taken", async () => {
    const { sync, link, said, answer, other } = await opened();
    const { records, dropped } = await sync([
      { id: "a", title: "A", thread: NOBODY, message: answer.id },
      { id: "b", title: "B", thread: "the hut" },
      { id: "c", title: "C", thread: said.thread, message: other.id },
      { id: "d", title: "D", message: answer.id },
      { id: "e", title: "E", thread: said.thread, message: answer.id },
    ]);
    expect(records).toBe(5);
    expect(dropped).toEqual([
      { record: "tasks:a", why: expect.stringContaining("no such thread") },
      { record: "tasks:b", why: expect.stringContaining("no such thread") },
      { record: "tasks:c", why: expect.stringContaining("not in that thread") },
      { record: "tasks:d", why: expect.stringContaining("only with its thread") },
    ]);
    expect([await link("a"), await link("b"), await link("d")]).toEqual([null, null, null]);
    expect(await link("c")).toEqual([said.thread, null]);
    expect(await link("e")).toEqual([said.thread, answer.id]);
  });

  test("outlives a telling that says nothing of it, and goes with a null", async () => {
    const { sync, link, said, answer, other } = await opened();
    const whole = [said.thread, answer.id];
    const tell = (more: object) => sync([{ ...TOLD[0], ...more }]);
    await tell({ thread: said.thread, message: answer.id });
    await tell({});
    expect(await link()).toEqual(whole);
    // Out of the list for a while.
    await sync([]);
    await tell({});
    expect(await link()).toEqual(whole);
    // The same thread without a message, or with a wrong one, is no word against the one it had.
    await tell({ thread: said.thread });
    await tell({ thread: said.thread, message: other.id });
    await tell({ thread: NOBODY });
    expect(await link()).toEqual(whole);
    await tell({ thread: said.thread, message: null });
    expect(await link()).toEqual([said.thread, null]);
    await tell({ thread: other.thread });
    expect(await link()).toEqual([other.thread, null]);
    await tell({ thread: null });
    expect(await link()).toBeNull();
    await tell({});
    expect(await link()).toBeNull();
  });

  test("can be set and taken away by itself, also before the record was told of", async () => {
    const { desk, store, sync, link, said, answer, other } = await opened();
    const put = (body: object) => desk.bot("POST", "/api/bot/records/link", { ...HUT, ...body });
    const first = await put({ thread: said.thread, message: answer.id });
    expect(first.json()).toMatchObject({ listed: false });
    await sync();
    expect(await link()).toEqual([said.thread, answer.id]);
    const from = store.latestCursor();
    expect((await put({ thread: said.thread, message: answer.id })).json()).toMatchObject({
      listed: true,
    });
    expect(store.latestCursor()).toBe(from);
    await put({ thread: said.thread });
    expect(await link()).toEqual([said.thread, null]);
    expect(store.changesAfter(from)).toMatchObject([{ type: "records.changed", subjects: {} }]);
    for (const wrong of [{ thread: NOBODY }, { thread: said.thread, message: other.id }]) {
      const reply = await put(wrong);
      expect([reply.statusCode, reply.json().error]).toEqual([404, "not_found"]);
    }
    expect(await link()).toEqual([said.thread, null]);
    const off = () => desk.bot("POST", "/api/bot/records/unlink", HUT);
    expect((await off()).json()).toMatchObject({ unlinked: true });
    expect((await off()).json()).toMatchObject({ unlinked: false });
    expect(await link()).toBeNull();
    const asPerson = await desk.person("POST", "/api/bot/records/unlink", HUT);
    expect(asPerson.statusCode).toBe(403);
  });

  test("comes from its card when it has none, and only then", async () => {
    const { desk, store, sync, said, other, link } = await opened();
    const card = (to: Message, id: string) =>
      desk.post(to, {
        cards: [{ kind: "step", title: "Do it", why: "So.", record: { sheet: "tasks", id } }],
      });
    await sync();
    const posted = (await card(said, "call-the-hut")).json() as Message;
    await desk.bot("POST", "/api/bot/records/link", {
      sheet: "tasks",
      id: "pay-the-club",
      thread: other.thread,
    });
    await card(said, "pay-the-club");
    for (const { card: shown } of store.needsYou().items) {
      if (shown.kind === "step") store.withdrawStep(shown.step.id);
    }
    expect(await link()).toEqual([said.thread, posted.id]);
    expect(await link("pay-the-club")).toEqual([other.thread, null]);
  });
});

describe("a thread started from a record", () => {
  test("has its title, is linked at once, and the bot is told which record", async () => {
    const { desk, sync, start, link, inbox, store, records } = await opened();
    await sync();
    const from = store.latestCursor();
    const reply = await start({ text: "Ask for the small room too" });
    expect(reply.statusCode).toBe(201);
    const message = reply.json() as Message;
    expect(message).toMatchObject({
      text: "Ask for the small room too",
      record: { ...HUT, title: "Call the hut" },
    });
    expect((await desk.person("GET", `/api/threads/${message.thread}`)).json()).toMatchObject({
      title: "Call the hut",
      title_by: "bot",
      icon: null,
    });
    expect(await link()).toEqual([message.thread, message.id]);
    expect(store.changesAfter(from)?.map(({ type }) => type)).toContain("records.changed");
    expect((await inbox()).map(({ record }) => record)).toEqual([null, null, HUT]);
    // The bot has not read of it yet.
    await sync();
    expect(await link()).toEqual([message.thread, message.id]);
    expect(await records(message.thread)).toMatchObject([
      { ...HUT, title: "Call the hut", stands: "open", link: { message: message.id } },
    ]);
  });

  test("is started once, and not from a record that is gone or has a thread", async () => {
    const { sync, start, store } = await opened();
    const count = () => store.threads("x").threads.length;
    const before = count();
    const gone = await start();
    expect([gone.statusCode, gone.json().error]).toEqual([404, "not_found"]);
    await sync();
    const key = sendKey();
    const first = (await start({ key })).json() as Message;
    expect(((await start({ key })).json() as Message).id).toBe(first.id);
    const second = await start();
    expect([second.statusCode, second.json().error]).toEqual([409, "record_has_thread"]);
    expect(count()).toBe(before + 1);
    expect((await start({ record: { sheet: "tasks" } })).statusCode).toBe(400);
  });

  test("has a title that fits, however long that of the record is", async () => {
    const { desk, sync, start } = await opened();
    const title = `Call the hut ${"and ask again ".repeat(15)}today`;
    await sync([{ ...TOLD[0], title }]);
    const { thread } = (await start()).json() as Message;
    const named = (await desk.person("GET", `/api/threads/${thread}`)).json().title as string;
    expect(named.length).toBeLessThanOrEqual(80);
    expect(named).toMatch(/^Call the hut and ask again .*[a-z]…$/);
  });

  test("keeps the record when its first message is stopped and sent again", async () => {
    const { desk, sync, start, link, inbox } = await opened();
    await sync();
    const first = (await start()).json() as Message;
    const run = (await desk.post(first, { step: "Looking" })).json() as Message;
    await desk.person("POST", `/api/threads/${first.thread}/messages/${run.id}/stop`);
    const again = await desk.person("POST", `/api/threads/${first.thread}/messages`, {
      text: "About: Call the hut, on Monday",
      key: sendKey(),
      replaces: first.id,
    });
    const message = again.json() as Message;
    expect(message.record).toMatchObject(HUT);
    expect(await link()).toEqual([first.thread, message.id]);
    expect((await inbox()).at(-1)).toMatchObject({ id: message.id, record: HUT });
  });
});

describe("the records of a thread", () => {
  test("are those linked to it and those its messages name, as they stand now", async () => {
    const { desk, sync, said, other, records, store } = await opened();
    await sync([
      { ...TOLD[0], thread: said.thread },
      { ...TOLD[1], thread: other.thread },
      { id: "x", title: "X" },
    ]);
    await desk.post(said, { text: "After tasks:pay-the-club. Then note:this and tasks:nobody" });
    const stand = async () =>
      (await records(said.thread)).map(({ id, stands, link }) => [id, stands, link?.thread]);
    expect(await stand()).toEqual([
      ["pay-the-club", "open", other.thread],
      ["call-the-hut", "open", said.thread],
    ]);
    store.markRecordDone(HUT, "x");
    const step = { kind: "step", title: "Pay", why: "So.", record: { ...HUT, id: "pay-the-club" } };
    const card = (await desk.post(said, { cards: [step] })).json() as Message;
    expect(await stand()).toEqual([
      ["pay-the-club", "card", other.thread],
      ["call-the-hut", "sent", said.thread],
    ]);
    expect((await records(said.thread))[0]?.card).toBe(card.id);
    expect((await records(other.thread))[0]?.card).toBeNull();
    store.recordClosed({ ...HUT, id: "pay-the-club" });
    await sync([]);
    // What was on a card is known by it. The other is not known at all any more.
    expect(await stand()).toEqual([["pay-the-club", "gone", other.thread]]);
    expect((await desk.person("GET", `/api/threads/${NOBODY}/records`)).statusCode).toBe(404);
  });

  test.each<[string, string[]]>([
    ["tasks:a", ["tasks:a"]],
    ["See tasks:a. Then (tasks:b), tasks:c/1!", ["tasks:a", "tasks:b", "tasks:c/1"]],
    ["tasks:a: done", ["tasks:a"]],
    ["xtasks:a my-tasks:a https://tasks:a étasks:a", []],
    ["tasks: a and tasks:ab", []],
    ["tasks:a--", ["tasks:a"]],
  ])("are named in %j as %j", (text, names) => {
    const known = new Set(["tasks:a", "tasks:b", "tasks:c/1"]);
    const found = recordsIn(text, ({ sheet, id }) => known.has(`${sheet}:${id}`));
    expect(found.map(({ index, length }) => text.slice(index, index + length))).toEqual(names);
  });
});

test("a backup holds the links and where a thread was started from", async () => {
  const { desk, sync, start, said, answer } = await opened();
  await sync([
    TOLD[0] ?? {},
    { id: "pay-the-club", title: "Pay", thread: said.thread, message: answer.id },
  ]);
  const { thread, id } = (await start()).json() as Message;
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to);
  try {
    expect(restored.toldRecords()).toEqual(desk.app.store.toldRecords());
    expect(restored.recordsOf(thread)).toEqual(desk.app.store.recordsOf(thread));
    expect(restored.message(thread, id).record).toMatchObject(HUT);
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before links opens in place, and a record with a card belongs to its thread", async () => {
  const dataDir = join(tempDir(), "data");
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE record_threads"));
  const store = new Store(dataDir);
  const { thread, id: message } = startedByBot(store, "Hut trip", {
    cards: [{ kind: "step", title: "Call", why: "So.", record: HUT }],
  });
  store.syncRecords("tasks", TOLD);
  store.close();
  const old = new Database(join(dataDir, DB_FILE));
  withoutWorkReferences(old);
  withoutActs(old);
  withoutDoneNotes(old);
  withoutBotStarts(old);
  withoutOwedWorkers(old);
  withoutWorkReports(old);
  withoutSentLines(old);
  withoutOwedWakes(old);
  withoutLooks(old);
  withoutCalendar(old);
  withoutPads(old);
  for (const table of ["done_cards", "record_starts", "record_threads"]) {
    old.run(`DROP TABLE ${table}`);
  }
  old.run(`PRAGMA user_version = ${before}`);
  old.close();
  const now = new Store(dataDir);
  try {
    expect(now.recordsOf(thread)).toMatchObject([
      { ...HUT, stands: "card", link: { thread, message }, card: message },
    ]);
  } finally {
    now.close();
  }
});
