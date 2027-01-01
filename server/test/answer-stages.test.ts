import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "../src/api.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { asks, deskIn } from "./apart.ts";
import { PERSON, TestDesk, tempDir } from "./helpers.ts";

/*
 * The stages of an answer on a card. They are those of a message, and each answer has its own.
 */

const TIME = 20_000;

/** A request in a chat, on a Desk whose time stands still until it is told to move on. */
async function asked(actions = asks(2)) {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const it = await deskIn("plain", { now: () => new Date(now) });
  const { request, message } = await it.ask(actions);
  const { store } = it.app;
  const { thread, message: card } = request;
  return {
    ...it,
    store,
    request,
    thread,
    card,
    message,
    pass: (minutes: number) => {
      now += minutes * 60_000;
    },
    stage: (id = request.id) => store.approvalRequest(id).answer?.stage,
    pending: () => store.thread(thread, PERSON).pending,
    mark: async (stage: string) =>
      (await it.desk.bot("POST", "/api/bot/stages", { stage, messages: [request.id] })).json(),
    post: (body: object) => it.desk.bot("POST", `/api/bot/threads/${thread}/messages`, body),
  };
}

test(
  "an answer has the stages of a message, by the same calls, from when it was given",
  async () => {
    const it = await asked();
    // A card that was not answered has no stage to move.
    expect(await it.mark("delivered")).toEqual({ moved: 0 });
    expect(it.pending()).toBeNull();

    it.pass(10);
    await it.answer(it.request, [true, false]);
    const at = "2026-01-05T12:10:00.000Z";
    expect(it.stage()).toEqual({ name: "sent", at });
    expect(it.pending()).toEqual({ stage: "sent", created_at: at, at_stage: 1, count: 1 });
    it.pass(1);
    expect(await it.mark("delivered")).toEqual({ moved: 1 });
    expect(it.stage()).toEqual({ name: "delivered", at: "2026-01-05T12:11:00.000Z" });
    expect(await it.mark("reading")).toEqual({ moved: 1 });
    expect(await it.mark("reading")).toEqual({ moved: 0 });
    expect(await it.mark("delivered")).toEqual({ moved: 0 });
    expect(it.pending()).toMatchObject({ stage: "reading" });
  },
  TIME,
);

test(
  "an answer delivered while the bot is busy waits, and a no has stages too",
  async () => {
    const it = await asked();
    it.store.setPresence({ state: "working", text: "Checking the backups" });
    await it.answer(it.request, [false, false]);
    await it.mark("delivered");
    expect(it.stage()?.name).toBe("waiting");
  },
  TIME,
);

test(
  "its stages move no chat, make none unread and are never pushed",
  async () => {
    const it = await asked();
    const other = await it.ask();
    it.store.markRead(PERSON, it.thread, it.store.latestCursor());
    const before = it.store.threads(PERSON);
    const pushed = it.desk.pushed.length;
    await it.answer(it.request, [true, true]);
    const from = it.store.latestCursor();
    await it.mark("delivered");
    await it.mark("reading");
    expect(it.store.changesAfter(from)).toMatchObject([
      { type: "message.changed", subjects: { thread: it.thread, message: it.card } },
      { type: "message.changed", subjects: { thread: it.thread, message: it.card } },
    ]);
    const after = it.store.threads(PERSON);
    expect(after.threads.map(({ id }) => id)).toEqual([other.message.thread, it.thread]);
    expect(after.unread).toBe(before.unread);
    expect(it.desk.pushed).toHaveLength(pushed);
  },
  TIME,
);

test(
  "the first step that names the card answers it, and a stop holds for it",
  async () => {
    const it = await asked();
    const early = await it.post({ answers: it.card, step: "Deploying" });
    expect(early.json().message).toContain("not a message from the person");
    await it.answer(it.request, [true, true]);
    // What the request did was asked before, and a post about it does not answer the card.
    await it.post({ answers: it.message.id, text: "One more thing on that." });
    expect(it.pending()).toMatchObject({ stage: "sent", count: 1 });

    const from = it.store.latestCursor();
    const live = (await it.post({ answers: it.card, step: "Deploying" })).json();
    expect(live.answers).toEqual([it.card]);
    expect(it.stage()).toBeNull();
    // The card is asked for again, so its line goes.
    expect(it.store.changesAfter(from)?.map(({ subjects }) => subjects.message)).toEqual([
      it.card,
      live.id,
    ]);
    expect(await it.mark("reading")).toEqual({ moved: 0 });
    expect(it.stage()).toBeNull();
    expect(it.pending()).toBeNull();
    it.store.stop(it.thread, live.id);
    expect((await it.post({ answers: it.card, text: "Live." })).json().error).toBe("stopped");
    const next = await it.person("POST", `/api/threads/${it.thread}/messages`, {
      text: "Tomorrow, please",
      key: crypto.randomUUID(),
    });
    expect(next.statusCode).toBe(201);
    expect((await it.post({ answers: next.json().id, text: "All right." })).statusCode).toBe(201);
  },
  TIME,
);

test(
  "the chat list goes by when each was sent, whatever the age of the card",
  async () => {
    const it = await asked();
    const write = async (text: string) => {
      const key = crypto.randomUUID();
      const url = `/api/threads/${it.thread}/messages`;
      return (await it.person("POST", url, { text, key })).json().id as string;
    };
    it.pass(1);
    const before = await write("Is it slow?");
    it.pass(1);
    await it.answer(it.request, [true, true]);
    expect(it.pending()).toMatchObject({ stage: "sent", count: 2 });
    // The card is above that message, and its answer is newer.
    await it.post({ answers: before, text: "No." });
    expect(it.pending()).toMatchObject({ stage: "sent", count: 1 });
    it.pass(1);
    const later = await write("And the archive?");
    await it.mark("reading");
    expect(it.pending()).toMatchObject({ stage: "sent", at_stage: 1, count: 2 });
    await it.post({ answers: later, text: "It stays." });
    expect(it.pending()).toBeNull();
  },
  TIME,
);

test(
  "a claim shows that the answer was read, and a withdrawal and the end of a standing one say nothing",
  async () => {
    const it = await asked();
    await it.answer(it.request, [{}, true]);
    await it.mark("delivered");
    await it.person("POST", `/api/approvals/${it.request.id}/withdraw`, { action: "2" });
    const standing = it.store.approvalRequest(it.request.id).answer?.actions[1]?.standing;
    await it.person("POST", `/api/approvals/standing/${standing}/end`);
    expect(it.stage()?.name).toBe("delivered");

    const { request } = await it.ask(asks(1));
    await it.answer(request, [true]);
    expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({ ok: true });
    expect(it.stage(request.id)?.name).toBe("reading");
  },
  TIME,
);

test(
  "in a chat the bot started, a post names the card once it is answered",
  async () => {
    const { desk, answer, app } = await deskIn("plain");
    const { thread } = app.store.startFromBot("The map", { text: "It is ready." });
    const request = (
      await desk.bot("POST", `/api/bot/threads/${thread}/approvals`, {
        why: "It is merged.",
        actions: asks(1),
      })
    ).json();
    const post = (body: object) => desk.bot("POST", `/api/bot/threads/${thread}/messages`, body);
    expect((await post({ text: "It waits for you." })).statusCode).toBe(201);
    await answer(request, [true]);
    expect((await post({ text: "Live." })).json().error).toBe("answers_required");
    expect((await post({ answers: request.message, text: "Live." })).statusCode).toBe(201);
  },
  TIME,
);

/** A message with several asks. */
async function asking(count: number) {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  const said = await desk.say("Plan the trip");
  const cards = Array.from({ length: count }, (_, i) => ({
    kind: "ask",
    text: `Question ${i + 1}`,
    why: "It is open.",
  }));
  const card = (await desk.post(said, { cards, text: "Some things." })).json() as Message;
  const ids = card.cards.map((one) => (one.kind === "ask" ? one.ask.id : ""));
  return {
    desk,
    store,
    card,
    ids,
    answer: (n: number) =>
      desk.person("POST", `/api/asks/${ids[n]}/answer`, { chosen: [], words: "Yes" }),
    read: (n: number) => store.markStage([ids[n] ?? ""], "reading"),
    stages: () =>
      store
        .message(card.thread, card.id)
        .cards.map((one) => one.kind === "ask" && (one.ask.answer?.stage?.name ?? null)),
    pending: () => store.thread(card.thread, PERSON).pending,
  };
}

test("each answer on one message has its own stages, and a post is about those that were read", async () => {
  const { desk, card, answer, read, stages, pending, store, ids } = await asking(3);
  await answer(0);
  await answer(1);
  expect(read(0)).toBe(1);
  expect(stages()).toEqual(["reading", "sent", null]);
  expect(pending()).toMatchObject({ stage: "sent", at_stage: 1, count: 2 });
  await desk.post(card, { step: "Booking" });
  expect(stages()).toEqual([null, "sent", null]);
  // The next step of the same work says nothing of an answer the bot has not read.
  await answer(2);
  await desk.post(card, { step: "Paying" });
  expect(stages()).toEqual([null, "sent", "sent"]);
  expect(store.markStage([ids[1] ?? "", ids[2] ?? ""], "delivered")).toBe(2);
  read(1);
  read(2);
  await desk.post(card, { text: "Booked, and the rest is noted." });
  expect(stages()).toEqual([null, null, null]);
  expect(pending()).toBeNull();
});

test("a post about answers whose marks were lost is about all of them", async () => {
  const { desk, card, answer, stages } = await asking(2);
  await answer(0);
  await answer(1);
  await desk.post(card, { text: "Noted." });
  expect(stages()).toEqual([null, null]);
});

test("a stop holds for the answers it was about, and not for one on the card beside them", async () => {
  const { desk, card, store, answer, read, stages } = await asking(2);
  await answer(0);
  read(0);
  const live = (await desk.post(card, { step: "Booking" })).json() as Message;
  store.stop(card.thread, live.id);
  expect((await desk.post(card, { text: "Booked." })).json().error).toBe("stopped");
  await answer(1);
  // One the bot has not read is no way around the stop.
  expect((await desk.post(card, { text: "Booked." })).json().error).toBe("stopped");
  read(1);
  expect((await desk.post(card, { text: "The other one is noted." })).statusCode).toBe(201);
  expect(stages()).toEqual([null, null]);
});

test("an answer from before its stages were kept has none, and can be named", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE card_answers"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const [thread, answered, open, asked] = ["a", "b", "c", "d"].map((letter) =>
    letter.repeat(20),
  ) as [string, string, string, string];
  const at = "2026-01-05T12:00:00.000Z";
  old.run("INSERT INTO threads VALUES (?, 'Old', ?, ?, 1)", [thread, at, at]);
  for (const id of [answered, open, asked]) {
    old.run(
      "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'bot', 'May I?', ?)",
      [id, thread, at],
    );
  }
  for (const [id, when] of [
    [answered, at],
    [open, null],
  ] as const) {
    old.run("INSERT INTO approval_requests VALUES (?, ?, ?, '{}', ?, ?)", [
      id,
      thread,
      id,
      at,
      when,
    ]);
  }
  old.run("INSERT INTO asks VALUES (?, ?, ?, '{}', ?, NULL, NULL)", [asked, thread, asked, at]);
  old.run("INSERT INTO ask_answers VALUES (?, ?, ?, '[]', 'Yes', NULL)", [asked, at, PERSON]);
  old.close();
  const store = new Store(dir);
  try {
    expect(store.markStage([answered, open, asked], "reading")).toBe(0);
    expect(store.thread(thread, PERSON).pending).toBeNull();
    expect(() => store.postFromBot(thread, { answers: open, text: "Done" })).toThrow();
    for (const id of [answered, asked]) {
      expect(store.postFromBot(thread, { answers: id, text: "Done" }).answers).toEqual([id]);
    }
    expect(store.answeredAsks(at)[0]?.ask.answer?.stage).toBeNull();
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
