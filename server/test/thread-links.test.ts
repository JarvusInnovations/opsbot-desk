import { describe, expect, test } from "bun:test";
import type { Message, SearchHit, ThreadLink } from "../src/api.ts";
import { placesIn, threadsIn, withTitles } from "../src/thread-links.ts";
import { PERSON, TestDesk } from "./helpers.ts";

/* Another thread, named in words: where it is found, and what is said of it. */

const A = "a".repeat(20);
const B = "b".repeat(20);
const NOBODY = "f".repeat(20);

describe("the name of a thread in words", () => {
  test.each<[string, [string, string | null][]]>([
    [`See thread:${A}.`, [[A, null]]],
    [
      `(thread:${A}#${B}), and thread:${B}`,
      [
        [A, B],
        [B, null],
      ],
    ],
    [`thread:${A}#1`, [[A, null]]],
    [`thread:${A}b`, []],
    [`thread:${A.slice(1)}`, []],
    [`thread:${A}#${B}c`, [[A, null]]],
    [`athread:${A} and /thread:${A}`, []],
    [`Thread:${A}`, []],
    [`thread: ${A}`, []],
  ])("%s", (text, found) => {
    expect(threadsIn(text).map(({ thread, message }) => [thread, message])).toEqual(
      found as [string, string | null][],
    );
  });

  test("is where it is in the words, and an address names one as well", () => {
    const text = `In thread:${A} then`;
    const [place] = threadsIn(text);
    expect(text.slice(place?.index, (place?.index ?? 0) + (place?.length ?? 0))).toBe(
      `thread:${A}`,
    );
    expect(
      placesIn(`https://desk.example.com/chat/${A}?at=${B} /chat/${B} /chat/archived`),
    ).toEqual([
      { thread: A, message: B },
      { thread: B, message: null },
    ]);
  });

  test("is the title where there can be no link", () => {
    const say = (text: string) => withTitles(text, (id) => (id === A ? "Hut trip" : null));
    expect(say(`In thread:${A}#${B}, not in thread:${B}.`)).toBe(
      "In “Hut trip”, not in unknown chat.",
    );
    expect(say("Nothing here")).toBe("Nothing here");
  });
});

/** Two chats, and a third that can name them. */
async function three() {
  const desk = await TestDesk.start();
  const { store } = desk.app;
  const hut = await desk.say("Hut trip");
  const answer = (await desk.post(hut, { text: "It is booked." })).json() as Message;
  store.nameThread(hut.thread, "bot", { title: "Hut trip in May", icon: "🛖" });
  const map = await desk.say("The map");
  const said = await desk.say("What is left?");
  return {
    desk,
    store,
    hut,
    answer,
    map,
    said,
    links: async (thread = said.thread) =>
      (await desk.person("GET", `/api/threads/${thread}/links`)).json().links as ThreadLink[],
  };
}

describe("the threads that a thread names", () => {
  test("are each there once, as they are now", async () => {
    const { desk, store, hut, answer, map, said, links } = await three();
    expect(await links()).toEqual([]);
    await desk.post(said, {
      text: `The dates are in thread:${hut.thread}#${answer.id} and thread:${hut.thread}#${NOBODY}. thread:${NOBODY} is no more.`,
    });
    const link = {
      id: hut.thread,
      title: "Hut trip in May",
      icon: "🛖",
      unread: 1,
      needs: null,
      archived: false,
      messages: [answer.id],
    };
    expect(await links()).toEqual([link]);

    store.nameThread(hut.thread, "person", { title: "The hut" });
    await desk.post(hut, { cards: [{ kind: "ask", text: "Which?", why: "So." }] });
    expect(await links()).toMatchObject([{ title: "The hut", unread: 2, needs: { asks: 1 } }]);
    store.archiveThread(hut.thread, "person", { person: PERSON });
    expect(await links()).toMatchObject([{ unread: 0, archived: true }]);
    // To be named is nothing that happens in it.
    await desk.post(said, { text: `Once more: thread:${hut.thread}` });
    expect(store.thread(hut.thread, PERSON).archived).not.toBeNull();
    expect(await links(map.thread)).toEqual([]);
  });

  test("are found in the words of every card, over lines, and in an address", async () => {
    const { desk, store, hut, map, said, links } = await three();
    const other = `thread:${hut.thread}`;
    const cards = [
      { kind: "ask", text: "Which?", why: `So.\n${other}` },
      {
        kind: "decisions",
        title: "Two",
        why: "So.",
        items: [{ statement: "One" }, { statement: "Two", alternative: `As in ${other}` }],
      },
      { kind: "step", title: "Sign it", why: "So.", how: [`Look in ${other}`] },
      { kind: "owed", what: "Do it", waits_on: other },
    ];
    for (const card of cards) {
      const chat = await desk.say("One more");
      await desk.post(chat, { text: "Here:", cards: [card] });
      expect((await links(chat.thread)).map(({ id }) => id)).toEqual([hut.thread]);
    }
    const last = await desk.say("The last");
    await desk.post(last, { cards: [{ kind: "done", summary: "All.", left: [`See ${other}`] }] });
    expect((await links(last.thread)).map(({ id }) => id)).toEqual([hut.thread]);
    await desk.say(`And https://desk.example.com/chat/${map.thread}?`, said.thread);
    expect((await links()).map(({ id }) => id)).toEqual([map.thread]);
    expect(store.integrityProblems()).toEqual([]);
  });

  test("are for the person, of a thread that is there", async () => {
    const { desk, said } = await three();
    expect((await desk.bot("GET", `/api/threads/${said.thread}/links`)).statusCode).toBe(403);
    expect((await desk.person("GET", `/api/threads/${NOBODY}/links`)).statusCode).toBe(404);
  });
});

test("the bot is told what is not there, and the post stands", async () => {
  const { desk, hut, answer, said } = await three();
  const good = await desk.post(said, { text: `thread:${hut.thread}#${answer.id}` });
  expect(good.json()).not.toHaveProperty("unknown_threads");
  const names = [`thread:${NOBODY}`, `thread:${hut.thread}#${said.id}`];
  const bad = await desk.post(said, {
    text: `In ${names[0]} and ${names[0]}.`,
    cards: [{ kind: "ask", text: `Is it ${names[1]}?`, why: "So." }],
  });
  expect(bad.statusCode).toBe(201);
  expect(bad.json().unknown_threads.toSorted()).toEqual(names.toSorted());
  const owed = await desk.bot("POST", `/api/bot/threads/${said.thread}/owed`, {
    what: `Look in ${names[0]}`,
  });
  expect([owed.statusCode, owed.json().unknown_threads]).toEqual([201, [names[0]]]);
  const started = await desk.bot("POST", "/api/bot/threads", { title: "New", text: names[0] });
  expect(started.json().unknown_threads).toEqual([names[0]]);
});

test("no list, search result or notification shows an id", async () => {
  const { desk, store, hut, said } = await three();
  store.addPushSubscription(PERSON, {
    endpoint: "https://push.example.com/a",
    p256dh: "x",
    auth: "y",
  });
  await desk.post(said, { text: `The cabin dates are in thread:${hut.thread}.` });
  await Bun.sleep(20);
  const words = "The cabin dates are in “Hut trip in May”.";
  expect(desk.pushed.map(({ payload }) => payload.body)).toEqual([words]);
  expect(store.thread(said.thread, PERSON).last?.text).toBe(words);
  const { hits } = (await desk.person("GET", "/api/search?q=cabin")).json();
  expect((hits as SearchHit[])[0]?.parts.map(({ text }) => text).join("")).toBe(words);
  await desk.post(said, {
    cards: [{ kind: "ask", text: `As in thread:${hut.thread}?`, why: "So." }],
  });
  expect(store.thread(said.thread, PERSON).last?.text).toBe("As in “Hut trip in May”?");
  // The message itself stays as it was written.
  const { messages } = store.messages(said.thread);
  expect(messages[1]?.text).toContain(`thread:${hut.thread}`);
});
