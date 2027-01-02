import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Decisions, Message, NeedsYou, OpenCards } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir } from "./helpers.ts";

const MAP = {
  kind: "decisions",
  title: "Three choices the map made",
  why: "These were open in the brief.",
  blocks: "The printer",
  if_silent: "I go on with the back.",
  items: [
    { statement: "The trail is red", detail: "As on the signs.", alternative: "Blue" },
    { statement: "Huts have no phone numbers" },
    { statement: "The legend is at the bottom left", alternative: "At the top right" },
  ],
};
const WHICH = { kind: "ask", text: "Which hut?", why: "It is open." };

/** A chat in which the bot wants these confirmed. */
async function confirming(...cards: object[]) {
  const desk = await TestDesk.start();
  const said = await desk.say("Draw the map");
  const posted = (await desk.post(said, { cards: cards.length ? cards : [MAP] })).json() as Message;
  const all = posted.cards.flatMap((card) => (card.kind === "decisions" ? [card.decisions] : []));
  const [first] = all;
  if (!first) throw new Error(JSON.stringify(posted));
  return {
    desk,
    said,
    posted,
    all,
    first,
    answer: (body: object, id = first.id) =>
      desk.person("POST", `/api/decisions/${id}/answer`, body),
    withdraw: (body: object = {}, id = first.id) =>
      desk.bot("POST", `/api/bot/decisions/${id}/withdraw`, body),
    open: async () =>
      (await desk.person("GET", `/api/threads/${said.thread}/open`)).json() as OpenCards,
    needs: () => desk.app.store.thread(said.thread, PERSON).needs,
    answered: async () =>
      (await desk.bot("GET", "/api/bot/decisions/answered?since=2020-01-01T00:00:00Z")).json()
        .answered as { decisions: Decisions; title: string; answers: string[] }[],
  };
}

describe("decisions to confirm", () => {
  test("hold all that was said with them, and need the person as an ask does", async () => {
    const { desk, said, posted, first, open, needs } = await confirming(MAP, WHICH);
    expect(first).toEqual({
      id: first.id,
      thread: said.thread,
      message: posted.id,
      title: MAP.title,
      why: MAP.why,
      blocks: MAP.blocks,
      if_silent: MAP.if_silent,
      keep_label: "Keep",
      items: [
        { statement: "The trail is red", detail: "As on the signs.", alternative: "Blue" },
        { statement: "Huts have no phone numbers", detail: null, alternative: null },
        {
          statement: "The legend is at the bottom left",
          detail: null,
          alternative: "At the top right",
        },
      ],
      asked_at: expect.any(String),
      answer: null,
      withdrawn: null,
    });
    expect(await open()).toMatchObject({ count: 2, open: { decisions: [{ message: posted.id }] } });
    expect(needs()).toEqual({ asks: 2, steps: 0, later: [], approvals: [] });
    expect(desk.app.store.threadsForBot(5)[0]?.needs).toBe(2);
    const all = (await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou;
    expect(all.items.map(({ card }) => card.kind)).toEqual(["decisions", "ask"]);
  });

  test("are what the list and the notification say of a message with no words", async () => {
    const { desk, said } = await confirming();
    const words = `To confirm: ${MAP.title}`;
    expect(desk.app.store.thread(said.thread, PERSON).last?.text).toBe(words);
    await desk.person("PUT", "/api/push", {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "a".repeat(40), auth: "b".repeat(20) },
    });
    await desk.post(said, { cards: [MAP] });
    for (let i = 0; i < 50 && !desk.pushed.length; i++) await Bun.sleep(10);
    expect(desk.pushed[0]?.payload.body).toBe(words);
  });

  const [one] = MAP.items;
  test.each([
    ["one item", { items: [one] }],
    ["13 items", { items: Array.from({ length: 13 }, () => one) }],
    ["a long statement", { items: [one, { statement: "a".repeat(201) }] }],
    ["a statement of two lines", { items: [one, { statement: "a\nb" }] }],
    ["a hidden character in a statement", { items: [one, { statement: "a\u200Bb" }] }],
    ["a turned text in a detail", { items: [one, { statement: "a", detail: "a\u202Eb" }] }],
    [
      "a hidden character in an alternative",
      { items: [one, { statement: "a", alternative: "\u00AD" }] },
    ],
    ["a hidden character in the why", { why: "a\u200Bb" }],
    ["a hidden character in the title", { title: "a\u200Bb" }],
    ["a label of three words", { keep_label: "Let it go" }],
    ["a label of 17 letters", { keep_label: "a".repeat(17) }],
    ["an empty label", { keep_label: "" }],
    ["a hidden character in a label", { keep_label: "Dr\u200Bop" }],
    ["the label of the other state", { keep_label: "change" }],
    ["a label for the other state", { change_label: "Keep open" }],
    ["no why", { why: undefined }],
    ["a field it does not know", { recommended: 1 }],
  ])("are refused with %s", async (_, change) => {
    const desk = await TestDesk.start();
    const said = await desk.say("Draw the map");
    expect((await desk.post(said, { cards: [{ ...MAP, ...change }] })).statusCode).toBe(400);
  });

  test("can be twelve, each as long as it may be", async () => {
    const items = Array.from({ length: 12 }, () => ({ statement: "a".repeat(200) }));
    expect((await confirming({ ...MAP, items })).first.items).toHaveLength(12);
  });
});

test("have a word of their own for Keep, which the answer names", async () => {
  const own = { keep_label: "Drop" };
  const { first, all, answer, answered } = await confirming({ ...MAP, ...own }, MAP);
  expect(first).toMatchObject(own);
  expect(all[1]).toMatchObject({ keep_label: "Keep" });
  await answer({ changed: [{ n: 1 }] });
  await answer({ changed: [] }, all[1]?.id);
  // Both answers can have come in the same millisecond, and then in either order.
  const given = await answered();
  const [one, two] = all.map(({ id }) => given.find(({ decisions }) => decisions.id === id));
  expect(one?.decisions.answer).toMatchObject({
    kept: [2, 3],
    changed: [{ n: 1 }],
    keep_label: "Drop",
  });
  expect(two?.decisions.answer).not.toHaveProperty("keep_label");
});

describe("the answer", () => {
  test("is the person's alone, keeps all that is not named, and is taken once", async () => {
    const { desk, said, posted, first, answer, open, needs, answered } = await confirming();
    const path = `/api/decisions/${first.id}/answer`;
    expect((await desk.bot("POST", path, { changed: [] })).statusCode).toBe(403);
    const from = desk.app.store.latestCursor();
    const reply = await answer({ changed: [] });
    expect(reply.statusCode).toBe(200);
    expect(reply.json().answer).toEqual({
      at: expect.any(String),
      by: PERSON,
      kept: [1, 2, 3],
      changed: [],
      stage: { name: "sent", at: expect.any(String) },
    });
    expect((await open()).count).toBe(0);
    expect(needs()).toBeNull();
    expect(desk.app.store.needsYou().count).toBe(0);
    const subjects = { thread: said.thread, message: posted.id };
    expect(desk.app.store.changesAfter(from)).toMatchObject([
      { type: "message.changed", subjects },
      { type: "decisions.answered", subjects },
    ]);
    expect(JSON.parse((await desk.wakeLines()).at(-1) ?? "")).toEqual({
      at: reply.json().answer.at,
      thread: said.thread,
      message: posted.id,
      decisions: first.id,
    });
    const again = await answer({ changed: [{ n: 1 }] });
    expect([again.statusCode, again.json().error]).toEqual([409, "already_answered"]);
    expect(await answered()).toMatchObject([
      { decisions: { id: first.id, answer: { changed: [] } }, answers: [posted.id] },
    ]);
  });

  test("says what is changed in their words, or takes what the bot offered", async () => {
    const { answer } = await confirming();
    const changed = [
      { n: 3, words: "  " },
      { n: 2, words: " Only for\nthe open ones " },
    ];
    expect((await answer({ changed })).json().answer).toMatchObject({
      kept: [1],
      changed: [
        { n: 2, words: "Only for the open ones" },
        { n: 3, words: null },
      ],
    });
  });

  test.each([
    ["nothing said of one with no alternative", { changed: [{ n: 2 }] }],
    ["only spaces there", { changed: [{ n: 2, words: " " }] }],
    ["one that is not there", { changed: [{ n: 4, words: "x" }] }],
    ["one named twice", { changed: [{ n: 1 }, { n: 1, words: "x" }] }],
    ["half a character", { changed: [{ n: 1, words: "\uD83D" }] }],
    ["no list", {}],
    ["more than it takes", { changed: [], approve: true }],
  ])("is refused with %s", async (_, body) => {
    const { answer, open } = await confirming();
    expect((await answer(body)).statusCode).toBe(400);
    expect((await open()).count).toBe(1);
  });

  test("is not given by a message", async () => {
    const { desk, said, open } = await confirming();
    await desk.say("All fine", said.thread);
    expect((await open()).count).toBe(1);
  });

  test("has its stages until the bot posts about it", async () => {
    const { desk, posted, first, answer, said } = await confirming();
    await answer({ changed: [] });
    const stage = () => {
      const [card] = desk.app.store.message(said.thread, posted.id).cards;
      return card?.kind === "decisions" ? card.decisions.answer?.stage?.name : null;
    };
    for (const name of ["delivered", "reading"] as const) {
      expect(desk.app.store.markStage([first.id], name)).toBe(1);
      expect(stage()).toBe(name);
    }
    desk.app.store.postFromBot(said.thread, { answers: [posted.id], text: "Thanks." });
    expect(stage()).toBeUndefined();
  });
});

describe("withdrawing", () => {
  test("closes the card with the bot's reason, and then it cannot be answered", async () => {
    const { desk, first, withdraw, answer, open, needs, answered } = await confirming();
    const path = `/api/bot/decisions/${first.id}/withdraw`;
    expect((await desk.person("POST", path, {})).statusCode).toBe(403);
    const reply = await withdraw({ reason: "You settled these in the thread" });
    expect(reply.json().withdrawn.reason).toBe("You settled these in the thread");
    expect((await withdraw()).json()).toEqual(reply.json());
    expect([(await open()).count, needs()]).toEqual([0, null]);
    const late = await answer({ changed: [] });
    expect([late.statusCode, late.json().error]).toEqual([409, "withdrawn"]);
    expect(await answered()).toEqual([]);
  });

  test("comes too late once they were answered, and names ones that are not there", async () => {
    const { withdraw, answer } = await confirming();
    await answer({ changed: [] });
    const late = await withdraw();
    expect([late.statusCode, late.json().error]).toEqual([409, "already_answered"]);
    expect((await withdraw({}, "a".repeat(20))).statusCode).toBe(404);
  });
});

test("a backup holds the decisions and their answers", async () => {
  const { desk, said, answer } = await confirming(MAP, { ...MAP, title: "More" });
  await answer({ changed: [{ n: 2, words: "All of them" }] });
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to);
  try {
    expect(restored.messages(said.thread)).toEqual(desk.app.store.messages(said.thread));
    expect(restored.openCards(said.thread)).toEqual(desk.app.store.openCards(said.thread));
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there were decisions opens in place, with what it had", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE decisions"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const [thread, asked] = ["a".repeat(20), "b".repeat(20)] as const;
  const at = "2026-01-05T12:00:00.000Z";
  old.run(
    "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, 1)",
    [thread, at, at],
  );
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'bot', 'Which?', ?)",
    [asked, thread, at],
  );
  const body = JSON.stringify({ text: "Which?", options: [], multi: false });
  old.run("INSERT INTO asks VALUES (?, ?, ?, ?, ?, NULL, NULL)", [asked, thread, asked, body, at]);
  old.run("INSERT INTO cards VALUES (?, ?, 0, 'ask', ?)", [
    asked,
    asked,
    JSON.stringify({ kind: "ask", ask: asked }),
  ]);
  old.close();
  const store = new Store(dir);
  try {
    expect(store.thread(thread, PERSON).needs?.asks).toBe(1);
    // It was asked before none of them could be an answer.
    expect(store.openCards(thread).open.ask?.[0]?.card).toMatchObject({
      ask: { allow_none: false },
    });
    store.postFromBot(thread, { cards: [{ ...MAP, kind: "decisions" }] });
    expect(store.thread(thread, PERSON).needs?.asks).toBe(2);
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
