import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BotOwed, Message, OpenCards, Owed, Owing } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { needsPerson } from "../src/cards.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, startedByBot, tempDir, testConfig } from "./helpers.ts";

/* What the bot owes in a thread: who changes it, the nudge, where it counts and when it is stale. */

const MINUTE = 60_000;
const START = Date.parse("2026-01-05T12:00:00Z");
const WHAT = "Write the title section into the grid spec";
const ASK = { kind: "ask", text: "Which weekend?", why: "The hut opens its book on Monday." };

const owedIn = ({ cards }: Message): Owed[] =>
  cards.flatMap((card) => (card.kind === "owed" ? [card.owed] : []));

/** A chat in which the bot promised these, on a Desk whose time moves only when it is told to. */
async function promised(...cards: object[]) {
  let now = START;
  const config = testConfig({ DESK_OWED_STALE_MINUTES: "60" });
  const desk = await TestDesk.start(config, () => new Date(now));
  const { store } = desk.app;
  const said = await desk.say("Agree on the grid");
  const reply = await desk.post(said, {
    text: "Agreed.",
    cards: cards.length ? cards : [{ kind: "owed", what: WHAT }],
  });
  const posted = reply.json() as Message;
  const [first] = reply.statusCode === 201 ? owedIn(posted) : [];
  if (!first) throw new Error(reply.body);
  const json = async <T>(from: ReturnType<TestDesk["person"]>) => (await from).json() as T;
  return {
    desk,
    store,
    said,
    posted,
    first,
    at: () => new Date(now).toISOString(),
    later: (minutes: number) => void (now += minutes * MINUTE),
    done: (body: object, id = first.id) => desk.bot("POST", `/api/bot/owed/${id}/done`, body),
    drop: (body: object, id = first.id) => desk.bot("POST", `/api/bot/owed/${id}/drop`, body),
    nudge: (id = first.id) => desk.person("POST", `/api/owed/${id}/nudge`),
    now: () => owedIn(store.message(said.thread, posted.id))[0],
    row: () => store.thread(said.thread, PERSON),
    open: () => json<OpenCards>(desk.person("GET", `/api/threads/${said.thread}/open`)),
    owing: () => json<Owing>(desk.person("GET", "/api/open?needs=bot")),
    list: (query = "") =>
      json<{ stale_minutes: number; owed: BotOwed[] }>(desk.bot("GET", `/api/bot/owed${query}`)),
  };
}

describe("what the bot owes", () => {
  test("comes with a message, and is open without needing the person", async () => {
    const { desk, said, posted, first, row, open, owing } = await promised();
    expect(first).toEqual({
      id: first.id,
      thread: said.thread,
      message: posted.id,
      what: WHAT,
      waits_on: null,
      workers: [],
      promised_at: new Date(START).toISOString(),
      state: "open",
      wakes_at: null,
      woke_at: null,
      ended_at: null,
      outcome: null,
      delivered: null,
      reason: null,
      nudged: null,
      rev: 0,
    });
    expect(needsPerson({ kind: "owed" })).toBe(false);
    expect(await open()).toMatchObject({ count: 1, open: { owed: [{ message: posted.id }] } });
    expect(row()).toMatchObject({
      needs: null,
      owed: { open: 1, since: new Date(START).toISOString() },
    });
    expect((await desk.person("GET", "/api/open?needs=you")).json()).toEqual({
      count: 0,
      items: [],
      later: [],
      sheets: [],
    });
    expect(await owing()).toEqual({
      count: 1,
      items: [
        {
          thread: { id: said.thread, title: "Agree on the grid", icon: null },
          message: posted.id,
          since: new Date(START).toISOString(),
          card: posted.cards[0] as NonNullable<(typeof posted.cards)[0]>,
        },
      ],
      scheduled: [],
    });
  });

  test("is counted apart from what needs the person, in the list and in both views", async () => {
    const { desk, said, later, row, owing } = await promised({ kind: "owed", what: "First" }, ASK, {
      kind: "owed",
      what: "Second",
    });
    later(5);
    const other = await desk.say("Plan the trip");
    await desk.post(other, { text: "I look.", cards: [{ kind: "owed", what: "Third" }] });
    expect(row()).toMatchObject({ needs: { asks: 1, steps: 0 }, owed: { open: 2 } });
    expect(desk.app.store.needsYou().items.map(({ card }) => card.kind)).toEqual(["ask"]);
    const { items } = await owing();
    expect(items.map(({ card }) => card.kind === "owed" && card.owed.what)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
    expect(items[2]?.thread.id).not.toBe(said.thread);
  });

  test("put on a thread by itself is no news, and stands under the message it is about", async () => {
    const { desk, store, said } = await promised();
    store.markRead(PERSON, said.thread, store.latestCursor());
    await desk.person("PUT", "/api/push", {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "a".repeat(40), auth: "b".repeat(20) },
    });
    const before = store.thread(said.thread, PERSON);
    const from = store.latestCursor();
    const url = `/api/bot/threads/${said.thread}/owed`;
    expect((await desk.person("POST", url, { what: "Call them" })).statusCode).toBe(403);
    const reply = await desk.bot("POST", url, {
      messages: [said.id],
      what: "Call them",
      waits_on: "your six answers",
    });
    expect(reply.statusCode).toBe(201);
    const made = reply.json() as Owed;
    expect(made).toMatchObject({ message: said.id, waits_on: "your six answers" });
    const last = (await desk.bot("POST", url, { what: "Then write" })).json() as Owed;
    expect(last.message).toBe(store.messages(said.thread).messages.at(-1)?.id ?? "");
    store.settleOwed(made.id, { state: "done", words: "They know" });
    store.settleOwed(last.id, { state: "dropped", words: "No need" });
    expect(store.changesAfter(from)?.map(({ type }) => type)).toEqual(
      Array.from({ length: 4 }, () => "message.changed"),
    );
    const { unread, cursor, updated_at } = store.thread(said.thread, PERSON);
    expect({ unread, cursor, updated_at }).toEqual({
      unread: 0,
      cursor: before.cursor,
      updated_at: before.updated_at,
    });
    await Bun.sleep(50);
    expect(desk.pushed).toEqual([]);
  });

  test("follows the stop of the message it is for", async () => {
    const desk = await TestDesk.start();
    const said = await desk.say("Plan the trip");
    const live = (await desk.post(said, { step: "Looking" })).json() as Message;
    await desk.person("POST", `/api/threads/${said.thread}/messages/${live.id}/stop`);
    const url = `/api/bot/threads/${said.thread}/owed`;
    const refused = await desk.bot("POST", url, { messages: [said.id], what: "Go on" });
    expect(refused.json().error).toBe("stopped");
  });

  test.each<[object, string]>([
    [{ what: "Write\u200b it" }, "what must be one line"],
    [{ what: "Write\nit" }, "what must be one line"],
    [{ what: "a".repeat(161) }, "what must NOT have more than 160"],
    [{ what: undefined }, "must have required property 'what'"],
    [{ waits_on: "the\u202e builder" }, "waits_on must be one line"],
    [{ ref: "a\u00a0b" }, "ref must be one line"],
    [{ state: "done" }, "must NOT have additional properties"],
  ])("with %j is refused, and says what is wrong", async (change, why) => {
    const desk = await TestDesk.start();
    const said = await desk.say("Plan the trip");
    const cards = [{ kind: "owed", what: WHAT, ...change }];
    const reply = await desk.post(said, { text: "Yes.", cards });
    expect([reply.statusCode, reply.json().message]).toEqual([400, expect.stringContaining(why)]);
  });

  test("is no message by itself, since that would be unread and say nothing", async () => {
    const { desk, said } = await promised();
    const reply = await desk.post(said, { cards: [{ kind: "owed", what: WHAT }] });
    expect([reply.statusCode, reply.json().message]).toEqual([400, expect.stringMatching(/say/)]);
    expect((await desk.post(said, { step: "Writing", settles: [] })).statusCode).toBe(201);
  });
});

describe("settling", () => {
  test("is the bot's alone, needs words or a message, and happens once", async () => {
    const { desk, first, posted, done, drop, now, open, row, owing, at, later } = await promised();
    for (const [what, body] of [
      ["done", { outcome: "It is there" }],
      ["drop", { reason: "No need" }],
    ] as const) {
      const reply = await desk.person("POST", `/api/bot/owed/${first.id}/${what}`, body);
      expect(reply.statusCode).toBe(403);
    }
    expect((await done({})).statusCode).toBe(400);
    expect((await done({ outcome: "It\u200b is" })).statusCode).toBe(400);
    expect((await drop({})).statusCode).toBe(400);
    expect((await drop({ reason: " " })).statusCode).toBe(400);
    later(3);
    const reply = await done({ outcome: "It is in the spec", message: posted.id });
    expect(reply.json()).toMatchObject({
      state: "done",
      ended_at: at(),
      outcome: "It is in the spec",
      delivered: posted.id,
      reason: null,
    });
    expect(now()).toEqual(reply.json());
    expect((await done({ outcome: "It is in the spec", message: posted.id })).json()).toEqual(
      reply.json(),
    );
    for (const again of [await done({ outcome: "Or not" }), await drop({ reason: "No need" })]) {
      expect([again.statusCode, again.json().error]).toEqual([409, "already_settled"]);
    }
    expect((await open()).count).toBe(0);
    expect(row().owed).toBeNull();
    expect((await owing()).count).toBe(0);
  });

  test("by dropping it keeps the reason", async () => {
    const { drop, now } = await promised();
    expect((await drop({ reason: "You chose the other layout" })).statusCode).toBe(200);
    expect(now()).toMatchObject({
      state: "dropped",
      reason: "You chose the other layout",
      outcome: null,
      delivered: null,
    });
  });

  test("with the post that delivers it is one act: all of it, or nothing", async () => {
    const { desk, store, said, now, posted } = await promised();
    const other = await promised();
    const id = now()?.id ?? "";
    const reply = await desk.post(said, { text: "It is in the spec.", settles: [id] });
    const delivery = reply.json() as Message;
    expect(now()).toMatchObject({ state: "done", delivered: delivery.id, outcome: null });
    const count = () => store.messages(said.thread).messages.length;
    const before = count();
    const again = await desk.post(said, { text: "It is in the spec.", settles: [id] });
    expect([again.statusCode, again.json().error]).toEqual([409, "already_settled"]);
    const unknown = await desk.post(said, { text: "Yes.", settles: [other.first.id] });
    expect(unknown.statusCode).toBe(404);
    expect(count()).toBe(before);
    const step = await desk.post(said, { step: "Writing", settles: [id] });
    expect(step.statusCode).toBe(400);
    expect(posted.id).not.toBe(delivery.id);
  });

  test("names a message of the bot's in the same thread", async () => {
    const { desk, said, done } = await promised();
    const other = await desk.say("Plan the trip");
    const there = (await desk.post(other, { text: "Here." })).json() as Message;
    expect((await done({ message: said.id })).json().message).toContain("of yours");
    expect((await done({ message: there.id })).json().message).toContain("same thread");
    expect((await done({ message: "a".repeat(20) })).statusCode).toBe(404);
  });
});

describe("a nudge", () => {
  test("is the person's, wakes the loop, and is taken once in ten minutes", async () => {
    const { desk, store, first, said, posted, nudge, now, later, at, row } = await promised();
    expect((await desk.bot("POST", `/api/owed/${first.id}/nudge`)).statusCode).toBe(403);
    later(1);
    const from = store.latestCursor();
    const reply = await nudge();
    const sent = { number: 1, at: at(), stage: { name: "sent", at: at() } } as const;
    expect(reply.json()).toEqual({ ...first, nudged: sent });
    expect(store.changesAfter(from)?.map(({ type }) => type)).toEqual([
      "message.changed",
      "owed.nudged",
    ]);
    const [given] = store.nudgedOwed("2020-01-01");
    expect(given).toMatchObject({
      owed: { id: first.id, ref: null },
      nudge: { number: 1, at: at() },
      title: "Agree on the grid",
      answers: [posted.id],
    });
    expect(JSON.parse((await desk.wakeLines()).at(-1) ?? "")).toEqual({
      at: at(),
      thread: said.thread,
      message: posted.id,
      owed: { id: first.id, nudge: given?.nudge.id, number: 1 },
    });
    expect(row().pending).toMatchObject({ stage: "sent", count: 1 });

    later(9.9);
    const soon = await nudge();
    expect([soon.statusCode, soon.json().error]).toEqual([429, "too_soon"]);
    later(0.1);
    expect((await nudge()).json().nudged).toMatchObject({ number: 2, at: at() });
    expect(now()?.nudged?.number).toBe(2);
  });

  test("has the stages of an answer, until the bot says something about it", async () => {
    const { desk, store, said, posted, nudge, now } = await promised();
    await nudge();
    const [given] = store.nudgedOwed("2020-01-01");
    expect(store.markStage([given?.nudge.id ?? ""], "reading")).toBe(1);
    expect(now()?.nudged?.stage?.name).toBe("reading");
    const reply = await desk.post(posted, { text: "I am at it." });
    expect(reply.statusCode).toBe(201);
    expect(now()?.nudged).toMatchObject({ number: 1, stage: null });
    expect(store.thread(said.thread, PERSON).pending).toBeNull();
  });

  test("of a card on the person's own message ends the same way", async () => {
    const { desk, store, said } = await promised();
    const owed = store.owe(said.thread, { what: "Call them" }, [said.id]);
    store.nudgeOwed(owed.id, PERSON);
    await desk.post(said, { text: "I am at it." });
    expect(
      store.owing().items.map(({ card }) => card.kind === "owed" && card.owed.nudged?.stage),
    ).toEqual([undefined, null]);
  });

  test("of what is settled is refused, and one from before is not reported", async () => {
    const { store, nudge, drop, now, row } = await promised();
    await nudge();
    await drop({ reason: "No need" });
    expect(now()?.nudged?.stage).toBeNull();
    expect(row().pending).toBeNull();
    expect(store.nudgedOwed("2020-01-01")).toEqual([]);
    expect((await nudge()).json().error).toBe("already_settled");
  });
});

test("the bot can come back to the message with the card, without an answer of the person's", async () => {
  const { desk, posted, said } = await promised();
  const reply = await desk.post(posted, { text: "Here it is." });
  expect(reply.statusCode).toBe(201);
  const plain = (await desk.post(said, { text: "And this." })).json() as Message;
  expect((await desk.post(plain, { text: "More." })).json().error).toBe("invalid");
});

test("it is stale once the set time has passed, and the count goes on with each", async () => {
  const { desk, later, list, done, first, said } = await promised();
  const staleness = async () =>
    (await list()).owed.map(({ stale_periods: periods, age_ms: age }) => [periods, age / MINUTE]);
  later(59.5);
  expect(await staleness()).toEqual([[0, 59.5]]);
  const from = desk.app.store.latestCursor();
  later(0.5);
  expect(await staleness()).toEqual([[1, 60]]);
  later(130);
  expect(await staleness()).toEqual([[3, 190]]);
  // Nothing happened for it.
  expect(desk.app.store.latestCursor()).toBe(from);
  expect((await list()).stale_minutes).toBe(60);
  expect((await desk.person("GET", "/api/me")).json().owed_stale_minutes).toBe(60);
  await done({ outcome: "There" });
  expect(await staleness()).toEqual([]);
  const all = (await list(`?all=true&thread=${said.thread}`)).owed;
  expect(all).toMatchObject([{ id: first.id, state: "done", stale_periods: 0 }]);
  expect((await desk.bot("GET", `/api/bot/owed?thread=${"a".repeat(20)}`)).statusCode).toBe(404);
});

test("it names the work that does it, by the key of the harness, which the page is not told", async () => {
  const { store, first, now, list, said, owing } = await promised({
    kind: "owed",
    what: WHAT,
    ref: "agent-1",
  });
  expect(first.workers).toEqual([]);
  const elsewhere = startedByBot(store, "Other", { text: "Hi" });
  store.startWork(elsewhere.thread, { ref: "agent-1", label: "Another" });
  store.endWork("agent-1", "finished");
  expect(now()?.workers).toEqual([]);
  const { work } = store.startWork(said.thread, { ref: "agent-1", label: "Builder" });
  expect(now()?.workers.map(({ id }) => id)).toEqual([work.id]);
  expect(JSON.stringify(await owing())).not.toContain("agent-1");
  expect((await list()).owed[0]?.ref).toBe("agent-1");
});

test("a backup holds what is owed, how it was settled, and the nudges", async () => {
  const { desk, said, first, nudge, drop } = await promised(
    { kind: "owed", what: "First", waits_on: "the builder", ref: "agent-1" },
    { kind: "owed", what: "Second" },
  );
  await nudge();
  const second = desk.app.store.owing().items[1]?.card;
  await drop({ reason: "No need" }, second?.kind === "owed" ? second.owed.id : "");
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to, { now: () => new Date(START) });
  try {
    expect(restored.messages(said.thread)).toEqual(desk.app.store.messages(said.thread));
    expect(restored.owing()).toEqual(desk.app.store.owing());
    expect(restored.nudgedOwed("2020-01-01")[0]?.owed.id).toBe(first.id);
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there was any of it opens in place", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE owed"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const thread = "a".repeat(20);
  const at = "2026-01-05T12:00:00.000Z";
  old.run(
    "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, 1)",
    [thread, at, at],
  );
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'bot', 'Next: I look', ?)",
    ["b".repeat(20), thread, at],
  );
  old.close();
  const store = new Store(dir);
  try {
    expect(store.thread(thread, PERSON).owed).toBeNull();
    store.owe(thread, { what: "Look" });
    expect(store.thread(thread, PERSON).owed?.open).toBe(1);
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
