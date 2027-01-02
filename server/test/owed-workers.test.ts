import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BotOwed, BotWork, Message, Owed, Work } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/* The workers at what the bot owes: a link between two cards of a thread, from which nothing follows. */

const WHAT = "Write the title section into the grid spec";
const LABEL = "Builder: the title section";

/** A chat in which the bot promised these, on a Desk whose time moves only when it is told to. */
async function promised(...whats: string[]) {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const { store } = desk.app;
  const said = await desk.say("Agree on the grid");
  const cards = (whats.length ? whats : [WHAT]).map((what) => ({ kind: "owed", what }));
  const posted = (await desk.post(said, { text: "Agreed.", cards })).json() as Message;
  const ids = posted.cards.flatMap((card) => (card.kind === "owed" ? [card.owed.id] : []));
  const shown = (): { owed: Owed[]; work: Work[] } => {
    const all = store.messages(said.thread).messages.flatMap((message) => message.cards);
    return {
      owed: all.flatMap((card) => (card.kind === "owed" ? [card.owed] : [])),
      work: all.flatMap((card) => (card.kind === "work" ? [card.work] : [])),
    };
  };
  return {
    desk,
    store,
    said,
    posted,
    ids,
    id: ids[0] ?? "",
    shown,
    pass: (minutes: number) => void (now += minutes * 60_000),
    start: (body: object = {}, thread = said.thread) =>
      desk.bot("POST", `/api/bot/threads/${thread}/work`, {
        label: LABEL,
        kind: "builder",
        ref: "agent-1",
        ...body,
      }),
    links: (what: "link" | "unlink", owed: string[], ref = "agent-1") =>
      desk.bot("POST", `/api/bot/work/${what}`, { ref, owed }),
    changes: (from: number) =>
      store.changesAfter(from)?.map(({ type, subjects }) => [type, subjects.message]),
  };
}

const refusal = (reply: { statusCode: number; json: () => { error: string } }) => [
  reply.statusCode,
  reply.json().error,
];

describe("a link", () => {
  test("is made when the worker starts, and each card names the other", async () => {
    const { store, said, posted, ids, start, shown, changes } = await promised(WHAT, "Tell them");
    const from = store.latestCursor();
    const reply = await start({ message: said.id, owed: ids });
    expect(reply.statusCode).toBe(201);
    const { work } = reply.json() as { work: BotWork };
    expect(work.for).toEqual(
      ids.map((id, i) => ({
        id,
        message: posted.id,
        what: [WHAT, "Tell them"][i] ?? "",
        card: posted.cards[i]?.id ?? "",
      })),
    );
    const card = store.message(said.thread, said.id).cards[0]?.id ?? "";
    for (const owed of shown().owed) {
      expect(owed.workers).toEqual([
        {
          id: work.id,
          thread: said.thread,
          message: said.id,
          card,
          label: LABEL,
          kind: "builder",
          state: "running",
          started_at: "2026-01-05T12:00:00.000Z",
          ended_at: null,
          last_at: "2026-01-05T12:00:00.000Z",
          steps: 0,
          outcome: null,
          rev: work.rev,
        },
      ]);
    }
    // One notice for the message with both promises, and one for that with the work.
    expect(changes(from)).toEqual([
      ["message.changed", posted.id],
      ["work.changed", said.id],
    ]);
    expect(JSON.stringify(store.owing())).not.toContain("agent-1");
  });

  test("is made later, taken away, and made twice is once", async () => {
    const { store, id, start, links, shown, changes, posted } = await promised();
    await start();
    const before = shown();
    expect(before.owed[0]?.workers).toEqual([]);
    const from = store.latestCursor();
    expect((await links("link", [id])).json().work.for).toMatchObject([{ id, what: WHAT }]);
    // Both cards are on one message, which is told of once.
    expect(changes(from)).toEqual([["work.changed", posted.id]]);
    const linked = shown();
    expect(linked.owed[0]?.workers).toHaveLength(1);
    expect(linked.owed[0]?.rev).toBeGreaterThan(before.owed[0]?.rev ?? 0);
    expect(linked.work[0]?.rev).toBeGreaterThan(before.work[0]?.rev ?? 0);

    const then = store.latestCursor();
    expect((await links("link", [id])).statusCode).toBe(200);
    expect(store.latestCursor()).toBe(then);
    expect((await links("unlink", [id])).json().work.for).toEqual([]);
    const gone = shown();
    expect(gone.owed[0]).toMatchObject({ state: "open", workers: [] });
    // An older copy is known by the number also when there is less on the card.
    expect(gone.owed[0]?.rev).toBeGreaterThan(linked.owed[0]?.rev ?? 0);
    expect(gone.work[0]?.rev).toBeGreaterThan(linked.work[0]?.rev ?? 0);
    const last = store.latestCursor();
    expect((await links("unlink", [id])).statusCode).toBe(200);
    expect(store.latestCursor()).toBe(last);
  });

  test("goes from one promise to several workers, in the order they started", async () => {
    const { id, start, shown, desk } = await promised();
    await start({ owed: [id] });
    await start({ ref: "agent-2", label: "Reviewer", owed: [id] });
    expect(shown().owed[0]?.workers.map(({ label }) => label)).toEqual([LABEL, "Reviewer"]);
    const { owed } = (await desk.bot("GET", "/api/bot/owed")).json() as { owed: BotOwed[] };
    expect(owed[0]?.workers.map(({ state }) => state)).toEqual(["running", "running"]);
  });

  test("is made by a start that is repeated, and nothing else of the work changes", async () => {
    const { id, start, shown } = await promised();
    await start();
    const again = await start({ label: "Another", owed: [id] });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ repeated: true, work: { label: LABEL, for: [{ id }] } });
    expect(shown().work).toHaveLength(1);
  });

  test("is for the bot to make, and is no news", async () => {
    const { desk, store, said, id, start, links } = await promised();
    store.markRead(PERSON, said.thread, store.latestCursor());
    const { cursor, updated_at } = store.thread(said.thread, PERSON);
    for (const what of ["link", "unlink"]) {
      const body = { ref: "agent-1", owed: [id] };
      expect((await desk.person("POST", `/api/bot/work/${what}`, body)).statusCode).toBe(403);
    }
    await start({ owed: [id] });
    await links("unlink", [id]);
    expect(store.thread(said.thread, PERSON)).toMatchObject({ unread: 0, cursor, updated_at });
  });
});

describe("it is refused, and nothing is changed,", () => {
  test("for what is unknown, settled or in another thread", async () => {
    const { desk, store, said, ids, start, links, shown } = await promised(WHAT, "Tell them");
    const [open = "", closed = ""] = ids;
    store.settleOwed(closed, { state: "done", words: "They know" });
    const other = await desk.say("Plan the trip");
    const there = store.owe(other.thread, { what: "Look at the map" }).id;
    const from = store.latestCursor();
    const wrong = [
      ["f".repeat(20), 404, "not_found"],
      [closed, 409, "already_settled"],
      [there, 409, "other_thread"],
    ] as const;
    for (const [id, status, code] of wrong) {
      expect(refusal(await start({ owed: [open, id] }))).toEqual([status, code]);
    }
    expect(store.latestCursor()).toBe(from);
    expect(store.openWork()).toEqual([]);

    await start();
    for (const [id, status, code] of wrong) {
      expect(refusal(await links("link", [open, id]))).toEqual([status, code]);
    }
    expect(shown().owed.flatMap(({ workers }) => workers)).toEqual([]);
    expect(refusal(await links("link", [open], "agent-9"))).toEqual([404, "not_found"]);
    expect(refusal(await links("unlink", ["f".repeat(20)]))).toEqual([404, "not_found"]);
    expect((await links("link", [])).statusCode).toBe(400);
    expect((await links("link", ["x"])).statusCode).toBe(400);
    // The thread of the work counts, and not the one a repeated start names.
    expect(refusal(await start({ owed: [there] }, other.thread))).toEqual([409, "other_thread"]);
    expect(store.openWork(said.thread)).toHaveLength(1);
  });
});

describe("no end of a worker changes what is owed", () => {
  test.each(["finished", "failed", "stopped"] as const)("when it %s", async (state) => {
    const { desk, store, said, posted, id, start, shown, changes } = await promised();
    await start({ message: said.id, owed: [id] });
    const before = shown().owed[0];
    const from = store.latestCursor();
    await desk.bot("POST", "/api/bot/work/end", { ref: "agent-1", state, outcome: "See there" });
    const after = shown().owed[0];
    expect(after).toEqual({
      ...(before as Owed),
      rev: (before?.rev ?? 0) + 1,
      workers: [expect.objectContaining({ state, outcome: "See there" })],
    });
    expect(after?.state).toBe("open");
    expect(store.owing().count).toBe(1);
    expect(changes(from)).toEqual([
      ["message.changed", posted.id],
      ["work.changed", said.id],
    ]);
  });

  test("when the Desk stops it after a day of silence", async () => {
    const { desk, id, start, shown, pass } = await promised();
    await start({ owed: [id] });
    pass(25 * 60);
    desk.app.work.endSilent();
    expect(shown().owed[0]).toMatchObject({ state: "open", workers: [{ state: "stopped" }] });
  });

  test("and settling it ends no worker, which still says what it was for", async () => {
    const { store, id, start, shown } = await promised();
    await start({ owed: [id] });
    store.settleOwed(id, { state: "dropped", words: "No need" });
    expect(shown().work[0]).toMatchObject({ state: "running", for: [{ id }] });
  });
});

test("a wait is told to the card of what is owed, and a step is not", async () => {
  const { desk, store, said, posted, id, start, shown, changes } = await promised();
  await start({ message: said.id, owed: [id] });
  const from = store.latestCursor();
  const event = (body: object) =>
    desk.bot("POST", "/api/bot/work/event", { ref: "agent-1", ...body });
  await event({ step: "Read grid.md" });
  expect(changes(from)).toEqual([["work.stepped", said.id]]);
  await Bun.sleep(1100);
  const then = store.latestCursor();
  await event({ state: "waiting" });
  expect(changes(then)).toEqual([
    ["message.changed", posted.id],
    ["work.changed", said.id],
  ]);
  expect(shown().owed[0]?.workers[0]).toMatchObject({ state: "waiting", steps: 1 });
});

test("a card that names its worker by the key is linked to it, unless the bot takes that back", async () => {
  const { store, said, start, links, shown } = await promised();
  const { id } = store.owe(said.thread, { what: "Review it", ref: "agent-1" });
  await start();
  const workers = () => shown().owed.find((owed) => owed.id === id)?.workers ?? [];
  expect(workers()).toHaveLength(1);
  store.endWork("agent-1", "finished");
  await start();
  expect(workers().map(({ state }) => state)).toEqual(["finished", "running"]);
  // And one that comes after its worker.
  const late = store.owe(said.thread, { what: "Tell them", ref: "agent-1" });
  expect(late.workers.map(({ state }) => state)).toEqual(["running"]);

  await links("unlink", [id]);
  store.endWork("agent-1", "finished");
  await start();
  expect(workers().map(({ state }) => state)).toEqual(["finished"]);
});

test("a backup holds the links", async () => {
  const { desk, store, said, ids, start } = await promised(WHAT, "Tell them");
  await start({ owed: ids });
  await start({ ref: "agent-2", label: "Reviewer", owed: ids.slice(0, 1) });
  store.endWork("agent-1", "finished", "Ready for your review");
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to);
  try {
    expect(restored.messages(said.thread)).toEqual(store.messages(said.thread));
    expect(restored.owing()).toEqual(store.owing());
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there were links opens in place, with the worker each card was shown with", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE owed_workers"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const thread = "a".repeat(20);
  const message = "b".repeat(20);
  const at = "2026-01-05T12:00:00.000Z";
  old.run(
    "INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES (?, 'Old', ?, ?, 1)",
    [thread, at, at],
  );
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'bot', 'Next', ?)",
    [message, thread, at],
  );
  const owed = { named: "c".repeat(20), alone: "d".repeat(20) };
  for (const [id, ref] of [
    [owed.named, "agent-1"],
    [owed.alone, null],
  ]) {
    old.run(
      "INSERT INTO owed (id, thread_id, message_id, what, ref, at, state) VALUES (?, ?, ?, 'Look', ?, ?, 'open')",
      [id ?? "", thread, message, ref ?? null, at],
    );
  }
  for (const [id, state] of [
    ["1".repeat(20), "finished"],
    ["2".repeat(20), "running"],
  ]) {
    old.run(
      `INSERT INTO work (id, thread_id, message_id, label, ref, state, started_at, last_at, ended_at)
       VALUES (?, ?, ?, 'Builder', 'agent-1', ?, ?, ?, ?)`,
      [id ?? "", thread, message, state ?? "", at, at, state === "finished" ? at : null],
    );
  }
  old.close();
  const store = new Store(dir);
  try {
    const all = store.owedForBot(1, {});
    const workersOf = (id: string) => all.find((one) => one.id === id)?.workers.map((w) => w.id);
    expect(workersOf(owed.named)).toEqual(["2".repeat(20)]);
    expect(workersOf(owed.alone)).toEqual([]);
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
