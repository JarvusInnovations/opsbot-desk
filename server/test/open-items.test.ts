import { describe, expect, test } from "bun:test";
import type { Message, OpenCards, ThreadList, ThreadSummary } from "../src/api.ts";
import { asks, plainEnv } from "./apart.ts";
import { TOKEN, testGitHub } from "./fake-github.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

/* What is open in a thread, with since when, and how much of it the chat list says needs the person. */

const MINUTE = 60_000;
const START = Date.parse("2026-01-05T12:00:00Z");
const PR = "https://github.com/example/trail/pull/12";
const ASK = { kind: "ask", text: "Which weekend?", why: "The hut opens its book on Monday." };

/** A Desk with approvals and a stand-in for GitHub, whose time moves only when it is told to. */
async function opened() {
  let now = START;
  const github = testGitHub();
  github.reset = now + 60 * MINUTE;
  github.pulls.set("example/trail#12", { title: "Night colors" });
  const config = testConfig({ ...plainEnv(tempDir()), DESK_GITHUB_TOKEN: TOKEN });
  const desk = await TestDesk.start(config, () => new Date(now), { githubApi: github.api });
  await desk.app.approvals.checkSeparation();
  const list = async () =>
    ((await desk.person("GET", "/api/threads")).json() as ThreadList).threads as ThreadSummary[];
  return {
    desk,
    github,
    store: desk.app.store,
    later: (minutes: number) => void (now += minutes * MINUTE),
    at: (minutes: number) => new Date(START + minutes * MINUTE).toISOString(),
    request: async (said: Message, ends: string) => {
      const reply = await desk.bot("POST", `/api/bot/threads/${said.thread}/approvals`, {
        answers: said.id,
        why: "It is ready.",
        actions: asks(1),
        ends,
      });
      if (reply.statusCode !== 201) throw new Error(reply.body);
      return reply.json() as { id: string };
    },
    open: async ({ thread }: Message) =>
      (await desk.person("GET", `/api/threads/${thread}/open`)).json() as OpenCards,
    needs: async ({ thread }: Message) => {
      const inList = (await list()).find(({ id }) => id === thread)?.needs;
      const alone = (await desk.person("GET", `/api/threads/${thread}`)).json() as ThreadSummary;
      expect(alone.needs).toEqual(inList ?? null);
      return inList;
    },
  };
}

describe("what is open in a thread", () => {
  test("says since when, from what each kind knows", async () => {
    const { desk, store, later, at, request, open } = await opened();
    const said = await desk.say(`What of ${PR}?`);
    later(1);
    await desk.post(said, { cards: [ASK] });
    later(1);
    await request(said, at(60));
    later(1);
    store.startWork(said.thread, { ref: "agent-1", label: "Builder" });
    await desk.app.references.look();
    expect(await open(said)).toMatchObject({
      count: 4,
      open: {
        ask: [{ since: at(1) }],
        approval: [{ since: at(2) }],
        work: [{ since: at(3) }],
        // GitHub's own time, and not when it was named here.
        reference: [{ message: said.id, since: "2026-01-02T08:00:00Z" }],
      },
    });
  });
});

describe("what needs the person", () => {
  test("is counted for each thread in the list, and what goes on is not", async () => {
    const { desk, store, at, request, needs } = await opened();
    const [one, other, quiet] = [
      await desk.say("Plan the trip"),
      await desk.say("Ship the map"),
      await desk.say(`See ${PR}`),
    ];
    await desk.post(one, { cards: [ASK, { ...ASK, text: "Which hut?" }] });
    await request(one, at(60));
    await request(other, at(30));
    store.startWork(quiet.thread, { ref: "agent-1", label: "Builder" });
    await desk.app.references.look();
    expect(await needs(one)).toEqual({ asks: 2, steps: 0, later: [], approvals: [at(60)] });
    expect(await needs(other)).toEqual({ asks: 0, steps: 0, later: [], approvals: [at(30)] });
    expect(await needs(quiet)).toBeNull();
  });

  test("falls with each answer, and with an ask that is withdrawn", async () => {
    const { desk, store, at, request, needs } = await opened();
    const said = await desk.say("Plan the trip");
    const posted = (
      await desk.post(said, { cards: [ASK, { ...ASK, text: "Which hut?" }] })
    ).json() as Message;
    const [first = "", second = ""] = posted.cards.flatMap((card) =>
      card.kind === "ask" ? [card.ask.id] : [],
    );
    const { id } = await request(said, at(60));
    store.answerAsk(first, PERSON, { chosen: [], words: "The second" });
    expect(await needs(said)).toEqual({ asks: 1, steps: 0, later: [], approvals: [at(60)] });
    // The answer is on its way to the bot, and what it answered is open no more.
    expect(store.thread(said.thread, PERSON).pending).toMatchObject({ stage: "sent" });
    expect(store.openCards(said.thread)).toMatchObject({ count: 2, open: { ask: [{}] } });
    store.markStage([first], "reading");
    expect(await needs(said)).toEqual({ asks: 1, steps: 0, later: [], approvals: [at(60)] });
    store.withdrawAsk(second);
    expect(await needs(said)).toEqual({ asks: 0, steps: 0, later: [], approvals: [at(60)] });
    const reply = await desk.person("POST", `/api/approvals/${id}/answer`, {
      decisions: [{ action: "1", decision: "declined" }],
    });
    expect(reply.statusCode).toBe(200);
    expect(await needs(said)).toBeNull();
  });

  test("leaves out a request from the moment it ends, as the thread does", async () => {
    const { desk, later, at, request, needs, open } = await opened();
    const said = await desk.say("Ship the map");
    await request(said, at(10));
    later(9);
    expect((await open(said)).count).toBe(1);
    expect(await needs(said)).toEqual({ asks: 0, steps: 0, later: [], approvals: [at(10)] });
    later(1);
    expect((await open(said)).count).toBe(0);
    expect(await needs(said)).toBeNull();
  });
});
