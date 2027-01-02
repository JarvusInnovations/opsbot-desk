import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message, ThreadLink, ThreadSummary } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, newTopic, tempDir, testConfig } from "./helpers.ts";

/* A chat the bot starts: with something to say, one for each topic, and not too many. */

const NOBODY = "0".repeat(20);
const HUT = { title: "Hut for the May trip", icon: "🏕️", topic: "may-hut" };
const ASK = { kind: "ask", text: "The small room?", why: "The big one is taken." };
const ACTION = { line: "Write to the hut" };

async function started(env: Record<string, string> = {}) {
  let now = Date.parse("2026-01-05T12:00:00.000Z");
  const desk = await TestDesk.start(testConfig(env), () => new Date(now));
  const { store } = desk.app;
  const start = async (body: object = {}) => {
    const reply = await desk.startChat({ title: "Report", text: "All is well.", ...body });
    return { status: reply.statusCode, ...reply.json() };
  };
  return {
    desk,
    store,
    start,
    pass: (minutes: number) => (now += minutes * 60_000),
    summary: async (id: string) =>
      (await desk.person("GET", `/api/threads/${id}`)).json() as ThreadSummary,
    links: async (id: string) =>
      (await desk.person("GET", `/api/threads/${id}/links`)).json().links as ThreadLink[],
    titles: () => store.threads(PERSON).threads.map(({ title }) => title),
  };
}

const lines = ({ cards }: Message) =>
  cards.flatMap((card) => (card.kind === "started" ? [card.thread] : []));

describe("a thread the bot starts", () => {
  test("is marked as started by the bot for good, and one of the person's is not", async () => {
    const { desk, start, summary } = await started();
    const { thread, status } = await start(HUT);
    expect(status).toBe(201);
    expect(await summary(thread)).toMatchObject({ started_by: "bot", from: null, unread: 1 });
    await desk.say("Thanks", thread);
    await desk.person("PATCH", `/api/threads/${thread}`, { title: "May" });
    expect(await summary(thread)).toMatchObject({ title: "May", started_by: "bot" });
    const own = await desk.say("The legend covers the trail");
    expect(await summary(own.thread)).toMatchObject({ started_by: "person", from: null });
    expect((await desk.bot("GET", "/api/bot/threads")).json().threads).toMatchObject([
      { id: own.thread, started_by: "person", topic: null },
      { id: thread, started_by: "bot", topic: "may-hut" },
    ]);
  });

  test("arrives as a new message: in the feed, unread and pushed with its title", async () => {
    const { desk, store, start } = await started();
    await desk.person("PUT", "/api/push", {
      endpoint: "https://push.example.com/a",
      keys: { p256dh: "p".repeat(20), auth: "a".repeat(20) },
    });
    const before = store.latestCursor();
    const { thread, id } = await start({ ...HUT, text: undefined, cards: [ASK] });
    expect(store.changesAfter(before)?.map(({ type }) => type)).toEqual([
      "thread.created",
      "message.created",
    ]);
    expect(store.threads(PERSON)).toMatchObject({ unread: 1, unread_threads: [thread] });
    expect(desk.pushed).toMatchObject([
      { payload: { title: "🏕️ Hut for the May trip", body: "The small room?", message: id } },
    ]);
  });

  test.each([
    ["nothing", {}],
    ["blank words", { text: "  " }],
    ["a step", { step: "Reading" }],
    ["a step beside words", { step: "Reading", text: "Well." }],
    ["only what it owes", { cards: [{ kind: "owed", what: "Look again" }] }],
    ["a file that is not there", { text: "Here.", files: [NOBODY] }],
    ["a card with a mistake", { cards: [{ kind: "ask", text: "Which?" }] }],
    ["a second card that is refused", { cards: [ASK, { kind: "done", summary: "All." }] }],
    ["a promise that is not there", { text: "Done.", settles: [NOBODY] }],
    ["no title", { title: undefined, text: "Well." }],
    ["a blank title", { title: " ", text: "Well." }],
    ["no topic", { topic: undefined, text: "Well." }],
    ["a topic with spaces", { topic: "may hut", text: "Well." }],
    ["an origin that is not there", { text: "Well.", from: { thread: NOBODY } }],
  ])("cannot start with %s, and leaves nothing", async (_, body) => {
    const { desk, store } = await started({ DESK_BOT_THREADS_PER_DAY: "1" });
    const said = await desk.say("Can we go to the hut?");
    const from = { thread: said.thread, message: said.id };
    const before = store.latestCursor();
    const reply = await desk.startChat({ ...HUT, from, ...body });
    expect(reply.statusCode).toBeOneOf([400, 404, 409]);
    expect(store.latestCursor()).toBe(before);
    expect(store.threads(PERSON).threads).toHaveLength(1);
    expect(store.message(said.thread, said.id).cards).toEqual([]);
    // Nor is it counted.
    expect((await desk.startChat({ ...HUT, text: "Well." })).statusCode).toBe(201);
  });

  test("opens with any kind of card, a file, or a promise beside words", async () => {
    const { desk, store, start } = await started();
    const file = (await desk.upload("plan.txt", Buffer.from("May"), "bot")).json();
    const items = [{ statement: "Two nights" }, { statement: "By train" }];
    for (const body of [
      { cards: [ASK] },
      { cards: [{ kind: "decisions", title: "The trip", why: "So.", items }] },
      { cards: [{ kind: "step", title: "Call the hut", why: "They take no mail." }] },
      { text: "I look again tonight.", cards: [{ kind: "owed", what: "Look again" }] },
      { files: [file.id] },
    ]) {
      expect(await start({ text: undefined, ...body })).toMatchObject({ status: 201 });
    }
    expect(store.needsYou().count).toBe(3);
  });
});

describe("one chat for each topic", () => {
  test("gives back the open thread, posts nothing and tells nobody", async () => {
    const { desk, store, start } = await started({ DESK_BOT_THREADS_PER_DAY: "1" });
    const said = await desk.say("Look at the hut");
    const { thread } = await start(HUT);
    const before = store.latestCursor();
    const again = await start({ ...HUT, title: "Another", text: "More.", answers: said.id });
    // The limit is reached, and is no reason to refuse what makes nothing.
    expect(again).toEqual({ status: 200, existing: true, thread, title: HUT.title });
    expect(store.latestCursor()).toBe(before);
    expect(store.messages(thread).messages).toHaveLength(1);
    expect(store.message(said.thread, said.id).cards).toEqual([]);
  });

  test("the key is free once the thread is archived, and the latest has it when both are open", async () => {
    const { desk, store, start, pass } = await started();
    const first = (await start(HUT)).thread;
    await desk.person("PUT", `/api/threads/${first}/archived`, { after: store.latestCursor() });
    pass(1);
    const second = await start(HUT);
    expect(second.status).toBe(201);
    expect(second.thread).not.toBe(first);
    await desk.say("Once more about this", first);
    expect(await start(HUT)).toMatchObject({ existing: true, thread: second.thread });
    store.archiveThread(second.thread, "person", { person: PERSON });
    expect(await start(HUT)).toMatchObject({ existing: true, thread: first });
  });
});

describe("the limit", () => {
  test("is six in any 24 hours, says so, and counts archived threads", async () => {
    const { store, start, pass, titles } = await started();
    for (let i = 0; i < 6; i++) {
      const { status, thread } = await start({ title: `Chat ${i}` });
      expect(status).toBe(201);
      if (i < 3) store.archiveThread(thread, "person", { person: PERSON });
      pass(60);
    }
    const refused = await start({ title: "One too many" });
    expect(refused).toMatchObject({ status: 429, error: "too_many_chats" });
    expect(refused.message).toContain("the limit on this Desk is 6 (DESK_BOT_THREADS_PER_DAY)");
    expect(refused.message).toContain("after 2026-01-06T12:00:00.000Z");
    expect(titles()).not.toContain("One too many");
    // 18 more hours and the first is a day old.
    pass(18 * 60);
    expect((await start()).status).toBe(201);
    expect((await start()).status).toBe(429);
  });

  test("is a setting, and says nothing of the person's own threads", async () => {
    const { desk, start } = await started({ DESK_BOT_THREADS_PER_DAY: "0" });
    for (let i = 0; i < 8; i++) await desk.say(`Chat ${i}`);
    const refused = await start();
    expect(refused).toMatchObject({ status: 429 });
    expect(refused.message).toEndWith("Nothing was posted.");
    expect(() => testConfig({ DESK_BOT_THREADS_PER_DAY: "-1" })).toThrow(
      "DESK_BOT_THREADS_PER_DAY",
    );
  });
});

describe("what it grew out of", () => {
  test("each names the other, and the line there is no news", async () => {
    const { desk, store, start, pass, summary, links } = await started();
    const said = await desk.say("Can we go to the hut in May?");
    await desk.post(said, { text: "I ask them." });
    store.archiveThread(said.thread, "person", { person: PERSON });
    const was = await summary(said.thread);
    const before = store.latestCursor();
    pass(5);
    const from = { thread: said.thread, message: said.id };
    const { thread } = await start({ ...HUT, from });
    expect(await summary(thread)).toMatchObject({ from });
    expect(lines(store.message(said.thread, said.id))).toEqual([thread]);
    expect(store.changesAfter(before)?.at(-1)).toMatchObject({
      type: "message.changed",
      subjects: from,
    });
    // It stays where it was: archived, read, and as old as it is.
    expect(await summary(said.thread)).toEqual(was);
    expect(await links(thread)).toMatchObject([
      { id: said.thread, archived: true, messages: [said.id] },
    ]);
    expect(await links(said.thread)).toMatchObject([{ id: thread, title: HUT.title, unread: 1 }]);
    const open = await desk.person("GET", `/api/threads/${said.thread}/open`);
    expect(open.json()).toMatchObject({ count: 0 });
  });

  test("without a message the line is under the latest one", async () => {
    const { desk, store, start, summary } = await started();
    const said = await desk.say("Can we go to the hut in May?");
    const answer = (await desk.post(said, { text: "I ask them." })).json() as Message;
    const { thread } = await start({ ...HUT, from: { thread: said.thread } });
    expect(await summary(thread)).toMatchObject({ from: { thread: said.thread, message: null } });
    expect(lines(store.message(said.thread, answer.id))).toEqual([thread]);
  });

  test("is what it answers when the bot does not say", async () => {
    const { desk, store, start, summary } = await started();
    const said = await desk.say("Can we go to the hut in May?");
    const { thread } = await start({ ...HUT, answers: said.id });
    expect(await summary(thread)).toMatchObject({
      from: { thread: said.thread, message: said.id },
    });
    expect(lines(store.message(said.thread, said.id))).toEqual([thread]);
  });

  test("cannot be a message the person stopped, or one in another thread", async () => {
    const { desk, store, start, pass } = await started();
    const said = await desk.say("Book it");
    const other = await desk.say("How are the seeds?");
    expect(await start({ from: { thread: said.thread, message: other.id } })).toMatchObject({
      status: 400,
    });
    const live = (await desk.post(said, { step: "Opening the calendar" })).json() as Message;
    store.stop(said.thread, live.id);
    pass(31);
    expect(await start({ from: { thread: said.thread, message: said.id } })).toMatchObject({
      status: 409,
      error: "stopped",
    });
  });
});

describe("an approval request", () => {
  const ask = (desk: TestDesk, body: object = {}) =>
    desk.bot("POST", "/api/bot/threads/approvals", {
      ...HUT,
      topic: newTopic(),
      why: "The dates are set.",
      actions: [ACTION],
      ...body,
    });

  test("can open a thread, under the same rules", async () => {
    const { desk, store, summary } = await started({
      DESK_APPROVALS: "plain",
      DESK_BOT_THREADS_PER_DAY: "1",
    });
    await desk.app.approvals.checkSeparation();
    const said = await desk.say("Can we go to the hut in May?");
    const from = { thread: said.thread, message: said.id };
    const count = () => store.threads(PERSON).threads.length;
    expect((await ask(desk, { from, actions: [{ ...ACTION, fingerprint: "x" }] })).statusCode).toBe(
      400,
    );
    expect(count()).toBe(1);
    const made = await ask(desk, { from, topic: "hut-mail" });
    expect(made.statusCode).toBe(201);
    const { thread, message } = made.json();
    expect(await summary(thread)).toMatchObject({
      started_by: "bot",
      from,
      unread: 1,
      needs: { approvals: [expect.any(String)] },
    });
    expect(store.message(thread, message).cards).toMatchObject([{ kind: "approval" }]);
    expect((await ask(desk, { topic: "hut-mail" })).json()).toMatchObject({
      existing: true,
      thread,
    });
    expect((await ask(desk)).statusCode).toBe(429);
    expect(count()).toBe(2);
  });

  test("starts none where approvals are off", async () => {
    const { desk, titles } = await started();
    expect((await ask(desk)).json()).toMatchObject({ error: "approvals_off" });
    expect(titles()).toEqual([]);
  });
});

test("the person cannot start a thread as the bot", async () => {
  const { desk } = await started();
  for (const path of ["threads", "threads/approvals"]) {
    expect((await desk.person("POST", `/api/bot/${path}`, HUT)).statusCode).toBe(403);
  }
});

test("a store from before opens in place, and knows who started each thread", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE bot_starts"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const at = "2026-01-05T12:00:00.000Z";
  for (const [i, authors] of [["bot", "person"], ["person", "bot"], []].entries()) {
    const thread = String(i).repeat(20);
    old.run(
      "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, ?)",
      [thread, at, at, i],
    );
    for (const [n, author] of authors.entries()) {
      old.run(
        "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, ?, 'Hi', ?)",
        [`${i}${n}`.padEnd(20, "a"), thread, author, at],
      );
    }
  }
  old.close();
  const store = new Store(dir);
  try {
    const by = store
      .threadsForBot(10)
      .map(({ id, started_by, topic }) => [id[0], started_by, topic]);
    expect(by).toEqual([
      ["2", "person", null],
      ["1", "person", null],
      ["0", "bot", null],
    ]);
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});

test("a backup holds who started a thread and what it grew out of", async () => {
  const { desk, store, start } = await started();
  const said = await desk.say("Can we go to the hut in May?");
  const { thread } = await start({ ...HUT, answers: said.id });
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const copy = new Store(to);
  try {
    expect(copy.thread(thread, PERSON)).toEqual(store.thread(thread, PERSON));
    expect(copy.messages(said.thread)).toEqual(store.messages(said.thread));
  } finally {
    copy.close();
  }
});
