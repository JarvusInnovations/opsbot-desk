import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  BotThread,
  Message,
  NeedsYou,
  Owing,
  SearchHit,
  ThreadList,
  ThreadSummary,
} from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { asks, deskIn } from "./apart.ts";
import { PERSON, TestDesk, tempDir } from "./helpers.ts";

/* A thread that is done is out of the list, and comes back by itself when it is not done after all. */

/** A chat with an answer in it, on a Desk, and a way to look at each list. */
async function done() {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  const said = await desk.say("Sort the receipts");
  const answer = (await desk.post(said, { text: "All 14 are in." })).json() as Message;
  const at = `/api/threads/${said.thread}`;
  const list = async (query = "") =>
    (await desk.person("GET", `/api/threads${query}`)).json() as ThreadList;
  return {
    desk,
    store,
    said,
    answer,
    list,
    ids: async (query = "") => (await list(query)).threads.map(({ id }) => id),
    archive: (after = store.latestCursor()) => desk.person("PUT", `${at}/archived`, { after }),
    back: () => desk.person("DELETE", `${at}/archived`),
    byBot: (body: object = {}) => desk.bot("PUT", `/api/bot/threads/${said.thread}/archived`, body),
    isArchived: () => store.thread(said.thread, PERSON).archived !== null,
    types: (from: number) => store.changesAfter(from)?.map(({ type }) => type),
  };
}

describe("archiving", () => {
  test("takes a thread out of the list, deletes nothing, and marks it read", async () => {
    const { desk, store, said, list, archive, isArchived, types } = await done();
    const other = await desk.say("Something else");
    expect((await list()).unread_threads).toEqual([said.thread]);
    const from = store.latestCursor();
    const reply = await archive();
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({
      id: said.thread,
      unread: 0,
      archived: { at: expect.any(String), by: "person", reason: null },
    });
    const now = await list();
    expect(now).toMatchObject({ archived: 1, unread: 0, unread_threads: [] });
    expect(now.threads.map(({ id }) => id)).toEqual([other.thread]);
    expect(types(from)).toEqual(["thread.read", "thread.archived"]);
    const page = await desk.person("GET", `/api/threads/${said.thread}/messages`);
    expect(page.json().messages).toHaveLength(2);

    // Again it changes nothing.
    const later = store.latestCursor();
    expect((await archive()).json().archived).toEqual(reply.json().archived);
    expect(types(later)).toEqual([]);
    expect(isArchived()).toBe(true);
    expect(desk.pushed).toEqual([]);
  });

  test("is undone by moving it back to its old place, quietly", async () => {
    const { desk, store, said, ids, list, archive, back, types } = await done();
    const other = await desk.say("Something else");
    const before = (await list()).threads[1];
    await archive();
    const from = store.latestCursor();
    expect((await back()).json()).toMatchObject({ archived: null });
    expect(await ids()).toEqual([other.thread, said.thread]);
    expect((await list()).threads[1]).toEqual({ ...before, unread: 0 } as ThreadSummary);
    expect(types(from)).toEqual(["thread.unarchived"]);
    await back();
    expect(types(from)).toHaveLength(1);
  });

  test("is refused when something landed since the person chose to", async () => {
    const { desk, store, said, archive, isArchived, list } = await done();
    const seen = store.latestCursor();
    await desk.post(said, { text: "One more came." });
    const reply = await archive(seen);
    expect([reply.statusCode, reply.json().error]).toEqual([409, "new_messages"]);
    expect(isArchived()).toBe(false);
    expect((await list()).unread).toBe(2);
    // A step is nothing to read.
    const now = store.latestCursor();
    await desk.post(said, { step: "Looking" });
    expect((await archive(now)).statusCode).toBe(200);
  });

  test("leaves every thread among the titles, which say no word of what is in one", async () => {
    const { desk, store, said, archive } = await done();
    const other = await desk.say("Something else");
    store.nameThread(other.thread, "bot", { title: "Hut trip", icon: "🏕️" });
    await archive();
    const reply = await desk.person("GET", "/api/threads/titles");
    const at = expect.any(String);
    const cursor = expect.any(Number);
    expect(reply.json()).toEqual({
      threads: [
        {
          id: other.thread,
          title: "Hut trip",
          icon: "🏕️",
          updated_at: at,
          cursor,
          archived: false,
        },
        {
          id: said.thread,
          title: "Sort the receipts",
          icon: null,
          updated_at: at,
          cursor,
          archived: true,
        },
      ],
      as_of: store.latestCursor(),
    });
    expect((await desk.bot("GET", "/api/threads/titles")).statusCode).toBe(403);
  });

  test("is for what is there, and each side has its own routes", async () => {
    const { desk, said } = await done();
    const nobody = "0".repeat(20);
    for (const reply of [
      await desk.person("PUT", `/api/threads/${nobody}/archived`, { after: 0 }),
      await desk.person("DELETE", `/api/threads/${nobody}/archived`),
      await desk.bot("PUT", `/api/bot/threads/${nobody}/archived`, {}),
    ]) {
      expect(reply.statusCode).toBe(404);
    }
    const mine = `/api/threads/${said.thread}/archived`;
    expect((await desk.bot("PUT", mine, { after: 0 })).statusCode).toBe(403);
    const its = `/api/bot/threads/${said.thread}/archived`;
    expect((await desk.person("PUT", its, {})).statusCode).toBe(403);
    expect((await desk.person("PUT", mine, {})).statusCode).toBe(400);
  });
});

test("the archived threads are paged, the one archived last first", async () => {
  const { desk, store, said, ids, list } = await done();
  const all = [said.thread];
  for (const text of ["Two", "Three", "Four"]) all.push((await desk.say(text)).thread);
  const order = [all[2], all[0], all[3]] as string[];
  for (const id of order) store.archiveThread(id, "person", { person: PERSON });
  expect(await ids()).toEqual([all[1] ?? ""]);
  const first = await list("?archived=true&limit=2");
  expect(first.threads.map(({ id }) => id)).toEqual([order[2], order[1]] as string[]);
  expect(first.archived).toBe(3);
  const rest = await list(`?archived=true&limit=2&before=${first.next}`);
  expect(rest.threads.map(({ id }) => id)).toEqual([order[0] ?? ""]);
  expect(rest.next).toBeNull();
});

describe("it comes back", () => {
  test("with a message of the person's, in the same step", async () => {
    const { desk, store, said, ids, archive, types } = await done();
    await desk.say("Something else");
    await archive();
    const from = store.latestCursor();
    await desk.say("And the one from June?", said.thread);
    expect((await ids())[0]).toBe(said.thread);
    expect(types(from)).toEqual(["thread.unarchived", "message.created"]);
  });

  test("with a message of the bot's, which is unread and pushed as any other", async () => {
    const { desk, store, said, list, archive } = await done();
    store.addPushSubscription(PERSON, {
      endpoint: "https://push.example.com/a",
      p256dh: "x",
      auth: "y",
    });
    await archive();
    await desk.post(said, { text: "One more came in." });
    expect(await list()).toMatchObject({ archived: 0, unread: 1, unread_threads: [said.thread] });
    await Bun.sleep(20);
    expect(desk.pushed.map(({ payload }) => payload.body)).toEqual(["One more came in."]);
  });

  test("when the bot begins on something, and not with one more step of what it had begun", async () => {
    const { desk, said, archive, isArchived, store } = await done();
    await archive();
    const live = (await desk.post(said, { step: "Looking again" })).json() as Message;
    expect(isArchived()).toBe(false);
    await archive();
    await desk.post(said, { step: "Counting" });
    expect(isArchived()).toBe(true);
    await desk.post(said, { text: "All 15." });
    expect(isArchived()).toBe(false);
    const next = (await desk.post(said, { step: "And more" })).json() as Message;
    expect(next.id).not.toBe(live.id);
    await archive();
    store.stop(said.thread, next.id);
    expect(isArchived()).toBe(true);
  });

  test.each(["ask", "decisions", "step", "nudge"])("with an answer: %s", async (kind) => {
    const { desk, said, archive, isArchived } = await done();
    const cards = {
      ask: { kind, text: "Which?", why: "So." },
      decisions: {
        kind,
        title: "The folder",
        why: "I file tonight.",
        items: [{ statement: "By month" }, { statement: "On paper" }],
      },
      step: { kind, title: "Sign it", why: "Only you can." },
      nudge: { kind: "owed", what: "File them" },
    };
    const given = cards[kind as keyof typeof cards];
    const message = (await desk.post(said, { text: "Here:", cards: [given] })).json() as Message;
    await archive();
    expect(isArchived()).toBe(true);
    const [card] = message.cards;
    const reply =
      card?.kind === "ask"
        ? await desk.person("POST", `/api/asks/${card.ask.id}/answer`, { chosen: [], words: "A" })
        : card?.kind === "decisions"
          ? await desk.person("POST", `/api/decisions/${card.decisions.id}/answer`, { changed: [] })
          : card?.kind === "step"
            ? await desk.person("POST", `/api/steps/${card.step.id}/answer`, { answer: "done" })
            : card?.kind === "owed" &&
              (await desk.person("POST", `/api/owed/${card.owed.id}/nudge`));
    expect(reply && reply.statusCode).toBeLessThan(300);
    expect(isArchived()).toBe(false);
  });

  test("with an answer to an approval request, and not when a yes is taken back", async () => {
    const { ask, answer, app, person } = await deskIn("plain");
    const { request } = await ask(asks(1));
    const { store } = app;
    const isArchived = () => store.thread(request.thread, PERSON).archived !== null;
    store.archiveThread(request.thread, "person", { person: PERSON });
    await answer(request, [true]);
    expect(isArchived()).toBe(false);
    store.archiveThread(request.thread, "person", { person: PERSON });
    await person("POST", `/api/approvals/${request.id}/withdraw`, { action: "1" });
    expect(isArchived()).toBe(true);
  }, 20_000);

  test("and not with what is quiet", async () => {
    const { desk, store, said, answer, archive, isArchived } = await done();
    const reference = "https://github.com/example/trail/pull/12";
    await desk.post(said, {
      text: `See ${reference}`,
      cards: [
        { kind: "ask", text: "Which?", why: "So." },
        { kind: "owed", what: "File them" },
      ],
    });
    await archive();
    const open = store.openCards(said.thread).open;
    const [ask] = open.ask ?? [];
    const [owed] = open.owed ?? [];
    if (ask?.card.kind !== "ask" || owed?.card.kind !== "owed") throw new Error("No cards.");

    store.nameThread(said.thread, "bot", { title: "Receipts", icon: "🧾" });
    store.startWork(said.thread, { ref: "a", label: "Builder" });
    store.workEvent({ ref: "a", step: "Read a file" });
    store.endWork("a", "finished", "Done");
    store.withdrawAsk(ask.card.ask.id, "You said it");
    store.settleOwed(owed.card.owed.id, { state: "done", words: "Filed" });
    store.owe(said.thread, { what: "Scan them too" });
    store.markRead(PERSON, said.thread, store.latestCursor());
    store.setPresence({ state: "working" });
    store.markStage([said.id], "reading");
    store.setPresence({ state: "idle" });
    await desk.person("GET", `/api/threads/${said.thread}/messages`);
    await desk.person("GET", "/api/search?q=receipts");
    expect(store.message(said.thread, answer.id).text).toBe("All 14 are in.");
    expect(isArchived()).toBe(true);
  });
});

test("what is open in an archived thread still counts where all of it is listed", async () => {
  const { desk, said, archive } = await done();
  await desk.post(said, {
    text: "Two things.",
    cards: [
      { kind: "ask", text: "Which?", why: "So." },
      { kind: "owed", what: "File them" },
    ],
  });
  const open = async (needs: string) =>
    (await desk.person("GET", `/api/open?needs=${needs}`)).json();
  const [you, bot] = [(await open("you")) as NeedsYou, (await open("bot")) as Owing];
  expect([you.count, bot.count]).toEqual([1, 1]);
  await archive();
  expect(await open("you")).toEqual(you);
  expect(await open("bot")).toEqual(bot);
});

test("search finds archived threads and says so, unless it is told to leave them out", async () => {
  const { desk, archive } = await done();
  const other = await desk.say("Receipts from the train");
  await desk.startChat({ title: "Old receipts", text: "Nothing." });
  const found = async (query: string) => {
    const { hits } = (await desk.person("GET", `/api/search?${query}`)).json();
    return (hits as SearchHit[]).map(({ title, archived }) => [title, archived]);
  };
  await archive();
  const bot = desk.app.store.threads(PERSON).threads.find(({ title }) => title === "Old receipts");
  desk.app.store.archiveThread(bot?.id ?? "", "person", { person: PERSON });
  const kept = ["Receipts from the train", false];
  expect(await found("q=receipts")).toEqual([
    kept,
    ["Sort the receipts", true],
    ["Old receipts", true],
  ]);
  expect(await found("q=receipts&archived=false")).toEqual([kept]);
  expect(other.thread).toBeTruthy();
});

describe("the bot", () => {
  test("archives a thread with a reason in one line", async () => {
    const { desk, said, list, byBot } = await done();
    for (const reason of ["two\nlines", "hid\u200Bden", "x".repeat(201), ""]) {
      expect((await byBot({ reason })).statusCode).toBe(400);
    }
    const reply = await byBot({ reason: "All 14 are in" });
    const archived = { at: expect.any(String), by: "bot", reason: "All 14 are in" };
    expect(reply.json()).toEqual({ id: said.thread, title: "Sort the receipts", archived });
    expect(await list()).toMatchObject({ archived: 1, unread: 0 });
    const back = await desk.bot("DELETE", `/api/bot/threads/${said.thread}/archived`);
    expect(back.json()).toMatchObject({ archived: null });
  });

  test("is refused while something is open, which it is told", async () => {
    const { desk, store, said, byBot, isArchived } = await done();
    await desk.post(said, {
      text: "Two things.",
      cards: [
        { kind: "ask", text: "Which?", why: "So." },
        { kind: "owed", what: "File them" },
        { kind: "owed", what: "Scan them" },
      ],
    });
    store.startWork(said.thread, { ref: "a", label: "Builder" });
    const reply = await byBot();
    expect([reply.statusCode, reply.json().error]).toEqual([409, "still_open"]);
    expect(reply.json().message).toContain(
      "1 thing that needs the person, 2 things you owe, 1 worker at it",
    );
    expect(isArchived()).toBe(false);
  });

  test("finds archived threads only when it asks, or where something is open", async () => {
    const { desk, store, said } = await done();
    const owing = await desk.say("The map");
    await desk.post(owing, { text: "I will.", cards: [{ kind: "owed", what: "Draw it" }] });
    const plain = await desk.say("What is the weather?");
    const put = (id: string) => store.archiveThread(id, "person", { person: PERSON });
    put(owing.thread);
    put(said.thread);
    const found = async (query = "") =>
      ((await desk.bot("GET", `/api/bot/threads${query}`)).json().threads as BotThread[]).map(
        ({ id, owes, archived }) => [id, owes, archived?.by ?? null],
      );
    const open = [owing.thread, 1, "person"];
    const filed = [said.thread, 0, "person"];
    const listed = [plain.thread, 0, null];
    expect(await found()).toEqual([listed, open]);
    expect(await found("?archived=with")).toEqual([listed, open, filed]);
    expect(await found("?archived=only")).toEqual([filed, open]);
    expect(await found("?archived=only&limit=1")).toEqual([filed]);
  });
});

test("a store from before has no archived thread, and can have one", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("archived_at"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const id = "a".repeat(20);
  const at = "2026-01-05T12:00:00.000Z";
  old.run(
    "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, 1)",
    [id, at, at],
  );
  old.close();
  const store = new Store(dir);
  try {
    expect(store.threads(PERSON)).toMatchObject({ archived: 0, threads: [{ archived: null }] });
    store.archiveThread(id, "person", { person: PERSON });
    expect(store.threads(PERSON)).toMatchObject({ archived: 1, threads: [] });
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});

test("a backup brings back which threads were archived", async () => {
  const { desk, said, byBot, store } = await done();
  await byBot({ reason: "All 14 are in" });
  const { archived } = store.thread(said.thread, PERSON);
  const { path } = await makeBackup(desk.app.config.dataDir, join(tempDir(), "backups"));
  const restored = join(tempDir(), "data");
  await restoreBackup(path, restored);
  const copy = new Store(restored);
  try {
    expect(copy.thread(said.thread, PERSON).archived).toEqual(archived);
    expect(copy.threads(PERSON, { archived: true }).threads).toHaveLength(1);
  } finally {
    copy.close();
  }
});
