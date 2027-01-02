import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  Message,
  OpenCards,
  StepAnswer,
  ThreadList,
  ThreadSummary,
  YourStep,
} from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { looksSecret } from "../src/secrets.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/* A step only the person can take: its answers, the bot's check, and when it needs them. */

const TOKEN = {
  kind: "step",
  title: "Create a token that can read the trail repository",
  why: "The map shows how its pull requests stand.",
  waits: "The states on the map",
  how: [
    "Open [the token page](https://example.com/tokens) and choose New.",
    "Give it read access to example/trail.",
  ],
  link: "https://example.com/tokens/new",
  copy: [{ label: "The name to give it", text: "trail-map" }],
  returns: "The path of the file you saved it in",
  due: "2026-01-09",
};
const CALL = { kind: "step", title: "Call the hut", why: "They take no mail." };
const HOUR = 60 * 60_000;
/** Noon in New York. */
const START = Date.parse("2026-01-05T17:00:00Z");
/** A day there, and when it begins. */
const on = (day: number) => ({
  day: `2026-01-${String(day).padStart(2, "0")}`,
  until: `2026-01-${String(day).padStart(2, "0")}T05:00:00.000Z`,
});
/** What looks like a token and is none. In parts, so that no scanner takes it for one. */
const FAKE = ["ghp", "0000example0000example0000"].join("_");

/** A chat in which the bot put these, on a Desk whose time moves only when it is told to. */
async function waiting(...cards: object[]) {
  let now = START;
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const said = await desk.say("Show the states on the map");
  const reply = await desk.post(said, { cards: cards.length ? cards : [CALL] });
  const posted = reply.json() as Message;
  if (reply.statusCode !== 201) throw new Error(reply.body);
  const steps = posted.cards.flatMap((card) => (card.kind === "step" ? [card.step] : []));
  const [first] = steps;
  if (!first) throw new Error(reply.body);
  return {
    desk,
    store: desk.app.store,
    said,
    posted,
    steps,
    first,
    later: (hours: number) => void (now += hours * HOUR),
    answer: (body: object, id = first.id) => desk.person("POST", `/api/steps/${id}/answer`, body),
    check: (ok: boolean, text: string, id = first.id) =>
      desk.bot("POST", `/api/bot/steps/${id}/check`, { ok, text }),
    withdraw: (body: object = {}) => desk.bot("POST", `/api/bot/steps/${first.id}/withdraw`, body),
    open: async () =>
      (await desk.person("GET", `/api/threads/${said.thread}/open`)).json() as OpenCards,
    needs: async () => {
      const { threads } = (await desk.person("GET", "/api/threads")).json() as ThreadList;
      const alone = (
        await desk.person("GET", `/api/threads/${said.thread}`)
      ).json() as ThreadSummary;
      expect(alone.needs).toEqual(threads[0]?.needs ?? null);
      return alone.needs;
    },
    answered: async () =>
      (await desk.bot("GET", "/api/bot/steps/answered?since=2020-01-01T00:00:00Z")).json()
        .answered as { step: YourStep; answer: StepAnswer; title: string; answers: string[] }[],
  };
}
const NEEDED = { asks: 0, steps: 1, later: [], approvals: [] };

describe("a step for the person", () => {
  test("holds all that was said with it, and needs them", async () => {
    const { said, posted, first, open, needs } = await waiting(TOKEN);
    const { kind: _, ...asked } = TOKEN;
    expect(first).toEqual({
      ...asked,
      returns_optional: false,
      id: first.id,
      thread: said.thread,
      message: posted.id,
      asked_at: new Date(START).toISOString(),
      answers: [],
      withdrawn: null,
      record: null,
      looked: null,
    });
    expect(await open()).toMatchObject({ count: 1, open: { step: [{ message: posted.id }] } });
    expect(await needs()).toEqual(NEEDED);
  });

  test("needs a title and a why, and no more", async () => {
    const { first } = await waiting();
    expect(first).toMatchObject({ waits: null, how: [], link: null, copy: [], returns: null });
  });

  test("is what the list and the notification say of a message with no words", async () => {
    const { desk, said } = await waiting();
    expect(desk.app.store.thread(said.thread, PERSON).last?.text).toBe("Your step: Call the hut");
    await desk.person("PUT", "/api/push", {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "a".repeat(40), auth: "b".repeat(20) },
    });
    await desk.post(said, { cards: [CALL] });
    for (let i = 0; i < 50 && !desk.pushed.length; i++) await Bun.sleep(10);
    expect(desk.pushed[0]?.payload.body).toBe("Your step: Call the hut");
  });

  test.each<[object, string]>([
    [{ title: "Call\u200b the hut" }, "title must be one line"],
    [{ title: "Call\nthe hut" }, "title must be one line"],
    [{ title: undefined }, "must have required property 'title'"],
    [{ why: undefined }, "must have required property 'why'"],
    [{ why: "So\u202e.os" }, "why must be words"],
    [{ waits: "The\u2066 map" }, "waits must be words"],
    [{ how: ["Open\u00a0it"] }, "how/0 must be one line"],
    [{ how: ["Run `npm test"] }, "how/0 must have a pair for each backtick"],
    [{ why: "`a`b`" }, "why must have a pair for each backtick"],
    [{ waits: "The `` job" }, "waits must have a pair for each backtick"],
    [{ why: "`a\nb`" }, "why must have a pair for each backtick"],
    [{ how: Array.from({ length: 10 }, () => "Wait") }, "how must NOT have more than 9"],
    [{ link: "http://example.com" }, "link must be an https address"],
    [{ link: "javascript:alert(1)" }, "link must be an https address"],
    [{ copy: [{ label: "A", text: "rm\u200b -r" }] }, "copy/0/text must be words"],
    [{ copy: [{ label: "A" }] }, "must have required property 'text'"],
    [{ copy: Array.from({ length: 6 }, () => ({ label: "A", text: "b" })) }, "more than 5"],
    [{ returns: "The\tpath" }, "returns must be one line"],
    [{ returns_optional: true }, "must have property returns"],
    [{ returns: "A note", returns_optional: "yes" }, "returns_optional must be boolean"],
    [{ due: "2026-02-30" }, "due must be a day"],
    [{ due: "2026-01-09T12:00" }, "due must be a day"],
    [{ due: "soon" }, "due must be a day"],
    [{ approve: true }, "must NOT have additional properties"],
  ])("with %j is refused, and says what is wrong", async (change, why) => {
    const desk = await TestDesk.start();
    const said = await desk.say("Plan the trip");
    const reply = await desk.post(said, { cards: [{ ...CALL, ...change }] });
    expect([reply.statusCode, reply.json().message]).toEqual([400, expect.stringContaining(why)]);
  });

  test("keeps a text to copy as it is, without an end that would run it when it is pasted", async () => {
    const text = "\n  key: 1\n\tother: <b>2</b>\n\n";
    const { first } = await waiting({ ...CALL, copy: [{ label: "The lines", text }] });
    expect(first.copy[0]?.text).toBe("  key: 1\n\tother: <b>2</b>");
  });

  test("is not answered by a message", async () => {
    const { desk, said, open } = await waiting();
    await desk.say("I called them", said.thread);
    expect((await open()).count).toBe(1);
  });
});

describe("a text the bot asked for", () => {
  const NOTE = { ...CALL, returns: "Anything they said", returns_optional: true };

  test("can be left out of a done when it is optional, and is null then", async () => {
    const { first, answer, answered } = await waiting(NOTE);
    expect(first).toMatchObject({ returns: "Anything they said", returns_optional: true });
    expect((await answer({ answer: "done" })).statusCode).toBe(200);
    expect((await answered())[0]?.answer).toMatchObject({ answer: "done", value: null });
  });

  test("arrives when it is optional and given, and is refused when it looks like a token", async () => {
    const { answer, answered } = await waiting(NOTE);
    const refused = await answer({ answer: "done", value: FAKE });
    expect(refused.json()).toMatchObject({ error: "looks_secret" });
    expect(await answered()).toEqual([]);
    expect((await answer({ answer: "done", value: "Ring twice" })).statusCode).toBe(200);
    expect((await answered())[0]?.answer.value).toBe("Ring twice");
  });

  test("is required when the bot does not say, also on a step from before it could", async () => {
    const { desk, store, said, posted, answer } = await waiting({ ...CALL, returns: "The day" });
    expect((await answer({ answer: "done" })).json().message).toBe("The bot needs this: The day");
    const db = new Database(join(desk.app.config.dataDir, DB_FILE));
    db.run("UPDATE your_steps SET body = json_remove(body, '$.returns_optional')");
    db.close();
    expect(store.message(said.thread, posted.id).cards).toMatchObject([
      { step: { returns: "The day", returns_optional: false } },
    ]);
    expect((await answer({ answer: "done" })).statusCode).toBe(400);
  });
});

describe("an answer", () => {
  test("is the person's alone, and wakes the loop with its own id", async () => {
    const { desk, store, first, posted, said, answer, answered, open, needs } =
      await waiting(TOKEN);
    const body = { answer: "done", value: "~/.config/trail/token", words: "  It ends in May. " };
    const url = `/api/steps/${first.id}/answer`;
    expect((await desk.bot("POST", url, body)).statusCode).toBe(403);
    const from = store.latestCursor();
    const reply = await answer(body);
    expect(reply.statusCode).toBe(200);
    const [given] = (reply.json() as YourStep).answers;
    expect(given).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{20}$/),
      number: 1,
      at: new Date(START).toISOString(),
      by: PERSON,
      answer: "done",
      words: "It ends in May.",
      value: "~/.config/trail/token",
      day: null,
      until: null,
      check: null,
      merge: null,
      stage: { name: "sent", at: new Date(START).toISOString() },
    });
    const subjects = { thread: said.thread, message: posted.id };
    expect(store.changesAfter(from)).toMatchObject([
      { type: "message.changed", subjects },
      { type: "step.answered", subjects },
    ]);
    expect(await answered()).toMatchObject([
      {
        step: { id: first.id },
        answer: { id: given?.id },
        title: "Show the states on the map",
        answers: [posted.id],
      },
    ]);
    expect(JSON.parse((await desk.wakeLines()).at(-1) ?? "")).toEqual({
      at: given?.at,
      thread: said.thread,
      message: posted.id,
      step: { id: first.id, answer: given?.id, number: 1 },
    });
    // Done and not checked: it needs them no more, and is not answered twice.
    expect((await open()).count).toBe(0);
    expect(await needs()).toBeNull();
    const again = await answer(body);
    expect([again.statusCode, again.json().error]).toEqual([409, "already_answered"]);
  });

  test("that it cannot be done says what is in the way, and closes the card", async () => {
    const { answer, open, needs, check, withdraw } = await waiting();
    expect((await answer({ answer: "cant", words: " " })).statusCode).toBe(400);
    const reply = await answer({ answer: "cant", words: "Nobody picks up" });
    expect(reply.json().answers[0]).toMatchObject({ answer: "cant", words: "Nobody picks up" });
    expect(await open()).toEqual({ count: 0, open: {}, later: [] });
    expect(await needs()).toBeNull();
    expect((await answer({ answer: "done" })).json().error).toBe("already_answered");
    expect((await check(true, "They know")).json().error).toBe("not_done");
    expect((await withdraw()).json().error).toBe("already_answered");
  });

  test.each<[object, object]>([
    [CALL, {}],
    [CALL, { answer: "maybe" }],
    [CALL, { answer: "done", value: "/tmp/x" }],
    [CALL, { answer: "done", ...on(7) }],
    [CALL, { answer: "done", approve: true }],
    [TOKEN, { answer: "done" }],
    [TOKEN, { answer: "done", value: " " }],
    [TOKEN, { answer: "done", value: "/tmp/\u200bx" }],
    [TOKEN, { answer: "cant", words: "No", value: "/tmp/x" }],
    [CALL, { answer: "later" }],
    [CALL, { answer: "later", day: "2026-01-07" }],
    [CALL, { answer: "later", ...on(7), day: "2026-01-09" }],
    [CALL, { answer: "later", day: "2026-02-30", until: "2026-03-02T05:00:00Z" }],
    // Today, which has begun already, and a day too far away.
    [CALL, { answer: "later", ...on(5) }],
    [CALL, { answer: "later", day: "2027-02-01", until: "2027-02-01T05:00:00Z" }],
  ])("that is none is refused (%#)", async (card, body) => {
    const { answer, open } = await waiting(card);
    expect((await answer(body)).statusCode).toBe(400);
    expect((await open()).count).toBe(1);
  });

  test("with what looks like a credential is refused with the reason, and is not kept", async () => {
    const { answer, open, first, store } = await waiting(TOKEN);
    for (const body of [
      { answer: "done", value: FAKE },
      { answer: "done", value: `~/keys/${FAKE}` },
      { answer: "done", value: "/tmp/x", words: `It is ${FAKE}` },
      { answer: "cant", words: FAKE },
    ]) {
      const reply = await answer(body);
      expect([reply.statusCode, reply.json().error]).toEqual([400, "looks_secret"]);
      expect(reply.json().message).toContain("give the file’s path");
      expect(reply.body).not.toContain(FAKE);
    }
    expect((await open()).count).toBe(1);
    expect(store.openCards(first.thread).open.step?.[0]?.card).toMatchObject({
      step: { answers: [] },
    });
  });

  test.each([
    ["~/.config/npm_token", false],
    ["/home/sam/keys/github_pat_readonly.txt", false],
    [String.raw`C:\keys\npm_token.txt`, false],
    ["~/npm_settings/2026/trail-map-key-1", false],
    ["I saved it in ~/.config/npm_token.", false],
    ["The task-list and the desk-drawer", false],
    ["github_pat_readonly", true],
    [`token=${FAKE}`, true],
    [`https://example.com/${FAKE}`, true],
  ])("%s looks like one: %p", (text, is) => {
    expect(looksSecret(text)).toBe(is);
  });
});

describe("a later", () => {
  test("leaves the count until its day begins where the person is, and comes back by itself", async () => {
    const { store, said, answer, open, needs, later } = await waiting();
    expect((await answer({ answer: "later", ...on(7) })).statusCode).toBe(200);
    const { until } = on(7);
    const putOff = { ...NEEDED, steps: 0, later: [until] };
    expect(await needs()).toEqual(putOff);
    expect(await open()).toMatchObject({ count: 0, open: {}, later: [{ since: until }] });
    // The seventh has begun in UTC, and not where they are.
    later(35.99);
    expect(await needs()).toEqual(putOff);
    const cursor = store.latestCursor();
    later(0.01);
    expect(await needs()).toEqual(NEEDED);
    expect(await open()).toMatchObject({ count: 1, open: { step: [{ since: until }] }, later: [] });
    // Nothing happened for it.
    expect(store.latestCursor()).toBe(cursor);
    expect(store.thread(said.thread, PERSON).unread).toBe(1);
  });

  test("can be chosen again, before and after it, and be followed by a done", async () => {
    const { answer, needs, later, answered } = await waiting();
    await answer({ answer: "later", ...on(7) });
    await answer({ answer: "later", ...on(8) });
    expect((await needs())?.later).toEqual([on(8).until]);
    later(24 * 4);
    expect(await needs()).toEqual(NEEDED);
    await answer({ answer: "later", ...on(20) });
    expect((await needs())?.later).toEqual([on(20).until]);
    await answer({ answer: "done" });
    expect(await needs()).toBeNull();
    expect(
      (await answered()).map(({ answer: { number, answer: said } }) => [number, said]),
    ).toEqual([
      [1, "later"],
      [2, "later"],
      [3, "later"],
      [4, "done"],
    ]);
  });

  test("is taken in every time zone, also where a day begins on another one in UTC", async () => {
    for (const until of ["2026-01-06T10:00:00Z", "2026-01-07T12:00:00Z"]) {
      const { answer } = await waiting();
      const reply = await answer({ answer: "later", day: "2026-01-07", until });
      expect([until, reply.statusCode]).toEqual([until, 200]);
    }
  });
});

describe("the bot's check", () => {
  test("that it is done closes the card, once", async () => {
    const { desk, first, answer, check, open, needs, withdraw } = await waiting();
    expect((await check(true, "They know")).json().error).toBe("not_done");
    await answer({ answer: "done" });
    const url = `/api/bot/steps/${first.id}/check`;
    expect((await desk.person("POST", url, { ok: true, text: "x" })).statusCode).toBe(403);
    expect((await check(true, "They\u200b know")).statusCode).toBe(400);
    const reply = await check(true, "They know of us");
    expect(reply.json().answers[0]).toMatchObject({
      check: { at: new Date(START).toISOString(), ok: true, text: "They know of us" },
      stage: null,
    });
    // Once more the same, as after an answer that was lost.
    expect((await check(true, "They know of us")).json()).toEqual(reply.json());
    expect((await check(false, "They do not")).json().error).toBe("already_checked");
    expect((await withdraw()).json().error).toBe("already_answered");
    expect((await answer({ answer: "done" })).json().error).toBe("already_answered");
    expect((await open()).count).toBe(0);
    expect(await needs()).toBeNull();
  });

  test("that it is not done opens it again, and the card keeps what was said before", async () => {
    const { store, said, posted, answer, check, open, needs, later } = await waiting(TOKEN);
    await answer({ answer: "done", value: "/tmp/token" });
    store.markRead(PERSON, said.thread, store.latestCursor());
    later(1);
    const from = store.latestCursor();
    await check(false, "There is no such file");
    expect(store.changesAfter(from)).toMatchObject([
      { type: "message.changed", subjects: { message: posted.id } },
    ]);
    expect(store.thread(said.thread, PERSON).unread).toBe(0);
    expect(await needs()).toEqual(NEEDED);
    expect(await open()).toMatchObject({
      count: 1,
      open: { step: [{ since: new Date(START + HOUR).toISOString() }] },
    });
    later(1);
    await answer({ answer: "done", value: "/tmp/token2" });
    expect(await needs()).toBeNull();
    const reply = await check(true, "It can read example/trail");
    expect(reply.json().answers).toMatchObject([
      { number: 1, value: "/tmp/token", check: { ok: false, text: "There is no such file" } },
      { number: 2, value: "/tmp/token2", check: { ok: true } },
    ]);
  });
});

describe("withdrawing", () => {
  test("closes the card with the bot's reason, and then it cannot be answered", async () => {
    const { desk, first, withdraw, answer, open, needs, check } = await waiting();
    const url = `/api/bot/steps/${first.id}/withdraw`;
    expect((await desk.person("POST", url, {})).statusCode).toBe(403);
    const reply = await withdraw({ reason: "The hut wrote to us" });
    expect(reply.json().withdrawn.reason).toBe("The hut wrote to us");
    expect((await withdraw()).json()).toEqual(reply.json());
    expect((await open()).count).toBe(0);
    expect(await needs()).toBeNull();
    for (const late of [await answer({ answer: "done" }), await check(true, "x")]) {
      expect([late.statusCode, late.json().error]).toEqual([409, "withdrawn"]);
    }
  });

  test("works while it is put off, and after a check that failed", async () => {
    const put = await waiting();
    await put.answer({ answer: "later", ...on(7) });
    expect((await put.withdraw()).statusCode).toBe(200);
    expect(await put.needs()).toBeNull();
    expect((await put.open()).later).toEqual([]);
    expect(put.store.thread(put.said.thread, PERSON).pending).toBeNull();
    const failed = await waiting();
    await failed.answer({ answer: "done" });
    await failed.check(false, "They know nothing");
    expect((await failed.withdraw()).statusCode).toBe(200);
    expect(await failed.needs()).toBeNull();
  });
});

test("each answer to one step has stages of its own, by its own id", async () => {
  const { desk, store, said, posted, first, answer, check, later } = await waiting();
  const stages = () =>
    store
      .openCards(said.thread)
      .later.concat(store.openCards(said.thread).open.step ?? [])
      .flatMap(({ card }) => (card.kind === "step" ? card.step.answers : []))
      .map(({ stage }) => stage?.name ?? null);
  const pending = () => store.thread(said.thread, PERSON).pending;
  const idOf = async (body: object) => {
    // Two at the same moment would have no order.
    later(0.01);
    return ((await answer(body)).json() as YourStep).answers.at(-1)?.id ?? "";
  };
  const one = await idOf({ answer: "later", ...on(7) });
  expect(store.markStage([first.id], "delivered")).toBe(0);
  expect(store.markStage([one], "reading")).toBe(1);
  const two = await idOf({ answer: "later", ...on(8) });
  expect(stages()).toEqual(["reading", "sent"]);
  expect(pending()).toMatchObject({ stage: "sent", at_stage: 1, count: 2 });
  expect(store.markStage([two], "delivered")).toBe(1);
  // A post that names the card is about the one that was read.
  await desk.post(posted, { text: "The seventh, then." });
  expect(stages()).toEqual([null, "delivered"]);
  const three = await idOf({ answer: "done" });
  store.markStage([three], "reading");
  await check(false, "They know nothing");
  // The check is word enough that the bot has read it.
  expect(stages().at(-1)).toBeNull();
  expect(pending()).toBeNull();
});

test("several on one message are answered each by itself", async () => {
  const { steps, answer, needs, open } = await waiting(CALL, { ...CALL, title: "Pay it" }, TOKEN);
  expect(steps.map(({ title }) => title)).toEqual(["Call the hut", "Pay it", TOKEN.title]);
  await answer({ answer: "done" }, steps[1]?.id);
  await answer({ answer: "later", ...on(7) }, steps[0]?.id);
  expect(await needs()).toEqual({ ...NEEDED, later: [on(7).until] });
  expect((await open()).count).toBe(1);
});

test("a step cannot follow on what the person stopped", async () => {
  const desk = await TestDesk.start();
  const said = await desk.say("Plan the trip");
  const live = (await desk.post(said, { step: "Looking" })).json() as Message;
  await desk.person("POST", `/api/threads/${said.thread}/messages/${live.id}/stop`);
  expect((await desk.post(said, { cards: [CALL] })).json().error).toBe("stopped");
});

test("a backup holds the steps, their answers and the checks", async () => {
  const { desk, said, steps, answer, check } = await waiting(TOKEN, CALL);
  await answer({ answer: "done", value: "/tmp/token" });
  await check(false, "There is no such file");
  await answer({ answer: "later", ...on(7) }, steps[1]?.id);
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to, { now: () => new Date(START) });
  try {
    expect(restored.messages(said.thread)).toEqual(desk.app.store.messages(said.thread));
    expect(restored.openCards(said.thread)).toEqual(desk.app.store.openCards(said.thread));
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before there were steps opens in place, with what it had", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE your_steps"));
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const [thread, asked] = ["a".repeat(20), "b".repeat(20)] as const;
  const at = "2026-01-05T12:00:00.000Z";
  old.run("INSERT INTO threads VALUES (?, 'Old', ?, ?, 1)", [thread, at, at]);
  old.run(
    "INSERT INTO messages (id, thread_id, author, text, created_at) VALUES (?, ?, 'bot', 'Which?', ?)",
    [asked, thread, at],
  );
  old.run("INSERT INTO asks VALUES (?, ?, ?, '{}', ?, NULL, NULL)", [asked, thread, asked, at]);
  old.close();
  const store = new Store(dir);
  try {
    expect(store.thread(thread, PERSON).needs).toEqual({ ...NEEDED, asks: 1, steps: 0 });
    store.postFromBot(thread, { cards: [{ kind: "step", title: "Call", why: "So." }] });
    expect(store.thread(thread, PERSON).needs).toEqual({ ...NEEDED, asks: 1 });
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
