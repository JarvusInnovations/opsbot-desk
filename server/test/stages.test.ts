import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Me, Message, ThreadList } from "../src/api.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, startedByBot, tempDir, testConfig } from "./helpers.ts";

/** A Desk whose time stands still until it is told to move on. */
async function timed() {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const { store } = desk.app;
  return {
    desk,
    store,
    pass: (minutes: number) => {
      now += minutes * 60_000;
    },
    stage: (message: Message) => store.message(message.thread, message.id).stage,
    types: (from: number) => store.changesAfter(from)?.map((change) => change.type),
  };
}

describe("steps that no answer follows", () => {
  const run = (desk: TestDesk, { thread, id }: Message) =>
    desk.app.store.message(thread, id).run?.state;
  const step = async (desk: TestDesk, asked: Message, words = "Looking") =>
    (await desk.post(asked, { step: words })).json() as Message;

  test("end when the bot stops working, and not while it says that it works", async () => {
    const { desk, store, pass } = await timed();
    store.setPresence({ state: "working" });
    const asked = await desk.say("Which train?");
    const live = await step(desk, asked);
    pass(1);
    store.setPresence({ state: "working", text: "Reading timetables" });
    expect(run(desk, live)).toBe("live");
    const from = store.latestCursor();
    store.setPresence({ state: "idle" });
    expect(store.message(asked.thread, live.id)).toMatchObject({
      run: { state: "done", ended_at: "2026-01-05T12:01:00.000Z" },
      landed: null,
    });
    expect(store.changesAfter(from)).toMatchObject([
      { type: "message.changed", subjects: { thread: asked.thread, message: live.id } },
      { type: "presence.changed" },
    ]);
    // It is no answer, so it is nothing to read.
    expect(store.thread(asked.thread, PERSON).unread).toBe(0);
    // A later step begins anew, and can be stopped.
    const next = await step(desk, asked, "Booking");
    expect(next.id).not.toBe(live.id);
    expect(next.run?.steps).toMatchObject([{ text: "Booking" }]);
    expect(store.stop(asked.thread, next.id).run?.state).toBe("stopped");
  });

  test("end when other work begins after a silence", async () => {
    const { desk, store, pass } = await timed();
    store.setPresence({ state: "working" });
    const live = await step(desk, await desk.say("Which train?"));
    pass(60);
    store.setPresence({ state: "working" });
    expect(run(desk, live)).toBe("done");
  });

  test("end when the bot posts anything later in the thread, and only there", async () => {
    const { desk } = await timed();
    const [one, elsewhere] = [await desk.say("Which train?"), await desk.say("Which hut?")];
    const [live, other] = [await step(desk, one), await step(desk, elsewhere)];
    const two = await desk.say("And the bus?", one.thread);
    const next = await step(desk, two);
    expect([live, next, other].map((message) => run(desk, message))).toEqual([
      "done",
      "live",
      "live",
    ]);
    await desk.post(one, { text: "The night train." });
    expect(run(desk, next)).toBe("done");
  });
});

describe("the stages of a message", () => {
  test("go forward only, each with its time, in every read of the message", async () => {
    const { desk, pass, stage } = await timed();
    const asked = await desk.say("Which train?");
    expect(asked.stage).toEqual({ name: "sent", at: "2026-01-05T12:00:00.000Z" });
    const mark = (name: string) =>
      desk.bot("POST", "/api/bot/stages", { stage: name, messages: [asked.id] });
    pass(1);
    expect((await mark("delivered")).json()).toEqual({ moved: 1 });
    expect(stage(asked)).toEqual({ name: "delivered", at: "2026-01-05T12:01:00.000Z" });
    pass(1);
    await mark("reading");
    pass(1);
    expect((await mark("reading")).json()).toEqual({ moved: 0 });
    expect((await mark("delivered")).json()).toEqual({ moved: 0 });
    const page = await desk.person("GET", `/api/threads/${asked.thread}/messages`);
    expect(page.json().messages[0].stage).toEqual({
      name: "reading",
      at: "2026-01-05T12:02:00.000Z",
    });
  });

  test("a message delivered while the bot is busy or asleep waits", async () => {
    const { desk, store, pass, stage } = await timed();
    const delivered = async () => {
      const asked = await desk.say("Now?");
      store.markStage([asked.id], "delivered");
      return stage(asked)?.name;
    };
    expect(await delivered()).toBe("delivered");
    store.setPresence({ state: "idle" });
    expect(await delivered()).toBe("delivered");
    store.setPresence({ state: "working" });
    expect(await delivered()).toBe("waiting");
    store.setPresence({ state: "asleep" });
    expect(await delivered()).toBe("waiting");
    pass(61);
    expect(await delivered()).toBe("delivered");
  });

  test("a post shows that the bot has read what it answers", async () => {
    const { desk, store, stage } = await timed();
    const asked = await desk.say("Which train?");
    await desk.post(asked, { step: "Reading the timetable" });
    expect(stage(asked)?.name).toBe("reading");
    const other = await desk.say("And back?");
    startedByBot(store, "The way back", { answers: other.id, text: "At nine." });
    expect(stage(other)?.name).toBe("reading");
    expect(store.messages(asked.thread).messages.at(-1)?.stage).toBeNull();
  });

  test("a change is announced once, without moving the thread or making it unread", async () => {
    const { desk, store, types } = await timed();
    const asked = await desk.say("Which train?");
    await desk.say("Something newer");
    const before = store.threads(PERSON);
    const from = store.latestCursor();
    const answer = await desk.post(asked, { step: "Looking" });
    expect(answer.statusCode).toBe(201);
    const listed = store.latestCursor();
    store.markStage([asked.id, answer.json().id, "0".repeat(20)], "reading");
    expect(store.latestCursor()).toBe(listed);
    expect(types(from)).toEqual(["message.created", "message.changed"]);

    const newer = before.threads[0]?.id ?? "";
    const [message] = store.messages(newer).messages;
    const order = store.threads(PERSON).threads.map((thread) => thread.id);
    store.markStage([message?.id ?? ""], "delivered");
    expect(store.threads(PERSON)).toMatchObject({ unread: 0 });
    expect(store.threads(PERSON).threads.map((thread) => thread.id)).toEqual(order);
  });

  test("the thread list carries the stage furthest behind, until the newest message is answered", async () => {
    const { desk, store, pass } = await timed();
    const first = await desk.say("Which train?");
    const pending = async () => {
      const { threads } = (await desk.person("GET", "/api/threads")).json() as ThreadList;
      return threads.find((thread) => thread.id === first.thread)?.pending;
    };
    const one = { created_at: first.created_at, at_stage: 1, count: 1 };
    expect(await pending()).toEqual({ stage: "sent", ...one });
    store.markStage([first.id], "reading");
    expect(await pending()).toEqual({ stage: "reading", ...one });
    pass(1);
    const second = await desk.say("And back?", first.thread);
    const behind = { created_at: second.created_at, at_stage: 1, count: 2 };
    expect(await pending()).toEqual({ stage: "sent", ...behind });
    store.markStage([second.id], "reading");
    expect(await pending()).toEqual({ stage: "reading", ...behind, at_stage: 2 });

    // The first step for the older one leaves the newer one in progress.
    await desk.post(first, { step: "Looking" });
    expect(await pending()).toEqual({ stage: "reading", ...behind, count: 1 });
    const live = (await desk.post(second, { step: "Looking" })).json() as Message;
    expect(await pending()).toBeNull();
    store.stop(first.thread, live.id);
    expect(await pending()).toBeNull();
    const again = await desk.say("And back, by day?", first.thread, { replaces: second.id });
    expect(await pending()).toMatchObject({ stage: "sent", count: 1 });
    await desk.post(again, { text: "At nine." });
    expect(await pending()).toBeNull();
  });

  test("a message that was passed over is not in progress once a newer one is answered", async () => {
    const { desk, store } = await timed();
    const first = await desk.say("Which train?");
    const second = await desk.say("The night one, I mean", first.thread);
    await desk.post(second, { text: "The 9:40 pm one." });
    expect(store.thread(first.thread, PERSON).pending).toBeNull();
    await desk.say("Thanks. And back?", first.thread);
    expect(store.thread(first.thread, PERSON).pending).toMatchObject({ stage: "sent", count: 1 });
    const { thread } = startedByBot(store, "Report", { text: "All is well." });
    expect(store.thread(thread, PERSON).pending).toBeNull();
  });

  test("only the bot may move a message on, or say what the bot is doing", async () => {
    const { desk } = await timed();
    const asked = await desk.say("Which train?");
    const stages = { stage: "reading", messages: [asked.id] };
    expect((await desk.person("POST", "/api/bot/stages", stages)).statusCode).toBe(403);
    expect((await desk.person("PUT", "/api/bot/presence", { state: "idle" })).statusCode).toBe(403);
    for (const bad of [{ stage: "sent", messages: [asked.id] }, { stage: "reading" }]) {
      expect((await desk.bot("POST", "/api/bot/stages", bad)).statusCode).toBe(400);
    }
  });
});

describe("presence", () => {
  test("is in what the page reads, and each change of it is announced without its words", async () => {
    const { desk, store, types } = await timed();
    const read = async () => ((await desk.person("GET", "/api/me")).json() as Me).presence;
    expect(await read()).toBeNull();
    const from = store.latestCursor();
    const put = (body: object) => desk.bot("PUT", "/api/bot/presence", body);
    expect((await put({ state: "working", text: " Checking\nthe backups " })).statusCode).toBe(200);
    expect(await read()).toEqual({
      state: "working",
      text: "Checking the backups",
      since: "2026-01-05T12:00:00.000Z",
      heard_at: "2026-01-05T12:00:00.000Z",
      stale_at: "2026-01-05T12:30:00.000Z",
    });
    await put({ state: "working" });
    expect(types(from)).toEqual(["presence.changed"]);
    expect(JSON.stringify(store.changesAfter(from))).not.toContain("backups");
    expect((await put({ state: "busy" })).statusCode).toBe(400);
    expect((await put({ state: "working", text: "x".repeat(121) })).statusCode).toBe(400);
  });

  test("the same state again keeps its start and its words, and another starts afresh", async () => {
    const { store, pass } = await timed();
    store.setPresence({ state: "working", text: "Checking the backups" });
    pass(10);
    expect(store.setPresence({ state: "working" })).toMatchObject({
      text: "Checking the backups",
      since: "2026-01-05T12:00:00.000Z",
      heard_at: "2026-01-05T12:10:00.000Z",
    });
    expect(store.setPresence({ state: "working", text: "" }).text).toBeNull();
    expect(store.setPresence({ state: "idle" })).toMatchObject({
      text: null,
      since: "2026-01-05T12:10:00.000Z",
    });
  });

  test("a watcher's repeat does not make a silent bot look alive, unless it is asleep", async () => {
    const { store, pass } = await timed();
    for (const state of ["working", "idle"] as const) {
      const { stale_at } = store.setPresence({ state });
      pass(20);
      expect(store.setPresence({ state, observed: true }).stale_at).toBe(stale_at);
    }
    const { stale_at } = store.setPresence({ state: "asleep", observed: true });
    pass(20);
    expect(store.setPresence({ state: "asleep", observed: true }).stale_at > stale_at).toBe(true);
  });

  test("a post is a sign of the bot, and work after a long silence is new work", async () => {
    const { desk, store, pass } = await timed();
    const asked = await desk.say("Which train?");
    store.setPresence({ state: "working", text: "Checking the backups" });
    pass(20);
    await desk.post(asked, { step: "Looking" });
    expect(store.presence()?.heard_at).toBe("2026-01-05T12:20:00.000Z");
    pass(60);
    expect(store.setPresence({ state: "working" })).toMatchObject({
      text: null,
      since: "2026-01-05T13:20:00.000Z",
    });
  });
});

test("a store from before stages were kept moves up in place, and its messages say nothing", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  old.run(MIGRATIONS[0] ?? "");
  old.run("PRAGMA user_version = 1");
  const [thread, message] = ["a".repeat(20), "b".repeat(20)];
  const at = "2026-01-05T12:00:00.000Z";
  old.run("INSERT INTO threads VALUES (?, 'Old', ?, ?, 1)", [thread, at, at]);
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'person', 'Kept', ?)",
    [message, thread, at],
  );
  old.run("INSERT INTO push_subscriptions VALUES ('https://push.example.com/a', ?, 'x', 'y', ?)", [
    PERSON,
    at,
  ]);
  const answer = "c".repeat(20);
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at, run, answers) VALUES (?, ?, 'bot', 'Yes', ?, 'stopped', ?)",
    [answer, thread, at, message],
  );
  old.close();
  const store = new Store(dir);
  try {
    expect(store.message(thread, message)).toMatchObject({ text: "Kept", stage: null });
    expect(store.presence()).toBeNull();
    expect(store.thread(thread, PERSON).pending).toBeNull();
    expect(store.pushSubscriptions(PERSON)).toHaveLength(1);
    expect(store.message(thread, answer).answers).toEqual([message]);
    expect(() => store.postFromBot(thread, { answers: message, text: "More" })).toThrow("stopped");
    expect(store.integrityProblems()).toEqual([]);
    expect(store.markStage([message], "reading")).toBe(1);
  } finally {
    store.close();
  }
});
