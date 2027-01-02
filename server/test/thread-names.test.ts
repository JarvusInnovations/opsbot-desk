import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BotThread, ThreadList, ThreadNames } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { threadIcon, threadTitle } from "../src/store/naming.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir } from "./helpers.ts";

/* What a thread is called, by whom, and who gives way. */

const AUTO = { title_by: "auto", icon: null, icon_by: "auto" } as const;

async function started() {
  const desk = await TestDesk.start();
  const asked = await desk.say("Can we go to the hut in May? I have two weekends.");
  const at = `/api/threads/${asked.thread}`;
  const names = async (): Promise<ThreadNames> => {
    const { title, title_by, icon, icon_by } = (await desk.person("GET", at)).json();
    return { title, title_by, icon, icon_by };
  };
  return {
    desk,
    asked,
    names,
    byBot: (body: object) => desk.bot("PATCH", `/api/bot/threads/${asked.thread}`, body),
    byPerson: (body: object) => desk.person("PATCH", at, body),
  };
}

describe("one emoji", () => {
  test("is taken whole, however many characters it has", () => {
    const taken = ["🚲", "🇨🇭", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "👍🏽", "👩🏽‍🚀", "👨‍👩‍👧‍👦", "🏳️‍🌈", "1️⃣", "❤️", "🏕️"];
    for (const icon of taken) expect(threadIcon(icon)).toBe(icon);
    expect(threadIcon(" 🚲 ")).toBe("🚲");
  });

  test("one that can also be drawn as text is kept as a picture", () => {
    expect(threadIcon("\u2764")).toBe("\u2764\uFE0F");
  });

  test("anything else is refused", () => {
    const refused = [
      "",
      " ",
      "a",
      "1",
      "#",
      "hut",
      "🚲🚲",
      "🚲 🚲",
      "🚲a",
      "\u{1F1E8}", // Half a flag.
      "\u{1F1FD}\u{1F1FD}", // A flag of nowhere.
      "🐶\u200D🐱", // Joined, and drawn as two.
      "👍🏽🏽",
      "🚲\u200B",
      "🚲\u202E",
      "\u200D",
      "\uFE0F",
      "\uD83D",
    ];
    for (const icon of refused) expect(() => threadIcon(icon)).toThrow("exactly one emoji");
  });
});

describe("a title", () => {
  test("is one trimmed line, and may have emoji in it", () => {
    expect(threadTitle("  Hut trip  in May ")).toBe("Hut trip in May");
    expect(threadTitle("Hut 👩🏽‍🚀 ❤️")).toBe("Hut 👩🏽‍🚀 ❤️");
    expect(threadTitle("🚲".repeat(80))).toHaveLength(160);
  });

  test("is refused when it is empty, too long, or hides something", () => {
    for (const title of ["", "  ", "x".repeat(81)]) {
      expect(() => threadTitle(title)).toThrow("1 to 80");
    }
    for (const title of ["a\nb", "a\u200Bb", "a\u202Eb", "a\u00A0b", "a\u200Db", "a\uFE0Fb"]) {
      expect(() => threadTitle(title)).toThrow("cannot be seen");
    }
  });
});

describe("who set it", () => {
  test("a thread of the person's starts with its first sentence and no icon", async () => {
    const { names } = await started();
    expect(await names()).toEqual({ title: "Can we go to the hut in May?", ...AUTO });
  });

  test("a thread of the bot's is named by the bot", async () => {
    const { desk } = await started();
    const start = (body: object) => desk.startChat({ text: "Hi", ...body });
    const { thread } = (await start({ title: "Nightly report", icon: "🌙" })).json();
    expect((await desk.person("GET", `/api/threads/${thread}`)).json()).toMatchObject({
      title: "Nightly report",
      title_by: "bot",
      icon: "🌙",
      icon_by: "bot",
    });
    expect((await start({ title: "Nightly", icon: "moon" })).statusCode).toBe(400);
    expect((await start({ title: "x".repeat(81) })).statusCode).toBe(400);
    expect(desk.app.store.threads(PERSON).threads).toHaveLength(2);
  });

  test("the bot sets, changes and clears what nobody holds", async () => {
    const { names, byBot } = await started();
    const reply = await byBot({ title: "Hut trip", icon: "🏕️" });
    expect(reply.statusCode).toBe(200);
    const set = { title: "Hut trip", title_by: "bot", icon: "🏕️", icon_by: "bot" } as const;
    expect(reply.json()).toMatchObject(set);
    expect(await names()).toEqual(set);
    await byBot({ icon: null });
    expect(await names()).toEqual({ ...set, icon: null, icon_by: "auto" });
  });

  test("what the person set wins, and a refused change changes nothing", async () => {
    const { names, byBot, byPerson } = await started();
    await byBot({ title: "Hut trip", icon: "🏕️" });
    await byPerson({ title: "May at the hut" });
    const reply = await byBot({ title: "Hut", icon: "🚲" });
    expect(reply.statusCode).toBe(409);
    expect(reply.json()).toMatchObject({
      error: "held_by_person",
      held: ["title"],
      message: "The person set the title of this thread. Nothing was changed.",
    });
    expect(await names()).toMatchObject({ title: "May at the hut", icon: "🏕️" });
    // The other one is still the bot's.
    expect((await byBot({ icon: "🚲" })).statusCode).toBe(200);
    await byPerson({ icon: "⚓" });
    expect((await byBot({ title: "Hut", icon: null })).json().held).toEqual(["title", "icon"]);
    expect(await names()).toEqual({
      title: "May at the hut",
      title_by: "person",
      icon: "⚓",
      icon_by: "person",
    });
  });

  test("given back, it is what the bot had set, or else as at the start", async () => {
    const { names, byBot, byPerson } = await started();
    const first = await names();
    await byPerson({ title: "Mine", icon: "⚓" });
    await byPerson({ back: ["title", "icon"] });
    expect(await names()).toEqual(first);
    await byBot({ title: "Hut trip", icon: "🏕️" });
    await byPerson({ title: "Mine", icon: "⚓" });
    await byPerson({ back: ["icon"] });
    expect(await names()).toMatchObject({ title: "Mine", icon: "🏕️", icon_by: "bot" });
    await byPerson({ back: ["title"] });
    expect(await names()).toMatchObject({ title: "Hut trip", title_by: "bot" });
    expect((await byBot({ title: "Hut trip in May" })).statusCode).toBe(200);
  });

  test("no icon is a choice of the person's that the bot cannot undo", async () => {
    const { names, byBot, byPerson } = await started();
    await byBot({ icon: "🏕️" });
    await byPerson({ icon: null });
    expect(await names()).toMatchObject({ icon: null, icon_by: "person" });
    expect((await byBot({ icon: "🏕️" })).json().held).toEqual(["icon"]);
  });

  test("refuses what is no title or icon, and who may not", async () => {
    const { desk, asked, names, byBot, byPerson } = await started();
    const before = await names();
    for (const body of [{}, { title: "" }, { icon: "" }, { icon: "ab" }, { title: "a\nb" }]) {
      expect((await byBot(body)).statusCode).toBe(400);
    }
    for (const body of [{}, { title: " " }, { icon: "🚲🚲" }, { back: ["cursor"] }]) {
      expect((await byPerson(body)).statusCode).toBe(400);
    }
    expect(await names()).toEqual(before);
    const other = `/api/bot/threads/${"0".repeat(20)}`;
    expect((await desk.bot("PATCH", other, { title: "x" })).statusCode).toBe(404);
    const atPersons = `/api/threads/${asked.thread}`;
    expect((await desk.bot("PATCH", atPersons, { title: "x" })).statusCode).toBe(403);
  });
});

describe("a change", () => {
  test("is a quiet notice: no new place, nothing unread, no push, no message", async () => {
    const { desk, asked, byBot, byPerson } = await started();
    desk.app.store.addPushSubscription(PERSON, {
      endpoint: "https://push.example.com/a",
      p256dh: "x",
      auth: "y",
    });
    const later = await desk.say("Something else");
    const list = async () => (await desk.person("GET", "/api/threads")).json() as ThreadList;
    const before = await list();
    const cursor = desk.app.store.latestCursor();
    await byBot({ title: "Hut trip", icon: "🏕️" });
    await byBot({ title: "Hut trip" });
    await byPerson({ icon: "⚓" });
    const notices = desk.app.store.changesAfter(cursor) ?? [];
    expect(notices.map(({ type, subjects }) => [type, subjects])).toEqual([
      ["thread.named", { thread: asked.thread }],
      ["thread.named", { thread: asked.thread }],
    ]);
    const after = await list();
    expect(after.threads.map(({ id }) => id)).toEqual([later.thread, asked.thread]);
    expect(after.unread).toBe(before.unread);
    expect(after.threads[1]).toEqual({
      ...before.threads[1],
      title: "Hut trip",
      title_by: "bot",
      icon: "⚓",
      icon_by: "person",
    } as never);
    expect(desk.pushed).toEqual([]);
  });

  test("the icon is before the title of a push", async () => {
    const { desk, asked, byBot } = await started();
    desk.app.store.addPushSubscription(PERSON, {
      endpoint: "https://push.example.com/a",
      p256dh: "x",
      auth: "y",
    });
    await byBot({ title: "Hut trip" });
    await desk.post(asked, { text: "Booked." });
    await byBot({ icon: "🏕️" });
    await desk.post(asked, { text: "And the train." });
    await Bun.sleep(20);
    expect(desk.pushed.map(({ payload }) => payload.title)).toEqual(["Hut trip", "🏕️ Hut trip"]);
  });
});

test("the bot's list has the latest threads, and older ones where something is open", async () => {
  const { desk, asked, byBot, byPerson } = await started();
  await byBot({ title: "Hut trip", icon: "🏕️" });
  await byPerson({ title: "May at the hut" });
  await desk.post(asked, {
    cards: [
      { kind: "ask", text: "Which?", why: "It fills up." },
      { kind: "step", title: "Call the hut", why: "They take no mail." },
    ],
  });
  const busy = await desk.say("Fix the legend");
  desk.app.store.startWork(busy.thread, { ref: "a", label: "Builder" });
  const quiet = await desk.say("What is the weather?");
  const last = await desk.say("And tomorrow?");
  const list = async (query = "") =>
    (await desk.bot("GET", `/api/bot/threads${query}`)).json().threads as BotThread[];
  expect((await list()).map(({ id }) => id)).toEqual([
    last.thread,
    quiet.thread,
    busy.thread,
    asked.thread,
  ]);
  const short = await list("?limit=1");
  expect(short.map(({ id }) => id)).toEqual([last.thread, busy.thread, asked.thread]);
  expect(short[1]).toMatchObject({ needs: 0, work: 1, ...AUTO });
  expect(short[2]).toEqual({
    id: asked.thread,
    title: "May at the hut",
    title_by: "person",
    icon: "🏕️",
    icon_by: "bot",
    updated_at: expect.any(String),
    needs: 2,
    work: 0,
    owes: 0,
    archived: null,
    started_by: "person",
    topic: null,
  });
  expect((await desk.person("GET", "/api/bot/threads")).statusCode).toBe(403);
});

test("a store from before keeps its titles, as nobody's, and has no icons", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, "desk.sqlite"), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("ADD COLUMN person_title"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const at = "2026-05-01T10:00:00.000Z";
  const id = "a".repeat(20);
  const long = "An old title ".repeat(15).trim();
  old.run("INSERT INTO threads VALUES (?, ?, ?, ?, 1)", [id, long, at, at]);
  old.close();
  const store = new Store(dir);
  try {
    expect(store.thread(id, PERSON)).toMatchObject({ title: long, updated_at: at, ...AUTO });
    store.nameThread(id, "person", { title: "New" });
    expect(store.nameThread(id, "person", { title: null })).toMatchObject({ title: long });
  } finally {
    store.close();
  }
});

test("a backup brings back what each of them set", async () => {
  const { desk, asked, byBot, byPerson } = await started();
  await byBot({ title: "Hut trip", icon: "🏕️" });
  await byPerson({ title: "May at the hut", icon: null });
  const { dataDir } = desk.app.config;
  const { path } = await makeBackup(dataDir, join(tempDir(), "backups"));
  const restored = join(tempDir(), "data");
  await restoreBackup(path, restored);
  const store = new Store(restored);
  try {
    expect(store.thread(asked.thread, PERSON)).toMatchObject({
      title: "May at the hut",
      title_by: "person",
      icon: null,
      icon_by: "person",
    });
    expect(store.nameThread(asked.thread, "person", { title: null, icon: null })).toMatchObject({
      title: "Hut trip",
      icon: "🏕️",
    });
  } finally {
    store.close();
  }
});
