import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BotWork, Message, MessagePage, OpenCards, ThreadSummary, Work } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, startedByBot, tempDir, testConfig } from "./helpers.ts";

const worksIn = ({ messages }: MessagePage): Work[] =>
  messages.flatMap(({ cards }) => cards.flatMap((card) => (card.kind === "work" ? card.work : [])));

/** A Desk whose time moves only when it is told to. The gap between two notices is real time. */
async function timed() {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const { store, work } = desk.app;
  const asked = await desk.say("Show the attachments in the app");
  const start = (body: object = {}, thread = asked.thread) =>
    desk.bot("POST", `/api/bot/threads/${thread}/work`, {
      label: "Builder: attachment viewers",
      ref: "agent-1",
      ...body,
    });
  return {
    desk,
    store,
    work,
    asked,
    start,
    event: (body: object) => desk.bot("POST", "/api/bot/work/event", { ref: "agent-1", ...body }),
    end: (body: object) => desk.bot("POST", "/api/bot/work/end", { ref: "agent-1", ...body }),
    /** The work on the cards of the thread, as the page gets it. */
    shown: async () =>
      worksIn((await desk.person("GET", `/api/threads/${asked.thread}/messages`)).json()),
    summary: async () =>
      (await desk.person("GET", `/api/threads/${asked.thread}`)).json() as ThreadSummary,
    open: async () =>
      (await desk.person("GET", `/api/threads/${asked.thread}/open`)).json() as OpenCards,
    types: (from: number) => store.changesAfter(from)?.map((change) => change.type),
    pass: (minutes: number) => {
      now += minutes * 60_000;
    },
  };
}

describe("work on a thread", () => {
  test("starts, takes steps, waits and ends, and keeps only the last step", async () => {
    const { asked, start, event, end, shown, pass } = await timed();
    const started = await start({ kind: "builder", message: asked.id });
    expect(started.statusCode).toBe(201);
    expect(started.json()).toMatchObject({ repeated: false, work: { ref: "agent-1" } });
    // The harness's key is not for the page.
    expect(await shown()).toEqual([
      {
        id: started.json().work.id,
        thread: asked.thread,
        message: asked.id,
        label: "Builder: attachment viewers",
        kind: "builder",
        state: "running",
        started_at: "2026-01-05T12:00:00.000Z",
        ended_at: null,
        last_at: "2026-01-05T12:00:00.000Z",
        steps: 0,
        step: null,
        link: null,
        outcome: null,
        waits_on: null,
        more_at: null,
        for: [],
        references: [],
        rev: 1,
      },
    ]);

    pass(1);
    await event({ step: "Read server/src/pages.ts" });
    await event({ step: "Edit server/src/pages.ts" });
    await event({ state: "waiting", link: "https://example.com/pull/14" });
    expect((await shown())[0]).toMatchObject({
      state: "waiting",
      steps: 2,
      step: "Edit server/src/pages.ts",
      last_at: "2026-01-05T12:01:00.000Z",
      link: "https://example.com/pull/14",
    });
    await event({ step: "Bash bun test" });
    expect((await shown())[0]).toMatchObject({ state: "running", steps: 3 });

    pass(41);
    expect((await end({ state: "finished", outcome: "Ready for review" })).statusCode).toBe(200);
    expect((await shown())[0]).toMatchObject({
      state: "finished",
      steps: 3,
      ended_at: "2026-01-05T12:42:00.000Z",
      outcome: "Ready for review",
    });
  });

  test("its card is on the message it names, or on the latest one, after the cards that are there", async () => {
    const { desk, store, asked, start } = await timed();
    const live = (await desk.post(asked, { step: "Looking" })).json() as Message;
    await start({ ref: "a", label: "Research" });
    await start({ ref: "b", label: "Review", message: asked.id });
    await start({ ref: "c", label: "Builder" });
    const cards = [{ kind: "link", title: "Plan", url: "https://example.com/plan" }];
    await desk.post(asked, { text: "Here is the plan.", cards });
    const on = (id: string) =>
      store
        .message(asked.thread, id)
        .cards.map((card) => (card.kind === "work" ? card.work.label : card.kind));
    expect(on(asked.id)).toEqual(["Review"]);
    expect(on(live.id)).toEqual(["Research", "Builder", "link"]);
  });

  test("starting an open key again gives back its work, and one that ended opens the same card", async () => {
    const { desk, start, event, end, shown, pass } = await timed();
    const { work } = (await start()).json() as { work: BotWork };
    const again = await start({ label: "Something else" });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ repeated: true, work: { id: work.id, rev: 1 } });
    await end({ state: "finished", outcome: "Ready" });
    pass(5);
    const reopened = (await start({ label: "Once more" })).json();
    expect(reopened).toMatchObject({ repeated: false, reopened: true, work: { id: work.id } });
    await event({ step: "Read a.ts" });
    expect(await shown()).toMatchObject([
      {
        label: "Once more",
        steps: 1,
        state: "running",
        ended_at: null,
        outcome: null,
        more_at: "2026-01-05T12:05:00.000Z",
      },
    ]);
    const open = await desk.bot("GET", "/api/bot/work");
    expect(open.json().work).toMatchObject([{ label: "Once more", ref: "agent-1" }]);
    const { thread } = startedByBot(desk.app.store, "Another", { text: "Hello." });
    expect((await desk.bot("GET", `/api/bot/work?thread=${thread}`)).json()).toEqual({ work: [] });
    // In another thread it is another card.
    await end({ state: "finished" });
    const elsewhere = (await start({}, thread)).json();
    expect(elsewhere).toMatchObject({ reopened: false, work: { thread } });
    expect(elsewhere.work.id).not.toBe(work.id);
  });

  test("an event for a key with no open work does nothing and is no error", async () => {
    const { store, start, event, end, shown } = await timed();
    const from = store.latestCursor();
    expect((await event({ step: "Read a.ts" })).json()).toEqual({ work: null });
    expect(store.latestCursor()).toBe(from);
    await start();
    await end({ state: "finished" });
    const before = await shown();
    expect((await event({ step: "Read a.ts" })).json()).toEqual({ work: null });
    expect(await shown()).toEqual(before);
  });

  test("ending is idempotent, and an end that says what came of it wins over one that does not", async () => {
    const { store, start, end, shown, pass } = await timed();
    expect((await end({ state: "finished" })).statusCode).toBe(404);
    await start();
    pass(5);
    await end({ state: "finished" });
    const from = store.latestCursor();
    pass(1);
    await end({ state: "failed" });
    expect(store.latestCursor()).toBe(from);
    expect((await shown())[0]).toMatchObject({ state: "finished", outcome: null });
    await end({ state: "failed", outcome: "The build broke" });
    const ended = { state: "failed", outcome: "The build broke" };
    expect((await shown())[0]).toMatchObject({ ...ended, ended_at: "2026-01-05T12:05:00.000Z" });
    await end({ state: "finished" });
    expect((await shown())[0]).toMatchObject(ended);
  });

  test("for a message the person stopped is refused, and the work under way goes on", async () => {
    const { desk, store, asked, start, event, shown } = await timed();
    await start({ message: asked.id });
    const live = (await desk.post(asked, { step: "Looking" })).json() as Message;
    store.stop(asked.thread, live.id);
    const refused = await start({ message: asked.id, ref: "agent-2" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toBe("stopped");
    expect(store.message(asked.thread, live.id).run?.stop_seen).toBe(true);
    await event({ step: "Read a.ts" });
    expect(await shown()).toMatchObject([{ state: "running", steps: 1 }]);
    const other = await desk.say("Elsewhere");
    expect((await start({ message: other.id, ref: "agent-3" })).statusCode).toBe(400);
  });

  test("takes only plain lines within their limits, and a link that is https", async () => {
    const { start, event, end } = await timed();
    for (const bad of [
      { label: "" },
      { label: "x".repeat(121) },
      { label: "two\nlines" },
      { label: "turned \u202E around" },
      { kind: "two words" },
      { ref: "a\u200Bb" },
      { more: 1 },
    ]) {
      expect((await start(bad)).statusCode).toBe(400);
    }
    await start();
    for (const bad of [
      {},
      { step: "x".repeat(121) },
      { step: "Bash\u0007" },
      { state: "finished" },
      { link: "http://example.com" },
      { link: "javascript:alert(1)" },
      { seen: "ended" },
      { seen: "over", at: "2026-01-05T12:00:00.000Z" },
      { seen: "ended", at: "2026-01-05 12:00" },
      { state: "waiting", at: "2026-01-05T12:00:00.000Z" },
      { step: "Read a.ts", on: "the tests" },
    ]) {
      expect((await event(bad)).statusCode).toBe(400);
    }
    expect((await event({ link: "http://example.com" })).json().message).toContain("https");
    expect((await end({ state: "running" })).statusCode).toBe(400);
    expect((await end({ state: "failed", outcome: "a\tb" })).statusCode).toBe(400);
  });

  test("is the bot's alone to write", async () => {
    const { desk, asked } = await timed();
    for (const [url, body] of [
      [`threads/${asked.thread}/work`, { label: "Mine", ref: "a" }],
      ["work/event", { ref: "a", step: "Read a.ts" }],
      ["work/end", { ref: "a", state: "failed" }],
      ["work/session", { session: "s", at: "2026-01-05T12:00:00.000Z", alive: [] }],
    ] as const) {
      expect((await desk.person("POST", `/api/bot/${url}`, body)).statusCode).toBe(403);
    }
    expect((await desk.person("GET", "/api/bot/work")).statusCode).toBe(403);
  });
});

test("work moves no thread, makes none unread, wakes no loop and is never pushed", async () => {
  const { desk, store, asked, start, event, end, summary } = await timed();
  await desk.person("PUT", "/api/push", {
    endpoint: "https://fcm.googleapis.com/fcm/send/a",
    keys: { p256dh: "x".repeat(20), auth: "y".repeat(20) },
  });
  await desk.say("Something newer");
  const order = store.threads(PERSON).threads.map(({ id, cursor }) => [id, cursor]);
  const lines = (await desk.wakeLines()).length;
  await start({ message: asked.id });
  await event({ step: "Read a.ts" });
  await end({ state: "finished", outcome: "Done" });
  expect(store.threads(PERSON).threads.map(({ id, cursor }) => [id, cursor])).toEqual(order);
  expect((await summary()).unread).toBe(0);
  expect(await desk.wakeLines()).toHaveLength(lines);
  expect(desk.pushed).toEqual([]);
});

test("the thread list counts the open work of a thread, and what ended not at all", async () => {
  const { start, event, end, summary, pass } = await timed();
  expect((await summary()).work).toBeNull();
  await start();
  pass(1);
  await start({ ref: "agent-2" });
  const first = { open: 2, running: 2, last_at: "2026-01-05T12:01:00.000Z" };
  expect((await summary()).work).toEqual(first);
  pass(1);
  await event({ ref: "agent-2", state: "waiting" });
  const second = { open: 2, running: 1, last_at: "2026-01-05T12:00:00.000Z" };
  expect((await summary()).work).toEqual(second);
  await end({ state: "finished" });
  expect((await summary()).work).toEqual({ open: 1, running: 0, last_at: null });
  await end({ ref: "agent-2", state: "stopped" });
  expect((await summary()).work).toBeNull();
});

describe("what is open in a thread", () => {
  const ASK = { kind: "ask", text: "Which one?", why: "Both would do." };

  test("is listed by kind, whatever card shows it", async () => {
    const { desk, store, asked, start, event, end, open, pass } = await timed();
    expect(await open()).toEqual({ count: 0, open: {}, later: [] });
    await start({ message: asked.id });
    await start({ ref: "agent-2", label: "Reviewer", message: asked.id });
    await event({ ref: "agent-2", state: "waiting" });
    const posted = (
      await desk.post(asked, {
        text: "Two things.",
        cards: [
          { kind: "link", title: "Plan", url: "https://example.com/plan" },
          { kind: "pr", title: "Viewers", url: "https://example.com/pull/14" },
          ASK,
        ],
      })
    ).json() as Message;
    const action = { id: "1", line: "Deploy it to staging" };
    const { request } = store.requestApproval(
      asked.thread,
      { answers: asked.id },
      { why: "It is ready.", ends: "2026-01-06T12:00:00.000Z", actions: [action] },
    );

    const all = await open();
    expect(all.count).toBe(4);
    expect(Object.keys(all.open).toSorted()).toEqual(["approval", "ask", "work"]);
    expect(all.open.work).toMatchObject([
      { message: asked.id, card: { kind: "work", work: { state: "running" } } },
      { message: asked.id, card: { kind: "work", work: { state: "waiting" } } },
    ]);
    expect(all.open.ask).toMatchObject([{ message: posted.id, card: { ask: { text: ASK.text } } }]);
    expect(all.open.approval).toMatchObject([
      { message: request.message, card: { request: { id: request.id, answer: null } } },
    ]);

    // Ended work, an ask that was answered, and a request past its end are not open. Writing in the
    // thread answers no ask.
    await end({ state: "finished" });
    await end({ ref: "agent-2", state: "failed" });
    await desk.say("The first one", asked.thread);
    expect(Object.keys((await open()).open).toSorted()).toEqual(["approval", "ask"]);
    const card = posted.cards.at(-1);
    if (card?.kind !== "ask") throw new Error("There is no ask.");
    await desk.person("POST", `/api/asks/${card.ask.id}/answer`, { chosen: [], words: "A" });
    expect(Object.keys((await open()).open)).toEqual(["approval"]);
    pass(24 * 60);
    expect(await open()).toEqual({ count: 0, open: {}, later: [] });
  });

  test("holds an approval request until the person answers it", async () => {
    const { store, asked, open } = await timed();
    const action = { id: "1", line: "Deploy it to staging" };
    const { request } = store.requestApproval(
      asked.thread,
      { answers: asked.id },
      { why: "It is ready.", ends: "2026-01-06T12:00:00.000Z", actions: [action] },
    );
    expect((await open()).count).toBe(1);
    store.logApproval("decided", {
      id: request.id,
      type: "request",
      thread: asked.thread,
      message: request.message,
      why: request.why,
      asked_at: request.asked_at,
      ends: request.ends,
      decided_at: "2026-01-05T12:00:00.000Z",
      decided_by: PERSON,
      actions: [{ ...action, decision: "declined" }],
    });
    expect((await open()).count).toBe(0);
  });

  test("is the person's to read, of a thread that is there", async () => {
    const { desk, asked } = await timed();
    expect((await desk.bot("GET", `/api/threads/${asked.thread}/open`)).statusCode).toBe(403);
    expect((await desk.person("GET", `/api/threads/${"a".repeat(20)}/open`)).statusCode).toBe(404);
  });
});

describe("the feed", () => {
  test("hears of one work about once a second, and of its last event in the end", async () => {
    const { store, asked, start, event, shown, types } = await timed();
    await start();
    const from = store.latestCursor();
    for (let i = 1; i <= 30; i++) await event({ step: `Read ${i}.ts` });
    expect(types(from)).toEqual(["work.stepped"]);
    expect(await shown()).toMatchObject([{ steps: 30, step: "Read 30.ts" }]);
    const first = store.latestCursor();
    await Bun.sleep(1200);
    // The second takes the place of the first, which had nothing more to say.
    expect(store.latestCursor()).toBe(first + 1);
    expect(store.changesAfter(from)).toEqual([
      {
        cursor: first + 1,
        type: "work.stepped",
        subjects: { thread: asked.thread, message: asked.id },
        at: "2026-01-05T12:00:00.000Z",
      },
    ]);
    await Bun.sleep(1200);
    expect(store.latestCursor()).toBe(first + 1);
  });

  test("a held step does not hide that the work waits, and an end is told at once and last", async () => {
    const { store, start, event, end, types } = await timed();
    await start();
    await event({ step: "Read a.ts" });
    const from = store.latestCursor();
    await event({ state: "waiting" });
    await event({ state: "waiting" });
    await Bun.sleep(1200);
    expect(types(from)).toEqual(["work.changed"]);
    const before = store.latestCursor();
    await event({ step: "Read b.ts" });
    await end({ state: "finished" });
    expect(types(before)).toEqual(["work.changed"]);
    await Bun.sleep(1200);
    expect(types(before)).toEqual(["work.changed"]);
  });

  test("what is held when the server stops is told first", async () => {
    const config = testConfig();
    const desk = await TestDesk.start(config);
    const { store, work } = desk.app;
    const { thread } = startedByBot(store, "Report", { text: "Hello." });
    store.startWork(thread, { label: "Review", ref: "a" });
    work.event({ ref: "a", step: "Read a.ts" });
    const told = store.latestCursor();
    work.event({ ref: "a", step: "Read b.ts" });
    await desk.app.close();
    const after = new Store(config.dataDir);
    expect(after.latestCursor()).toBe(told + 1);
    after.close();
  });

  test("a long run of steps pushes no other change out of the log", () => {
    const dir = join(tempDir(), "data");
    const before = new Store(dir);
    const { thread } = startedByBot(before, "Report", { text: "Hello." });
    const from = before.latestCursor() - 1;
    const { work } = before.startWork(thread, { label: "Review", ref: "a" });
    before.announceWork(work, "work.stepped");
    before.close();
    // As if thousands of steps had been announced since.
    const raw = new Database(join(dir, DB_FILE));
    raw.run("UPDATE sqlite_sequence SET seq = 9998 WHERE name = 'changes'");
    raw.close();
    const store = new Store(dir);
    try {
      for (let i = 0; i < 4; i++) store.announceWork(work, "work.stepped");
      expect(store.latestCursor()).toBe(10_002);
      expect(store.changesAfter(from)?.map((change) => change.type)).toEqual([
        "message.created",
        "work.changed",
        "work.stepped",
      ]);
    } finally {
      store.close();
    }
  });
});

test("work that was silent for a day is stopped, and says since when", async () => {
  const { work, start, event, shown, pass } = await timed();
  await start();
  await start({ ref: "agent-2", label: "Reviewer" });
  await event({ ref: "agent-2", state: "waiting" });
  pass(23 * 60);
  await event({ step: "Read a.ts" });
  pass(61);
  work.endSilent();
  const [busy, silent] = await shown();
  expect(busy?.state).toBe("running");
  expect(silent).toMatchObject({ state: "stopped", ended_at: "2026-01-06T12:01:00.000Z" });
  expect(silent?.outcome).toMatch(/^no word from it since Jan \d+, \d+:\d\d [ap]m \S+$/);
  pass(22 * 60);
  work.endSilent();
  expect((await shown())[0]?.state).toBe("running");
});

test("a start ends what was silent while the server was down", async () => {
  const config = testConfig();
  const then = await TestDesk.start(config, () => new Date("2026-01-05T12:00:00Z"));
  const { store } = then.app;
  const { thread } = startedByBot(store, "Report", { text: "Hello." });
  store.startWork(thread, { label: "Review", ref: "a" });
  await then.app.close();
  const now = await TestDesk.start(config, () => new Date("2026-01-07T12:00:00Z"));
  expect(worksIn(now.app.store.messages(thread))).toMatchObject([{ state: "stopped" }]);
});

test("a backup holds the work, and a restore brings it back", async () => {
  const { desk, store, asked, start, event, shown } = await timed();
  await start({ message: asked.id });
  await event({ step: "Read a.ts" });
  const before = await shown();
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to);
  try {
    expect(worksIn(restored.messages(asked.thread))).toEqual(before);
    expect(restored.openWork()).toEqual(store.openWork());
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there was work moves up in place", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.slice(0, 6);
  for (const sql of before) old.run(sql);
  old.run(`PRAGMA user_version = ${before.length}`);
  const [thread, message] = ["a".repeat(20), "b".repeat(20)];
  const at = "2026-01-05T12:00:00.000Z";
  old.run("INSERT INTO threads VALUES (?, 'Old', ?, ?, 1)", [thread, at, at]);
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'person', 'Kept', ?)",
    [message, thread, at],
  );
  old.run("INSERT INTO changes (type, thread_id, at) VALUES ('thread.created', ?, ?)", [
    thread,
    at,
  ]);
  old.close();
  const store = new Store(dir);
  try {
    expect(store.message(thread, message)).toMatchObject({ text: "Kept", cards: [] });
    expect(store.changesAfter(0)).toMatchObject([{ type: "thread.created" }]);
    expect(store.thread(thread, PERSON).work).toBeNull();
    store.startWork(thread, { label: "Review", ref: "a" });
    expect(worksIn(store.messages(thread))).toMatchObject([{ message, label: "Review" }]);
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
