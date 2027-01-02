import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AllDone, Message, NeedsYou, OpenCards, ThreadSummary } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { asks, deskIn } from "./apart.ts";
import { PERSON, TestDesk, startedByBot, tempDir } from "./helpers.ts";

/* The bot says that all is done in a thread, and the person archives it or says Not yet. */

const TRIP = {
  kind: "done",
  summary: "The trip is booked.",
  did: ["The hut, for two nights", "Both trains"],
  left: ["A taxi from the station"],
};
const ASK = { kind: "ask", text: "Which weekend?", why: "The hut fills up." };
const OWED = { kind: "owed", what: "Book the train" };
const STEP = { kind: "step", title: "Sign it", why: "Only you can." };
const DECISIONS = {
  kind: "decisions",
  title: "The folder",
  why: "I file tonight.",
  items: [{ statement: "By month" }, { statement: "On paper" }],
};

const doneOn = ({ cards }: Message) => {
  const card = cards.find(({ kind }) => kind === "done");
  if (card?.kind !== "done") throw new Error("There is no such card.");
  return card.done;
};

/** A chat in which the bot can say so, and ways to look at what came of it. */
async function chat() {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  const said = await desk.say("Book the trip");
  return {
    desk,
    store,
    said,
    /** Posts the card, and returns the message with it. */
    say: async (card: object = TRIP) => {
      const reply = await desk.post(said, { cards: [card] });
      if (reply.statusCode !== 201) throw new Error(reply.body);
      return reply.json() as Message;
    },
    refused: async (body: object) => {
      const reply = await desk.post(said, { ...body });
      return [reply.statusCode, reply.json().error, reply.json().message];
    },
    now: (message: Message) => doneOn(store.message(said.thread, message.id)),
    summary: () => store.thread(said.thread, PERSON) as ThreadSummary,
    archive: () =>
      desk.person("PUT", `/api/threads/${said.thread}/archived`, { after: store.latestCursor() }),
    notYet: (id: string, body: object = {}) => desk.person("POST", `/api/done/${id}/not-yet`, body),
    withdraw: (id: string, body: object = {}) =>
      desk.bot("POST", `/api/bot/done/${id}/withdraw`, body),
    answered: async () =>
      (await desk.bot("GET", "/api/bot/done/answered?since=2020-01-01T00:00:00Z")).json()
        .answered as { done: AllDone; title: string; answers: string[] }[],
    types: (from: number) => store.changesAfter(from)?.map(({ type }) => type),
  };
}

describe("the card", () => {
  test("says what was done, marks the row, and needs nobody", async () => {
    const { desk, said, say, summary } = await chat();
    expect(summary().ready).toBe(false);
    const message = await say();
    expect(doneOn(message)).toEqual({
      id: expect.any(String),
      thread: said.thread,
      message: message.id,
      summary: TRIP.summary,
      did: TRIP.did,
      left: TRIP.left,
      said_at: expect.any(String),
      answer: null,
      withdrawn: null,
    });
    // As any message, it is unread. It is in no count of what is open.
    expect(summary()).toMatchObject({
      ready: true,
      unread: 1,
      needs: null,
      owed: null,
      last: { text: "All done: The trip is booked." },
    });
    const open = await desk.person("GET", `/api/threads/${said.thread}/open`);
    expect(open.json() as OpenCards).toEqual({ count: 0, open: {}, later: [] });
    const needs = (await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou;
    expect(needs.count).toBe(0);
    expect(desk.app.store.threadsForBot(5)[0]?.needs).toBe(0);
  });

  test("is pushed in its own words, once", async () => {
    const { desk, store, say } = await chat();
    store.addPushSubscription(PERSON, {
      endpoint: "https://push.example.com/a",
      p256dh: "x",
      auth: "y",
    });
    await say();
    await Bun.sleep(20);
    expect(desk.pushed.map(({ payload }) => payload.body)).toEqual([
      "All done: The trip is booked.",
    ]);
  });

  test.each<[string, object]>([
    ["no summary", { summary: undefined }],
    ["an empty one", { summary: " " }],
    ["a long one", { summary: "x".repeat(401) }],
    ["a hidden character", { summary: "All\u200B done" }],
    ["seven lines", { did: Array.from({ length: 7 }, () => "One") }],
    ["a long line", { did: ["x".repeat(141)] }],
    ["two lines in one", { did: ["one\ntwo"] }],
    ["a hidden character in what was left", { left: ["a\u202Eb"] }],
    ["four left out", { left: ["a", "b", "c", "d"] }],
    ["another field", { why: "So." }],
  ])("is refused with %s", async (_, change) => {
    const { refused } = await chat();
    expect((await refused({ cards: [{ ...TRIP, ...change }] }))[0]).toBe(400);
  });

  test("takes what is just short enough", async () => {
    const { say } = await chat();
    const line = "x".repeat(140);
    const message = await say({
      kind: "done",
      summary: "y".repeat(400),
      did: Array.from({ length: 6 }, () => line),
      left: [line, line, line],
    });
    expect(doneOn(message).did).toHaveLength(6);
  });
});

describe("it is refused while something is open", () => {
  test.each<[string, object, string]>([
    ["an ask", ASK, "1 thing that needs the person"],
    ["decisions", DECISIONS, "1 thing that needs the person"],
    ["a step", STEP, "1 thing that needs the person"],
    ["a promise", OWED, "1 thing you owe"],
  ])("%s", async (_, card, words) => {
    const { desk, said, store, refused } = await chat();
    await desk.post(said, { text: "One thing.", cards: [card] });
    const before = store.latestCursor();
    const [status, error, message] = await refused({ cards: [TRIP] });
    expect([status, error]).toEqual([409, "still_open"]);
    expect(message).toBe(`This thread has ${words}. Nothing was posted.`);
    expect(store.latestCursor()).toBe(before);
    expect(store.messages(said.thread).messages).toHaveLength(2);
  });

  test("a worker, until it ends", async () => {
    const { said, store, say, refused } = await chat();
    store.startWork(said.thread, { ref: "a", label: "Builder" });
    expect((await refused({ cards: [TRIP] }))[2]).toContain("1 worker at it");
    store.endWork("a", "finished", "Done");
    await say();
  });

  test("an approval request, until it is answered", async () => {
    const { ask, answer, desk } = await deskIn("plain");
    const { request, message } = await ask(asks(1));
    const refused = await desk.post(message, { cards: [TRIP] });
    expect([refused.statusCode, refused.json().error]).toEqual([409, "still_open"]);
    await answer(request, [true]);
    expect((await desk.post(message, { cards: [TRIP] })).statusCode).toBe(201);
  }, 20_000);

  test("something on the same post, which is refused whole", async () => {
    const { said, store, refused } = await chat();
    expect((await refused({ text: "Two.", cards: [TRIP, ASK] }))[1]).toBe("still_open");
    expect((await refused({ text: "Two.", cards: [OWED, TRIP] }))[1]).toBe("still_open");
    expect(store.messages(said.thread).messages).toHaveLength(1);
    expect(store.thread(said.thread, PERSON).ready).toBe(false);
  });

  test("and not when the same post settles the last of it", async () => {
    const { desk, said, summary } = await chat();
    const promised = (await desk.post(said, { text: "I will.", cards: [OWED] })).json() as Message;
    const [card] = promised.cards;
    const owed = card?.kind === "owed" ? card.owed.id : "";
    const reply = await desk.post(said, { text: "Here.", settles: [owed], cards: [TRIP] });
    expect(reply.statusCode).toBe(201);
    expect(summary()).toMatchObject({ ready: true, owed: null });
  });

  test("a thread has one at a time", async () => {
    const { say, refused, withdraw } = await chat();
    const first = doneOn(await say());
    const [status, error, message] = await refused({ cards: [TRIP] });
    expect([status, error]).toEqual([409, "already_open"]);
    expect(message).toContain(first.id);
    await withdraw(first.id);
    await say();
  });
});

describe("archiving answers it", () => {
  test("by the person, and the bot only hears of it", async () => {
    const { desk, store, said, say, now, archive, answered, types, summary } = await chat();
    const message = await say();
    await desk.wakeLines();
    const from = store.latestCursor();
    expect((await archive()).json()).toMatchObject({ ready: false, archived: { by: "person" } });
    expect(now(message).answer).toEqual({
      answer: "archived",
      at: expect.any(String),
      by: "person",
      words: null,
      stage: null,
    });
    expect(types(from)).toEqual([
      "thread.read",
      "thread.archived",
      "message.changed",
      "done.answered",
    ]);
    expect(await answered()).toMatchObject([
      { done: { id: now(message).id }, title: "Book the trip", answers: [message.id] },
    ]);
    // It wakes nothing: the one line is of the person's message.
    expect(await desk.wakeLines()).toHaveLength(1);
    expect(summary().archived).not.toBeNull();

    // Moved back, it stays as it was answered.
    await desk.person("DELETE", `/api/threads/${said.thread}/archived`);
    expect(now(message).answer?.answer).toBe("archived");
    expect(summary()).toMatchObject({ ready: false, pending: null });
  });

  test("by the bot, which is no item", async () => {
    const { desk, said, say, now, answered } = await chat();
    const message = await say();
    const reply = await desk.bot("PUT", `/api/bot/threads/${said.thread}/archived`, {});
    expect(reply.statusCode).toBe(200);
    expect(now(message).answer).toMatchObject({ answer: "archived", by: "bot" });
    expect(await answered()).toEqual([]);
  });

  test("and nothing else can after that", async () => {
    const { say, archive, notYet, withdraw } = await chat();
    const { id } = doneOn(await say());
    await archive();
    for (const reply of [await notYet(id), await withdraw(id)]) {
      expect([reply.statusCode, reply.json().error]).toEqual([409, "already_answered"]);
    }
  });
});

describe("not yet", () => {
  test("keeps the thread, and reaches the bot with the words and stages", async () => {
    const { desk, store, said, say, now, notYet, answered, types, summary } = await chat();
    const message = await say();
    const { id } = doneOn(message);
    const from = store.latestCursor();
    const reply = await notYet(id, { words: " The seats are missing \n" });
    expect(reply.json()).toMatchObject({
      id,
      answer: { answer: "not_yet", by: "person", words: "The seats are missing" },
      withdrawn: null,
    });
    expect(types(from)).toEqual(["message.changed", "done.answered"]);
    expect(summary()).toMatchObject({ ready: false, archived: null, needs: null });
    expect(await answered()).toMatchObject([{ done: { id }, answers: [message.id] }]);
    const line = (await desk.wakeLines()).map((text) => JSON.parse(text)).at(-1);
    expect(line).toEqual({
      at: now(message).answer?.at,
      thread: said.thread,
      message: message.id,
      done: id,
    });
    expect(now(message).answer?.stage?.name).toBe("sent");
    store.markStage([id], "reading");
    expect(now(message).answer?.stage?.name).toBe("reading");
    await desk.bot("POST", `/api/bot/threads/${said.thread}/messages`, {
      answers: message.id,
      text: "I book them now.",
    });
    expect(now(message).answer?.stage).toBeNull();
    expect((await notYet(id)).json().error).toBe("already_answered");
  });

  test("needs no words, and a new card can follow", async () => {
    const { say, now, notYet } = await chat();
    const message = await say();
    expect((await notYet(doneOn(message).id)).statusCode).toBe(200);
    expect(now(message).answer?.words).toBeNull();
    await say();
  });

  test("each side has its own routes, and only for what is there", async () => {
    const { desk, say, notYet, withdraw } = await chat();
    const { id } = doneOn(await say());
    expect((await desk.bot("POST", `/api/done/${id}/not-yet`, {})).statusCode).toBe(403);
    expect((await desk.person("POST", `/api/bot/done/${id}/withdraw`, {})).statusCode).toBe(403);
    expect((await notYet("0".repeat(20))).statusCode).toBe(404);
    expect((await withdraw("0".repeat(20))).statusCode).toBe(404);
    expect((await notYet(id, { words: "x".repeat(2001) })).statusCode).toBe(400);
  });
});

describe("it is withdrawn", () => {
  const NEW = { at: expect.any(String), reason: "something new came up" };

  test("by the bot, with a reason, and again without effect", async () => {
    const { store, say, now, withdraw, notYet, types } = await chat();
    const message = await say();
    const { id } = doneOn(message);
    expect((await withdraw(id, { reason: "One is missing" })).json().withdrawn).toEqual({
      at: expect.any(String),
      reason: "One is missing",
    });
    const from = store.latestCursor();
    await withdraw(id, { reason: "Another" });
    expect(types(from)).toEqual([]);
    expect(now(message).withdrawn?.reason).toBe("One is missing");
    expect((await notYet(id)).json().error).toBe("withdrawn");
  });

  test("when the person writes, in the same step", async () => {
    const { desk, store, said, say, now, summary, types } = await chat();
    const message = await say();
    const from = store.latestCursor();
    await desk.say("And the seats?", said.thread);
    expect(now(message).withdrawn).toEqual(NEW);
    expect(summary().ready).toBe(false);
    expect(types(from)).toEqual(["message.changed", "message.created"]);
  });

  test.each([ASK, DECISIONS, STEP, OWED])(
    "when the bot posts a card that is open: $kind",
    async (card) => {
      const { desk, said, say, now } = await chat();
      const message = await say();
      expect((await desk.post(said, { text: "One more.", cards: [card] })).statusCode).toBe(201);
      expect(now(message).withdrawn).toEqual(NEW);
    },
  );

  test("when it promises something without a message, or starts a worker", async () => {
    const { store, said, say, now } = await chat();
    const first = await say();
    const owed = store.owe(said.thread, { what: "Book the seats" });
    expect(now(first).withdrawn).toEqual(NEW);
    store.settleOwed(owed.id, { state: "done", words: "Booked" });
    const second = await say();
    store.startWork(said.thread, { ref: "a", label: "Builder" });
    expect(now(second).withdrawn).toEqual(NEW);
  });

  test("when a step turns out not to be done, or one that was put off is answered", async () => {
    const { desk, store, said, say, now } = await chat();
    const step = async () => {
      const { cards } = (await desk.post(said, { text: "You:", cards: [STEP] })).json() as Message;
      return cards[0]?.kind === "step" ? cards[0].step.id : "";
    };
    const signed = await step();
    store.answerStep(signed, PERSON, { answer: "done" });
    const first = await say();
    store.checkStep(signed, false, "There is no name on it");
    expect(now(first).withdrawn).toEqual(NEW);
    store.answerStep(signed, PERSON, { answer: "done" });
    store.checkStep(signed, true, "It is signed");

    const later = await step();
    const until = new Date(Date.now() + 40 * 3_600_000);
    until.setUTCHours(0, 0, 0, 0);
    const day = until.toISOString().slice(0, 10);
    store.answerStep(later, PERSON, { answer: "later", day, until: until.toISOString() });
    const second = await say();
    store.answerStep(later, PERSON, { answer: "cant", words: "The office is shut" });
    expect(now(second).withdrawn).toEqual(NEW);
  });

  test("when it asks for an approval", async () => {
    const { ask, answer, desk, app } = await deskIn("plain");
    const { request } = await ask(asks(1));
    await answer(request, [true]);
    const message = (
      await desk.bot("POST", `/api/bot/threads/${request.thread}/messages`, {
        answers: request.message,
        cards: [TRIP],
      })
    ).json() as Message;
    const again = await desk.bot("POST", `/api/bot/threads/${request.thread}/approvals`, {
      why: "Once more.",
      actions: asks(1),
      answers: request.message,
    });
    expect(again.statusCode).toBe(201);
    expect(doneOn(app.store.message(request.thread, message.id)).withdrawn).toEqual(NEW);
  }, 20_000);

  test("and not with what leaves it true", async () => {
    const { desk, store, said, say, now } = await chat();
    const message = await say();
    await desk.post(said, { step: "Filing the tickets" });
    await desk.post(said, { text: "See https://github.com/example/trail/pull/12 as well." });
    await desk.post(said, {
      cards: [{ kind: "link", title: "The hut", url: "https://example.com/hut" }],
    });
    store.nameThread(said.thread, "bot", { title: "The trip" });
    store.markRead(PERSON, said.thread, store.latestCursor());
    await desk.say("Something else");
    expect(now(message)).toMatchObject({ answer: null, withdrawn: null });
  });
});

test("a store from before can have one, and a backup brings each back as it stood", async () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("done_cards"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  old.close();
  const store = new Store(dir);
  const { thread } = startedByBot(store, "The trip", { text: "Booked." });
  expect(store.thread(thread, PERSON).ready).toBe(false);
  const first = doneOn(
    store.postFromBot(thread, { cards: [{ kind: "done", summary: "All is booked." }] }),
  );
  store.answerNotYet(first.id, "The seats");
  const second = doneOn(
    store.postFromBot(thread, {
      answers: first.message,
      cards: [{ kind: "done", summary: "With seats." }],
    }),
  );
  expect(store.integrityProblems()).toEqual([]);
  store.close();

  const { path } = await makeBackup(dir, join(tempDir(), "backups"));
  const restored = join(tempDir(), "data");
  await restoreBackup(path, restored);
  const copy = new Store(restored);
  try {
    const [one, two] = copy.messages(thread).messages.slice(1).map(doneOn);
    expect(one?.answer).toMatchObject({ answer: "not_yet", words: "The seats" });
    expect(two).toEqual(second);
    expect(copy.thread(thread, PERSON).ready).toBe(true);
  } finally {
    copy.close();
  }
});
