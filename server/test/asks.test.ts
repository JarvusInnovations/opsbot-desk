import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Ask, Message, OpenCards } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { Store } from "../src/store/store.ts";
import { PERSON, TestDesk, tempDir } from "./helpers.ts";

const WEEKEND = {
  kind: "ask",
  text: "Which weekend?",
  why: "The hut opens its book on Monday.",
  blocks: "The booking",
  if_silent: "I book the second one on Sunday evening.",
  options: [{ label: "The first", leads: "Two beds" }, { label: "The second" }, { label: "None" }],
  recommended: 2,
};

const asksOn = (message: Message): Ask[] =>
  message.cards.flatMap((card) => (card.kind === "ask" ? [card.ask] : []));

/** A chat in which the bot asked these. */
async function asking(...cards: object[]) {
  const desk = await TestDesk.start();
  const said = await desk.say("Plan the hut trip");
  const posted = (
    await desk.post(said, { cards: cards.length ? cards : [WEEKEND] })
  ).json() as Message;
  const asks = asksOn(posted);
  const [first] = asks;
  if (!first) throw new Error(JSON.stringify(posted));
  const answer = (body: object, id = first.id) =>
    desk.person("POST", `/api/asks/${id}/answer`, body);
  return {
    desk,
    said,
    posted,
    asks,
    first,
    answer,
    withdraw: (body: object = {}, id = first.id) =>
      desk.bot("POST", `/api/bot/asks/${id}/withdraw`, body),
    open: async () =>
      (await desk.person("GET", `/api/threads/${said.thread}/open`)).json() as OpenCards,
    answered: async () =>
      (await desk.bot("GET", "/api/bot/asks/answered?since=2020-01-01T00:00:00Z")).json()
        .answered as { ask: Ask; title: string; answers: string[] }[],
  };
}

describe("an ask", () => {
  test("holds all that was said with it, and is open", async () => {
    const { said, posted, first, open } = await asking();
    const { kind: _, ...asked } = WEEKEND;
    expect(first).toEqual({
      ...asked,
      id: first.id,
      thread: said.thread,
      message: posted.id,
      multi: false,
      allow_none: false,
      asked_at: expect.any(String),
      answer: null,
      withdrawn: null,
    });
    expect(await open()).toMatchObject({ count: 1, open: { ask: [{ message: posted.id }] } });
  });

  test("is what the list and the notification say of a message with no words", async () => {
    const { desk, said } = await asking();
    expect(desk.app.store.thread(said.thread, PERSON).last?.text).toBe("Which weekend?");
    await desk.person("PUT", "/api/push", {
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "a".repeat(40), auth: "b".repeat(20) },
    });
    await desk.post(said, { cards: [{ ...WEEKEND, text: "Which hut?" }] });
    for (let i = 0; i < 50 && !desk.pushed.length; i++) await Bun.sleep(10);
    expect(desk.pushed[0]?.payload.body).toBe("Which hut?");
  });

  test("is answered once, by the person, with options, words or both", async () => {
    const { desk, posted, first, answer, open, answered, said } = await asking();
    expect(
      (await desk.bot("POST", `/api/asks/${first.id}/answer`, { chosen: [1] })).statusCode,
    ).toBe(403);
    const from = desk.app.store.latestCursor();
    const reply = await answer({ chosen: [2], words: "  Ask for the small room. " });
    expect(reply.statusCode).toBe(200);
    expect(reply.json().answer).toMatchObject({
      by: PERSON,
      chosen: [2],
      words: "Ask for the small room.",
      in_message: null,
      stage: { name: "sent", at: expect.any(String) },
    });
    expect((await open()).count).toBe(0);
    const subjects = { thread: said.thread, message: posted.id };
    expect(desk.app.store.changesAfter(from)).toMatchObject([
      { type: "message.changed", subjects },
      { type: "ask.answered", subjects },
    ]);
    expect(await answered()).toMatchObject([
      { ask: { id: first.id }, title: "Plan the hut trip", answers: [posted.id] },
    ]);
    const line = JSON.parse((await desk.wakeLines()).at(-1) ?? "");
    expect(line).toEqual({
      at: reply.json().answer.at,
      thread: said.thread,
      message: posted.id,
      ask: first.id,
    });

    const again = await answer({ chosen: [1] });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("already_answered");
    expect((await answered())[0]?.ask.answer?.chosen).toEqual([2]);
  });

  test.each([
    [{ chosen: [] }],
    [{ chosen: [], words: "  " }],
    [{ chosen: [1, 2] }],
    [{ chosen: [4] }],
    [{ chosen: [0] }],
    [{ chosen: [1], approve: true }],
    [{ words: "No list" }],
  ])("refuses an answer that is none (%#)", async (body) => {
    const { answer, open } = await asking();
    expect((await answer(body)).statusCode).toBe(400);
    expect((await open()).count).toBe(1);
  });

  test("takes several where it says so, in the order they stand", async () => {
    const { answer } = await asking({ ...WEEKEND, multi: true });
    expect((await answer({ chosen: [3, 1] })).json().answer.chosen).toEqual([1, 3]);
  });

  test("takes none of them only where it says so, which needs several to choose from", async () => {
    const none = { chosen: [] };
    const refused = await asking({ ...WEEKEND, multi: true });
    expect((await refused.answer(none)).statusCode).toBe(400);
    const { desk, said, answer, open } = await asking({
      ...WEEKEND,
      multi: true,
      allow_none: true,
    });
    expect((await answer(none)).json().answer).toMatchObject({ chosen: [], words: null });
    expect((await open()).count).toBe(0);
    for (const change of [{ multi: false }, { options: [] }]) {
      const card = { ...WEEKEND, multi: true, allow_none: true, recommended: undefined, ...change };
      expect((await desk.post(said, { cards: [card] })).statusCode).toBe(400);
    }
  });

  test("with no options is answered in words", async () => {
    const { answer } = await asking({ kind: "ask", text: "What is it called?", why: "It is new." });
    expect((await answer({ chosen: [1] })).statusCode).toBe(400);
    expect((await answer({ chosen: [], words: "Two Lakes" })).json().answer.words).toBe(
      "Two Lakes",
    );
  });

  test("is not answered by a message", async () => {
    const { desk, said, open } = await asking();
    await desk.say("The second one", said.thread);
    expect((await open()).count).toBe(1);
  });

  test("six on one message are answered each by itself", async () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...WEEKEND, text: `Question ${i + 1}` }));
    const { asks, answer, open, answered } = await asking(...six);
    expect(asks.map(({ text }) => text)).toEqual(six.map(({ text }) => text));
    await answer({ chosen: [1] }, asks[3]?.id);
    expect((await open()).count).toBe(5);
    expect((await answered()).map(({ ask }) => ask.text)).toEqual(["Question 4"]);
  });
});

describe("withdrawing", () => {
  test("closes the ask with the bot's reason, and then it cannot be answered", async () => {
    const { desk, first, withdraw, answer, open, answered } = await asking();
    expect((await desk.person("POST", `/api/bot/asks/${first.id}/withdraw`, {})).statusCode).toBe(
      403,
    );
    const reply = await withdraw({ reason: "You said it in the thread" });
    expect(reply.json().withdrawn.reason).toBe("You said it in the thread");
    // Again changes nothing, the reason included.
    expect((await withdraw()).json()).toEqual(reply.json());
    expect((await open()).count).toBe(0);
    const late = await answer({ chosen: [1] });
    expect([late.statusCode, late.json().error]).toEqual([409, "withdrawn"]);
    expect(await answered()).toEqual([]);
  });

  test("comes too late once it was answered", async () => {
    const { withdraw, answer } = await asking();
    await answer({ chosen: [1] });
    const late = await withdraw();
    expect([late.statusCode, late.json().error]).toEqual([409, "already_answered"]);
  });

  test("names an ask that is not there", async () => {
    const { withdraw } = await asking();
    expect((await withdraw({}, "a".repeat(20))).statusCode).toBe(404);
  });
});

test("an ask cannot follow on what the person stopped", async () => {
  const desk = await TestDesk.start();
  const said = await desk.say("Plan the trip");
  const step = (await desk.post(said, { step: "Looking" })).json() as Message;
  await desk.person("POST", `/api/threads/${said.thread}/messages/${step.id}/stop`);
  const reply = await desk.post(said, { cards: [WEEKEND] });
  expect([reply.statusCode, reply.json().error]).toEqual([409, "stopped"]);
});

test("a backup holds the asks and their answers", async () => {
  const { desk, said, answer } = await asking(WEEKEND, { ...WEEKEND, text: "Which hut?" });
  await answer({ chosen: [2], words: "Yes" });
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to);
  try {
    expect(restored.messages(said.thread)).toEqual(desk.app.store.messages(said.thread));
    expect(restored.openCards(said.thread).count).toBe(1);
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});
