import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message, NeedsYou, ThreadList, YourStep } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/* The bot's own records: the card that is the face of one, and the list with those that have none. */

const MINUTE = 60_000;
const START = Date.parse("2026-01-05T17:00:00Z");
const PERMIT = { sheet: "tasks", id: "renew-the-permit" };
const LATER = { answer: "later", day: "2026-01-07", until: "2026-01-07T05:00:00.000Z" };
const TOLD = [
  { id: "renew-the-permit", title: "Renew the permit" },
  { id: "call-the-hut", title: "Call the hut" },
  { id: "pay-the-club", title: "Pay the club" },
];

/** A Desk whose time moves only when it is told to. */
async function opened() {
  let now = START;
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const { store } = desk.app;
  const said = await desk.say("The permit for the trail");
  const post = (record: object, title = "Renew it at the town office") =>
    desk.post(said, { cards: [{ kind: "step", title, why: "It ends in May.", record }] });
  const needs = async () =>
    (await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou & { error?: string };
  const stepOf = (id: string) => {
    const cards = store.messages(said.thread).messages.flatMap((message) => message.cards);
    const card = cards.find((one) => one.kind === "step" && one.step.id === id);
    if (card?.kind !== "step") throw new Error("There is no step.");
    return card.step;
  };
  return {
    desk,
    store,
    said,
    post,
    needs,
    stepOf,
    later: (minutes: number) => void (now += minutes * MINUTE),
    /** The step of a card that was posted for a record. */
    linked: async (record: object = PERMIT) => {
      const reply = await post(record);
      const [card] = (reply.json() as Message).cards ?? [];
      if (card?.kind !== "step") throw new Error(reply.body);
      return card.step;
    },
    sync: (records: object[] = TOLD, sheet = "tasks") =>
      desk.bot("PUT", `/api/bot/records/${sheet}`, { records }),
    closed: (body: object) => desk.bot("POST", "/api/bot/records/closed", body),
    changed: (body: object) => desk.bot("POST", "/api/bot/records/changed", body),
    answer: (step: YourStep, body: object) =>
      desk.person("POST", `/api/steps/${step.id}/answer`, body),
    done: (id: string, sheet = "tasks") => desk.person("POST", "/api/records/done", { sheet, id }),
    dones: async () =>
      (await desk.bot("GET", "/api/bot/records/done?since=2020-01-01T00:00:00Z")).json().done,
    rows: async () =>
      (await needs()).sheets.flatMap(({ records }) =>
        records.map(({ id, sent }) => (sent ? `${id} sent` : id)),
      ),
    /** The sum of the chat list. */
    counted: async () =>
      ((await desk.person("GET", "/api/threads")).json() as ThreadList).threads.reduce(
        (sum, { needs: of }) => sum + (of ? of.asks + of.steps + of.approvals.length : 0),
        0,
      ),
  };
}

describe("a card that is the face of a record", () => {
  test("says which, with the title and the page the bot gave or told of", async () => {
    const { linked, sync, stepOf, changed } = await opened();
    await sync([{ id: "a", title: "Renew the permit", url: "https://example.com/tasks/a" }]);
    const step = await linked({ sheet: "tasks", id: "a" });
    expect(step.record).toEqual({
      sheet: "tasks",
      id: "a",
      title: "Renew the permit",
      url: "https://example.com/tasks/a",
      closed: null,
    });
    const own = { sheet: "errands", id: "x/1", title: "My own", url: "https://example.com/x" };
    expect((await linked(own)).record).toEqual({ ...own, closed: null });
    expect((await linked({ sheet: "errands", id: "y" })).record?.title).toBeNull();

    const reply = await changed({ sheet: "tasks", id: "a", title: "Renew both permits" });
    expect(reply.json()).toMatchObject({ card: step.id });
    expect(stepOf(step.id)).toMatchObject({
      title: "Renew it at the town office",
      record: { title: "Renew both permits", url: "https://example.com/tasks/a" },
    });
    await sync([{ id: "a", title: "Renew all permits" }]);
    expect(stepOf(step.id).record).toMatchObject({ title: "Renew all permits", url: null });
  });

  test("is the only one until it is over, and a second is refused with the id of the first", async () => {
    const { linked, post, answer, desk, store } = await opened();
    const refused = async (first: YourStep) => {
      const before = store.latestCursor();
      const reply = await post(PERMIT);
      expect([reply.statusCode, reply.json().error]).toEqual([409, "record_has_card"]);
      expect(reply.json().message).toContain(first.id);
      expect(store.latestCursor()).toBe(before);
    };
    const first = await linked();
    await refused(first);
    await answer(first, LATER);
    await refused(first);
    await answer(first, { answer: "done" });
    await refused(first);
    await desk.bot("POST", `/api/bot/steps/${first.id}/check`, { ok: false, text: "It is not" });
    await refused(first);
    await answer(first, { answer: "done" });
    await desk.bot("POST", `/api/bot/steps/${first.id}/check`, { ok: true, text: "It is" });
    const second = await linked();
    await answer(second, { answer: "cant", words: "They are closed" });
    const third = await linked();
    await desk.bot("POST", `/api/bot/steps/${third.id}/withdraw`, {});
    const fourth = await linked();
    store.recordClosed(PERMIT);
    await refused(await linked());
    expect(store.openCards(fourth.thread).count).toBe(1);
    // Another sheet can have the same id.
    await linked({ ...PERMIT, sheet: "errands" });
  });

  test("is not posted twice in one message either", async () => {
    const { desk, said, store } = await opened();
    const card = { kind: "step", title: "Renew it", why: "So.", record: PERMIT };
    const reply = await desk.post(said, { cards: [card, card] });
    expect(reply.json().error).toBe("record_has_card");
    expect(store.messages(said.thread).messages).toHaveLength(1);
  });

  test.each([
    { sheet: "Tasks", id: "a" },
    { sheet: "tasks:x", id: "a" },
    { sheet: "tasks", id: "a b" },
    { sheet: "tasks", id: "a:b" },
    { sheet: "tasks", id: "p\u0430y" },
    { sheet: "tasks", id: "" },
    { sheet: "tasks" },
    { sheet: "tasks", id: "a", title: "Pay\u200b it" },
    { sheet: "tasks", id: "a", url: "http://example.com" },
    { sheet: "tasks", id: "a", more: 1 },
  ])("is refused with %j", async (record) => {
    const { post } = await opened();
    expect((await post(record)).statusCode).toBe(400);
  });

  test("closes with its record, as done outside the Desk, and that is no news", async () => {
    const { desk, store, said, linked, closed, stepOf, answer, needs, counted, later } =
      await opened();
    await desk.person("PUT", "/api/push", {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "a".repeat(40), auth: "b".repeat(20) },
    });
    const step = await linked();
    for (let i = 0; i < 50 && !desk.pushed.length; i++) await Bun.sleep(10);
    store.markRead(PERSON, said.thread, store.latestCursor());
    const [pushed, from, before] = [
      desk.pushed.length,
      store.latestCursor(),
      store.thread(said.thread, PERSON),
    ];
    expect([(await needs()).count, await counted()]).toEqual([1, 1]);
    later(5);
    const reply = await closed({ ...PERMIT, outcome: "You renewed it at the office." });
    expect(reply.json()).toMatchObject({ card: step.id });
    expect(stepOf(step.id).record?.closed).toEqual({
      at: new Date(START + 5 * MINUTE).toISOString(),
      outcome: "You renewed it at the office.",
    });
    const subjects = { thread: said.thread, message: step.message };
    expect(store.changesAfter(from)).toMatchObject([{ type: "message.changed", subjects }]);
    expect(store.thread(said.thread, PERSON)).toMatchObject({
      unread: 0,
      cursor: before.cursor,
      needs: null,
    });
    expect(store.openCards(said.thread)).toEqual({ count: 0, open: {}, later: [] });
    expect([(await needs()).count, await counted()]).toEqual([0, 0]);
    await Bun.sleep(20);
    expect(desk.pushed).toHaveLength(pushed);
    for (const late of [
      await answer(step, { answer: "done" }),
      await desk.bot("POST", `/api/bot/steps/${step.id}/withdraw`, {}),
      await desk.bot("POST", `/api/bot/steps/${step.id}/check`, { ok: true, text: "x" }),
    ]) {
      expect([late.statusCode, late.json().error]).toEqual([409, "record_closed"]);
    }
    // Again, and of one the Desk knows nothing of, it does nothing.
    expect((await closed(PERMIT)).json()).toMatchObject({ card: null });
    expect((await closed({ sheet: "tasks", id: "nobody" })).json()).toMatchObject({ card: null });
  });

  test("closes also while it is put off, and is checked where the person said Done", async () => {
    const { linked, answer, closed, stepOf, store, said } = await opened();
    const put = await linked();
    await answer(put, LATER);
    await closed(PERMIT);
    expect(store.openCards(said.thread).later).toEqual([]);
    expect(stepOf(put.id).answers[0]?.stage).toBeNull();
    const done = await linked();
    await answer(done, { answer: "done" });
    await closed({ ...PERMIT, outcome: "The office has it" });
    expect(stepOf(done.id)).toMatchObject({
      record: { closed: null },
      answers: [{ check: { ok: true, text: "The office has it" } }],
    });
  });

  test("gives each answer to the bot with the record", async () => {
    const { desk, linked, answer } = await opened();
    await answer(await linked(), { answer: "done" });
    const reply = await desk.bot("GET", "/api/bot/steps/answered?since=2020-01-01T00:00:00Z");
    expect(reply.json().answered[0].step.record).toMatchObject(PERMIT);
  });
});

describe("what the bot tells of a sheet", () => {
  test("takes the place of what it told before, and a list that is not whole changes nothing", async () => {
    const { sync, rows, store } = await opened();
    expect((await sync()).json()).toEqual({
      records: 3,
      told_at: new Date(START).toISOString(),
      dropped: [],
      deprecated: expect.stringContaining("goes with the next release"),
    });
    expect(await rows()).toEqual(["renew-the-permit", "call-the-hut", "pay-the-club"]);
    const from = store.latestCursor();
    for (const bad of [
      [TOLD[0], TOLD[0]],
      [{ id: "a", title: "Pay\u202e it" }],
      [{ id: "a", title: "A", due: "soon" }],
      [{ id: "a", title: "A", url: "javascript:alert(1)" }],
      [{ id: "a" }],
      Array.from({ length: 501 }, (_, i) => ({ id: `n${i}`, title: "A" })),
    ] as object[][]) {
      expect((await sync(bad)).statusCode).toBe(400);
    }
    expect(store.latestCursor()).toBe(from);
    expect(await rows()).toHaveLength(3);
    await sync(TOLD.slice(1, 2));
    expect(await rows()).toEqual(["call-the-hut"]);
    await sync([{ id: "a", title: "A" }], "errands");
    expect(await rows()).toEqual(["a", "call-the-hut"]);
    await sync([]);
    expect(await rows()).toEqual(["a"]);
  });

  test("can be 500 records with long addresses, and is read in good time", async () => {
    const { sync, needs } = await opened();
    const url = `https://example.com/${"a".repeat(1900)}`;
    const reply = await sync(
      Array.from({ length: 500 }, (_, i) => ({ id: `n${i}`, title: `Task ${i}`, url })),
    );
    expect(reply.statusCode).toBe(200);
    expect((await needs()).count).toBe(500);
  });

  test("is for the bot, and a Done for the person", async () => {
    const { desk, sync } = await opened();
    await sync();
    const put = await desk.person("PUT", "/api/bot/records/tasks", { records: [] });
    const done = await desk.bot("POST", "/api/records/done", PERMIT);
    expect([put.statusCode, done.statusCode]).toEqual([403, 403]);
  });

  test("is in order of the day it is due, then the rank, then the age", async () => {
    const { sync, rows, later } = await opened();
    await sync([{ id: "old", title: "Old" }]);
    later(1);
    await sync([
      { id: "new", title: "New" },
      { id: "newer", title: "Newer" },
      { id: "third", title: "Third", rank: 3 },
      { id: "old", title: "Old" },
      { id: "first", title: "First", rank: -1.5 },
      { id: "friday", title: "Friday", due: "2026-01-09", rank: 9 },
      { id: "friday-first", title: "Friday too", due: "2026-01-09", rank: 1 },
      { id: "noon", title: "Noon", due: "2026-01-06T12:00:00-05:00" },
    ]);
    expect(await rows()).toEqual([
      "noon",
      "friday-first",
      "friday",
      "first",
      "third",
      "old",
      "new",
      "newer",
    ]);
  });

  test("says when it was told, and names a sheet with a card that it was never told of", async () => {
    const { sync, needs, linked, later, store } = await opened();
    await linked();
    expect((await needs()).sheets).toEqual([{ sheet: "tasks", told_at: null, records: [] }]);
    await sync();
    later(180);
    expect((await needs()).sheets).toMatchObject([
      { sheet: "tasks", told_at: new Date(START).toISOString() },
    ]);
    await linked({ sheet: "errands", id: "a" });
    expect((await needs()).sheets.map(({ sheet }) => sheet)).toEqual(["errands", "tasks"]);
    store.recordClosed({ sheet: "errands", id: "a" });
    expect((await needs()).sheets.map(({ sheet }) => sheet)).toEqual(["tasks"]);
  });
});

describe("the list", () => {
  test("has a record once: as its card, or not while the card waits, or as a row", async () => {
    const { desk, sync, linked, answer, needs, rows, counted, later, store } = await opened();
    await sync();
    const others = ["call-the-hut", "pay-the-club"];
    const agree = async (cards: number, records: number) => {
      const found = await needs();
      expect([found.items.length, found.count, await counted()]).toEqual([
        cards,
        cards + records,
        cards,
      ]);
    };
    await agree(0, 3);
    const step = await linked();
    expect(await rows()).toEqual(others);
    await agree(1, 2);
    // Put off, the record is put off as well, whatever the bot tells meanwhile.
    await answer(step, LATER);
    later(1);
    await sync();
    expect(await rows()).toEqual(others);
    await agree(0, 2);
    later(48 * 60);
    await agree(1, 2);
    await answer(step, { answer: "done" });
    await sync();
    expect(await rows()).toEqual(others);
    await agree(0, 2);
    // Checked, it is out until the bot tells of the sheet again. Then that is the bot's word.
    later(1);
    await desk.bot("POST", `/api/bot/steps/${step.id}/check`, { ok: true, text: "It is" });
    expect(await rows()).toEqual(others);
    later(1);
    await sync();
    expect(await rows()).toEqual(["renew-the-permit", ...others]);

    // A Can't is no row before the bot has read it, though it tells of the sheet in between.
    const second = await linked();
    await answer(second, { answer: "cant", words: "They are closed" });
    later(1);
    await sync();
    expect(await rows()).toEqual(others);
    store.markStage([store.answeredSteps("2020").at(-1)?.answer.id ?? ""], "reading");
    expect(await rows()).toEqual(["renew-the-permit", ...others]);
    await agree(0, 3);

    // The bot took its card back, and the record still needs them.
    const third = await linked();
    await desk.bot("POST", `/api/bot/steps/${third.id}/withdraw`, {});
    expect(await rows()).toEqual(["renew-the-permit", ...others]);
    store.recordClosed(PERMIT);
    expect(await rows()).toEqual(others);
  });

  test("tells an open page of each change, and names no thread for a record", async () => {
    const { store, sync, changed, linked, done } = await opened();
    const since = async (work: () => Promise<unknown>) => {
      const from = store.latestCursor();
      await work();
      return store.changesAfter(from)?.map(({ type, subjects }) => [type, Object.keys(subjects)]);
    };
    expect(await since(() => sync())).toEqual([["records.changed", []]]);
    expect(await since(() => changed({ ...PERMIT, title: "Other" }))).toEqual([
      ["records.changed", []],
    ]);
    expect(await since(() => changed({ ...PERMIT, title: "Other" }))).toEqual([]);
    expect(await since(() => done("call-the-hut"))).toEqual([["record.done", []]]);
    expect(await since(() => linked())).toContainEqual(["records.changed", []]);
  });
});

describe("a Done on a record without a card", () => {
  test("wakes the loop once, and the row says that it was sent until the bot's word", async () => {
    const { desk, sync, done, dones, rows, needs, later, store } = await opened();
    await sync([{ id: "call-the-hut", title: "Call the hut", url: "https://example.com/hut" }]);
    const reply = await done("call-the-hut");
    const given = reply.json();
    expect(given).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{20}$/),
      record: { sheet: "tasks", id: "call-the-hut" },
      title: "Call the hut",
      url: "https://example.com/hut",
      number: 1,
      at: new Date(START).toISOString(),
      note: null,
    });
    expect((await done("call-the-hut")).json()).toEqual(given);
    expect(await dones()).toEqual([given]);
    expect((await desk.wakeLines()).slice(1).map((line) => JSON.parse(line))).toEqual([
      { at: given.at, record: { sheet: "tasks", id: "call-the-hut", number: 1 } },
    ]);
    expect(await rows()).toEqual(["call-the-hut sent"]);
    expect((await needs()).count).toBe(0);

    // The bot tells of the sheet before it has read this, so that is no word on it.
    const told = [{ id: "call-the-hut", title: "Call the hut" }];
    later(1);
    await sync(told);
    expect(await rows()).toEqual(["call-the-hut sent"]);
    expect(store.markStage([given.id], "delivered")).toBe(0);
    expect(store.markStage([given.id], "reading")).toBe(1);
    expect(store.markStage([given.id], "reading")).toBe(0);
    expect(await rows()).toEqual(["call-the-hut sent"]);
    await sync(told);
    expect(await rows()).toEqual(["call-the-hut"]);
    expect((await needs()).count).toBe(1);

    expect((await done("call-the-hut")).json().number).toBe(2);
    // The mark was lost this time. An hour later the bot's word counts all the same.
    later(61);
    await sync(told);
    expect(await rows()).toEqual(["call-the-hut"]);
    await done("call-the-hut");
    await sync([]);
    await sync(told);
    expect(await rows()).toEqual(["call-the-hut"]);
  });

  test("is refused for one that is gone, and for one with a card", async () => {
    const { sync, done, linked } = await opened();
    await sync();
    expect((await done("nobody")).json().error).toBe("not_found");
    await linked();
    expect((await done("renew-the-permit")).json().error).toBe("record_has_card");
  });
});

test("the bot can look at what it told, with what became of each", async () => {
  const { desk, sync, linked, done } = await opened();
  await sync();
  await sync([{ id: "a", title: "A" }], "errands");
  const step = await linked();
  await done("call-the-hut");
  const reply = await desk.bot("GET", "/api/bot/records?sheet=tasks");
  const card = { id: step.id, thread: step.thread, message: step.message };
  expect(reply.json().sheets).toMatchObject([
    {
      sheet: "tasks",
      records: [{ card, sent: null }, { card: null, sent: expect.any(String) }, {}],
    },
  ]);
  expect((await desk.bot("GET", "/api/bot/records")).json().sheets).toHaveLength(2);
});

test("a backup holds the links and the mirror", async () => {
  const { desk, sync, linked, done, closed } = await opened();
  await sync();
  await linked();
  await closed({ ...PERMIT, outcome: "You did it" });
  await linked();
  await done("call-the-hut");
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to, { now: () => new Date(START) });
  try {
    expect(restored.needsYou()).toEqual(desk.app.store.needsYou());
    expect(restored.toldRecords()).toEqual(desk.app.store.toldRecords());
    expect(restored.doneRecords("2020").done).toHaveLength(1);
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there were records opens in place, with the steps it had", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE record_links"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const [thread, asked, step] = ["a".repeat(20), "b".repeat(20), "c".repeat(20)] as const;
  const at = "2026-01-05T12:00:00.000Z";
  old.run(
    "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, 1)",
    [thread, at, at],
  );
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'bot', '', ?)",
    [asked, thread, at],
  );
  old.run("INSERT INTO your_steps VALUES (?, ?, ?, ?, ?, NULL, NULL)", [
    step,
    thread,
    asked,
    JSON.stringify({ title: "Call", why: "So.", how: [], copy: [] }),
    at,
  ]);
  old.run("INSERT INTO cards VALUES (?, ?, 0, 'step', ?)", [
    "d".repeat(20),
    asked,
    JSON.stringify({ kind: "step", step }),
  ]);
  old.close();
  const store = new Store(dir);
  try {
    expect(store.needsYou()).toMatchObject({
      count: 1,
      items: [{ card: { step: { title: "Call", record: null } } }],
      sheets: [],
    });
    store.syncRecords("tasks", TOLD);
    expect(store.needsYou().count).toBe(4);
  } finally {
    store.close();
  }
});
