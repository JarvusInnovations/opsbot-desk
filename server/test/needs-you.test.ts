import { describe, expect, test } from "bun:test";
import type { Card, Message, NeedsYou, OpenCard, ThreadList } from "../src/api.ts";
import { KINDS_FOR_PERSON, byPressing, needsPerson, pressing } from "../src/cards.ts";
import { asks, plainEnv } from "./apart.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/* What needs the person in all threads: what is in it, in which order, and that the chat list agrees. */

const MINUTE = 60_000;
const HOUR = 60;
const START = Date.parse("2026-01-05T12:00:00Z");
const ASK = { kind: "ask", text: "Which weekend?", why: "The hut opens its book on Monday." };

/** A Desk with approvals, whose time moves only when it is told to. */
async function opened() {
  let now = START;
  const config = testConfig(plainEnv(tempDir()));
  const desk = await TestDesk.start(config, () => new Date(now));
  await desk.app.approvals.checkSeparation();
  const at = (minutes: number) => new Date(START + minutes * MINUTE).toISOString();
  return {
    desk,
    store: desk.app.store,
    at,
    later: (minutes: number) => void (now += minutes * MINUTE),
    ask: async (said: Message, text: string) =>
      (await desk.post(said, { cards: [{ ...ASK, text }] })).json() as Message,
    request: async (said: Message, minutes: number) => {
      const reply = await desk.bot("POST", `/api/bot/threads/${said.thread}/approvals`, {
        answers: said.id,
        why: "It is ready.",
        actions: asks(1),
        ends: at(minutes),
      });
      if (reply.statusCode !== 201) throw new Error(reply.body);
      return reply.json() as { id: string };
    },
    needs: async () => (await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou,
    /** The sum of the chat list, over all of its pages, with what has ended left out. */
    counted: async () => {
      let sum = 0;
      let before: number | null = null;
      do {
        const path: string = `/api/threads?limit=50${before === null ? "" : `&before=${before}`}`;
        const list = (await desk.person("GET", path)).json() as ThreadList;
        for (const { needs } of list.threads)
          sum += needs ? needs.asks + needs.steps + needs.approvals.length : 0;
        before = list.next;
      } while (before !== null);
      return sum;
    },
  };
}

const words = ({ items }: NeedsYou) =>
  items.map(({ card }) =>
    card.kind === "ask" ? card.ask.text : card.kind === "approval" ? card.request.ends : card.kind,
  );
const askOf = ({ cards }: Message) => {
  const [card] = cards;
  if (card?.kind !== "ask") throw new Error("There is no ask.");
  return card.ask.id;
};

describe("what needs the person in all threads", () => {
  test("names the thread, the message and since when, with the card as the thread has it", async () => {
    const { desk, store, at, later, ask, request, needs } = await opened();
    const said = await desk.say("Plan the trip");
    store.startWork(said.thread, { ref: "agent-1", label: "Builder" });
    later(1);
    const posted = await ask(said, "Which hut?");
    later(1);
    await request(said, 30 * HOUR);
    const { open } = store.openCards(said.thread);
    const thread = { id: said.thread, title: "Plan the trip", icon: null };
    expect(await needs()).toEqual({
      count: 2,
      later: [],
      sheets: [],
      items: [
        { thread, ...(open.approval?.[0] as OpenCard) },
        { thread, message: posted.id, since: at(1), card: posted.cards[0] as Card },
      ],
    });
  });

  test("calls each thread what the thread list does, also once it is named anew", async () => {
    const { desk, store, ask, needs } = await opened();
    const said = await desk.say("Plan the trip");
    await ask(said, "Which hut?");
    const change = [
      ["bot", { title: "The hut in May", icon: "\u{1f3d4}\ufe0f" }],
      ["person", { icon: "\u{1f6b2}" }],
      ["person", { title: "Our trip", icon: "" }],
      ["person", { title: null, icon: null }],
    ] as const;
    for (const [by, names] of change) {
      store.nameThread(said.thread, by, names);
      const { title, icon } = store.thread(said.thread, PERSON);
      expect((await needs()).items[0]?.thread).toEqual({ id: said.thread, title, icon });
    }
  });

  test("has what ends first on top, then the questions, the oldest first", async () => {
    const { desk, at, later, ask, request, needs } = await opened();
    const [one, other] = [await desk.say("Plan the trip"), await desk.say("Ship the map")];
    await ask(other, "First");
    later(1);
    await request(one, 90 * HOUR);
    await ask(one, "Second");
    later(1);
    await request(other, 2 * HOUR);
    await request(one, 30 * HOUR);
    await ask(other, "Third");
    expect(words(await needs())).toEqual([
      at(2 * HOUR),
      at(30 * HOUR),
      at(90 * HOUR),
      "First",
      "Second",
      "Third",
    ]);
  });

  test("is as many as the thread list counts, through answers, a withdrawal and an end by the clock", async () => {
    const { desk, store, later, ask, request, needs, counted } = await opened();
    const [one, other] = [await desk.say("Plan the trip"), await desk.say("Ship the map")];
    const agree = async (count: number) => {
      const found = await needs();
      expect([found.count, found.items.length, await counted()]).toEqual([count, count, count]);
    };
    await agree(0);
    const first = await ask(one, "First");
    const second = await ask(other, "Second");
    await desk.post(one, { cards: [ASK, { ...ASK, text: "Which hut?" }] });
    await request(one, 10);
    const { id } = await request(other, 60);
    await agree(6);
    store.answerAsk(askOf(first), PERSON, { chosen: [], words: "Yes" });
    await agree(5);
    store.withdrawAsk(askOf(second));
    await agree(4);
    later(9);
    await agree(4);
    later(1);
    await agree(3);
    await desk.person("POST", `/api/approvals/${id}/answer`, {
      decisions: [{ action: "1", decision: "approved" }],
    });
    await agree(2);
  });

  test("leaves out a step that was put off until its day, and has it before a new one then", async () => {
    const { desk, store, at, later, needs, counted } = await opened();
    const step = async (title: string) => {
      const said = await desk.say("Plan the trip");
      const reply = await desk.post(said, { cards: [{ kind: "step", title, why: "It waits." }] });
      const [card] = (reply.json() as Message).cards;
      if (card?.kind !== "step") throw new Error(reply.body);
      return card.step.id;
    };
    const titles = async () =>
      (await needs()).items.map(({ card }) => (card.kind === "step" ? card.step.title : card.kind));
    const [one, other] = [await step("Call the hut"), await step("Create a token")];
    expect(await titles()).toEqual(["Call the hut", "Create a token"]);
    store.answerStep(one, PERSON, { answer: "later", day: "2026-01-06", until: at(12 * HOUR) });
    store.answerStep(other, PERSON, { answer: "done" });
    const put = await needs();
    expect([put.count, await counted()]).toEqual([0, 0]);
    expect(put.later).toMatchObject([{ since: at(12 * HOUR), card: { step: { id: one } } }]);
    later(1);
    await step("Sign in");
    later(12 * HOUR);
    expect(await titles()).toEqual(["Call the hut", "Sign in"]);
    store.checkStep(other, false, "There is no token.");
    expect(await titles()).toEqual(["Call the hut", "Create a token", "Sign in"]);
    expect(await counted()).toBe(3);
    expect((await needs()).later).toEqual([]);
  });

  test("reaches past the first page of the thread list", async () => {
    const { store, ask, needs, counted } = await opened();
    const say = (text: string) =>
      store.sendFromPerson({
        person: PERSON,
        thread: null,
        text,
        files: [],
        sendKey: crypto.randomUUID(),
      }).message;
    for (let i = 0; i < 120; i++) await ask(say(`Chat ${i}`), `Ask ${i}`);
    for (let i = 0; i < 300; i++) say(`Quiet ${i}`);
    const found = await needs();
    expect(found.count).toBe(120);
    expect(await counted()).toBe(120);
    expect(new Set(found.items.map(({ thread }) => thread.id)).size).toBe(120);
    expect(found.items[0]?.thread.title).toBe("Chat 0");
  });

  test("is for the person alone, and a request says for whom it asks", async () => {
    const { desk } = await opened();
    expect((await desk.bot("GET", "/api/open?needs=you")).statusCode).toBe(403);
    expect((await desk.person("GET", "/api/open")).statusCode).toBe(400);
    expect((await desk.person("GET", "/api/open?needs=all")).statusCode).toBe(400);
  });
});

describe("the rule for the order", () => {
  const now = new Date(START).toISOString();
  const item = (since: string, card: object): OpenCard => ({
    message: "m",
    since,
    card: card as Card,
  });

  test("counts a day to the minute, and moves with the clock", () => {
    const ending = (minutes: number) =>
      ({
        kind: "approval",
        request: { ends: new Date(START + minutes * MINUTE).toISOString() },
      }) as Card;
    expect(pressing(ending(24 * HOUR), now)).toBe("soon");
    expect(pressing(ending(24 * HOUR + 1), now)).toBe("ends");
    expect(pressing(ending(24 * HOUR + 1), new Date(START + MINUTE).toISOString())).toBe("soon");
  });

  test("puts a kind it does not know last, the oldest first, and leaves none out", () => {
    const strange = (since: string) => item(since, { kind: "errand" });
    const all = [
      strange("2026-01-05T11:00:00Z"),
      strange("2026-01-05T09:00:00Z"),
      item("2026-01-05T11:30:00Z", { kind: "ask", ask: {} }),
    ];
    expect(all.toSorted(byPressing(now)).map(({ since }) => since.slice(11, 16))).toEqual([
      "11:30",
      "09:00",
      "11:00",
    ]);
    expect(pressing(strange(now).card, now)).toBe("other");
    expect(KINDS_FOR_PERSON.every((kind) => needsPerson({ kind }))).toBe(true);
    expect(KINDS_FOR_PERSON).toContain("ask");
  });
});
