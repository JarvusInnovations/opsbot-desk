import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Card, Message, NeedsYou } from "../src/api.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { asks, deskIn } from "./apart.ts";
import { PERSON, TestDesk, tempDir } from "./helpers.ts";

/*
 * Nothing is being read for good: it ends with the work in which the bot read it, also when the bot
 * posts nothing about it.
 */

type Desk = Awaited<ReturnType<typeof deskIn>>["desk"];

/** Posts a card, and has the person answer it. Returns what its stage goes by. */
const ANSWERED: Record<string, (desk: Desk, said: Message) => Promise<Message>> = {
  ask: async (desk, said) => {
    const [message, card] = await posted(desk, said, { kind: "ask", text: "Which?", why: "So." });
    if (card.kind !== "ask") throw new Error("There is no ask.");
    await desk.person("POST", `/api/asks/${card.ask.id}/answer`, { chosen: [], words: "That" });
    return message;
  },
  decisions: async (desk, said) => {
    const items = [{ statement: "Three nights" }, { statement: "By train" }];
    const given = { kind: "decisions", title: "The trip", why: "I book tonight.", items };
    const [message, card] = await posted(desk, said, given);
    if (card.kind !== "decisions") throw new Error("There are no decisions.");
    await desk.person("POST", `/api/decisions/${card.decisions.id}/answer`, { changed: [] });
    return message;
  },
  step: async (desk, said) => {
    const given = { kind: "step", title: "Call the hut", why: "They take no mail." };
    const [message, card] = await posted(desk, said, given);
    if (card.kind !== "step") throw new Error("There is no step.");
    await desk.person("POST", `/api/steps/${card.step.id}/answer`, { answer: "done" });
    return message;
  },
  nudge: async (desk, said) => {
    const [message, card] = await posted(desk, said, { kind: "owed", what: "Book the train" });
    if (card.kind !== "owed") throw new Error("Nothing is owed.");
    await desk.person("POST", `/api/owed/${card.owed.id}/nudge`);
    return message;
  },
};

async function posted(desk: Desk, said: Message, card: object): Promise<[Message, Card]> {
  const reply = await desk.post(said, { text: "Here:", cards: [card] });
  const message = reply.json() as Message;
  const [first] = message.cards ?? [];
  if (!first) throw new Error(reply.body);
  return [message, first];
}

/** The stage of the answer on the one card of a message, and what its marks go by. */
function answerOn({ app }: Desk, { thread, id }: Message) {
  const [card] = app.store.message(thread, id).cards;
  switch (card?.kind) {
    case "ask":
      return { id: card.ask.id, stage: card.ask.answer?.stage };
    case "decisions":
      return { id: card.decisions.id, stage: card.decisions.answer?.stage };
    case "approval":
      return { id: card.request.id, stage: card.request.answer?.stage };
    case "step": {
      const last = card.step.answers.at(-1);
      return { id: last?.id ?? "", stage: last?.stage };
    }
    case "owed": {
      const row = new Database(join(app.config.dataDir, DB_FILE), { readonly: true });
      const { id: nudge } = row
        .query("SELECT id FROM owed_nudges WHERE owed_id = ?")
        .get(card.owed.id) as { id: string };
      row.close();
      return { id: nudge, stage: card.owed.nudged?.stage };
    }
    default:
      throw new Error("There is no such card.");
  }
}

async function goesThrough(desk: Desk, card: Message): Promise<void> {
  const { store } = desk.app;
  const stage = () => answerOn(desk, card).stage?.name ?? null;
  const pending = () => store.thread(card.thread, PERSON).pending?.stage ?? null;
  const { id } = answerOn(desk, card);
  expect(stage()).toBe("sent");
  store.setPresence({ state: "working" });
  expect(store.markStage([id], "reading")).toBe(1);
  store.setPresence({ state: "working", text: "Something" });
  expect([stage(), pending()]).toEqual(["reading", "reading"]);

  // The bot posts nothing, and its work ends. The open pages are told.
  const from = store.latestCursor();
  store.setPresence({ state: "idle" });
  expect([stage(), pending()]).toEqual(["read", "read"]);
  expect(store.changesAfter(from)).toMatchObject([
    { type: "message.changed", subjects: { thread: card.thread, message: card.id } },
    { type: "presence.changed" },
  ]);
  // What the bot works on later is something else, and a lost mark changes nothing.
  store.setPresence({ state: "working" });
  expect(store.markStage([id], "reading")).toBe(0);
  expect([stage(), pending()]).toEqual(["read", "read"]);

  // A reply that comes after all is one.
  expect((await desk.post(card, { text: "It is done." })).statusCode).toBe(201);
  expect([stage(), pending()]).toEqual([null, null]);
  const answered = store.latestCursor();
  store.setPresence({ state: "idle" });
  expect(store.changesAfter(answered)).toMatchObject([{ type: "presence.changed" }]);
}

test.each(Object.keys(ANSWERED))("the answer on a card is read and no more: %s", async (kind) => {
  const desk = await TestDesk.start();
  const card = await ANSWERED[kind]?.(desk, await desk.say("Plan the trip"));
  if (!card) throw new Error("There is no card.");
  await goesThrough(desk, card);
});

test("and so is that of an approval request", async () => {
  const { desk, ask, answer, app } = await deskIn("plain");
  const { request } = await ask(asks(1));
  await answer(request, [true]);
  await goesThrough(desk, app.store.message(request.thread, request.message));
}, 20_000);

test("a message is read and no more, and an answer to it still comes", async () => {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  const said = await desk.say("Noted, thanks");
  const stage = () => store.message(said.thread, said.id).stage?.name;
  store.setPresence({ state: "working" });
  store.markStage([said.id], "reading");
  store.setPresence({ state: "asleep" });
  expect(stage()).toBe("read");
  await desk.post(said, { text: "You are welcome." });
  expect(store.thread(said.thread, PERSON).pending).toBeNull();
});

test("work that begins after a silence ends what was being read before it", async () => {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const desk = await TestDesk.start(undefined, () => new Date(now));
  const { store } = desk.app;
  const said = await desk.say("Which train?");
  store.setPresence({ state: "working" });
  store.markStage([said.id], "reading");
  now += 31 * 60_000;
  store.setPresence({ state: "working" });
  expect(store.message(said.thread, said.id).stage).toEqual({
    name: "read",
    at: new Date(now).toISOString(),
  });
});

test("of several, the thread tells of the one furthest behind", async () => {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  const first = await desk.say("Which train?");
  store.setPresence({ state: "working" });
  store.markStage([first.id], "reading");
  store.setPresence({ state: "idle" });
  const second = await desk.say("And back?", first.thread);
  const pending = () => store.thread(first.thread, PERSON).pending;
  expect(pending()).toMatchObject({ stage: "sent", at_stage: 1, count: 2 });
  store.setPresence({ state: "working" });
  store.markStage([second.id], "reading");
  expect(pending()).toMatchObject({ stage: "reading", at_stage: 1, count: 2 });
  store.setPresence({ state: "idle" });
  expect(pending()).toMatchObject({ stage: "read", at_stage: 2, count: 2 });
});

test("the Done on a record says that it was read", async () => {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  await desk.bot("PUT", "/api/bot/records/tasks", { records: [{ id: "hut", title: "Call it" }] });
  const row = async () => {
    const { sheets } = (await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou;
    return sheets[0]?.records[0];
  };
  expect(await row()).toMatchObject({ sent: null, sent_read: false });
  const done = (
    await desk.person("POST", "/api/records/done", { sheet: "tasks", id: "hut" })
  ).json();
  store.setPresence({ state: "working" });
  store.markStage([done.id], "reading");
  expect(await row()).toMatchObject({ sent: done.at, sent_read: false });
  const from = store.latestCursor();
  store.setPresence({ state: "idle" });
  expect(await row()).toMatchObject({ sent: done.at, sent_read: true });
  expect(store.changesAfter(from)).toMatchObject([
    { type: "records.changed" },
    { type: "presence.changed" },
  ]);
});

test("what was being read in a store from before is read", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("read_ended_at"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const [thread, read, sent] = ["a", "b", "c"].map((letter) => letter.repeat(20)) as [
    string,
    string,
    string,
  ];
  const at = "2026-01-05T12:00:00.000Z";
  old.run(
    "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, 1)",
    [thread, at, at],
  );
  for (const [id, stage, reading] of [
    [read, "reading", at],
    [sent, "sent", null],
  ] as const) {
    old.run(
      `INSERT INTO messages (id, thread_id, author, text, created_at, stage, reading_at)
       VALUES (?, ?, 'person', 'Hi', ?, ?, ?)`,
      [id, thread, at, stage, reading],
    );
  }
  old.close();
  const store = new Store(dir);
  try {
    expect(store.message(thread, read).stage).toEqual({ name: "read", at });
    expect(store.message(thread, sent).stage).toEqual({ name: "sent", at });
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
