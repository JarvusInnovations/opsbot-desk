import { describe, expect, test } from "bun:test";
import type { Card, DoneDay, Message } from "../src/api.ts";
import { PERSON, TestDesk, testConfig } from "./helpers.ts";

/* What the person finished on a day: GET /api/done. */

const ZONE = "America/New_York";
const DAY = "2027-03-14";
const OPTIONS = [{ label: "The first" }, { label: "The second" }];

/** A Desk in New York, where it is noon until it is told otherwise. */
async function opened(at = "2027-03-14T16:00:00Z") {
  let now = Date.parse(at);
  const config = testConfig({ DESK_TIME_ZONE: ZONE, DESK_APPROVALS: "plain" });
  const desk = await TestDesk.start(config, () => new Date(now));
  await desk.app.approvals.checkSeparation();
  const said = await desk.say("Plan the trip");
  const { store } = desk.app;
  store.nameThread(said.thread, "bot", { title: "Hut trip", icon: "⛺" });
  const post = async <Kind extends Card["kind"]>(kind: Kind, body: object) => {
    const reply = await desk.post(said, { cards: [{ kind, ...body }] });
    if (reply.statusCode !== 201) throw new Error(reply.body);
    return (reply.json() as Message).cards[0] as Extract<Card, { kind: Kind }>;
  };
  return {
    desk,
    store,
    said,
    at: (time: string) => void (now = Date.parse(time)),
    ask: (text = "Which weekend?") => post("ask", { text, why: "It fills up.", options: OPTIONS }),
    decisions: () =>
      post("decisions", {
        title: "How the map is drawn",
        why: "It is built on them.",
        items: [{ statement: "North is up" }, { statement: "Huts are red" }],
      }),
    step: (title = "Call the hut") => post("step", { title, why: "No mail." }),
    async request(...lines: string[]) {
      const reply = await desk.bot("POST", `/api/bot/threads/${said.thread}/approvals`, {
        answers: said.id,
        why: "It is ready.",
        actions: lines.map((line) => ({ line })),
      });
      if (reply.statusCode !== 201) throw new Error(reply.body);
      const message = store.messages(said.thread).messages.at(-1);
      const card = message?.cards[0];
      if (card?.kind !== "approval") throw new Error("There is no request.");
      return { id: card.request.id, card: card.id, message: message?.id };
    },
    decide: (id: string, decision: string, count = 1) =>
      desk.person("POST", `/api/approvals/${id}/answer`, {
        decisions: Array.from({ length: count }, (_, i) => ({ action: `${i + 1}`, decision })),
      }),
    tell: (...ids: string[]) =>
      desk.bot("PUT", "/api/bot/records/tasks", {
        records: ids.map((id) => ({ id, title: `Task ${id}` })),
      }),
    done: async (day = DAY) => (await desk.person("GET", `/api/done?day=${day}`)).json() as DoneDay,
  };
}

describe("what was done today", () => {
  test("has each answer and each Done once, with where it leads, the latest first", async () => {
    const it = await opened();
    expect(await it.done()).toEqual({ date: DAY, lines: [] });
    const ask = await it.ask();
    it.store.answerAsk(ask.ask.id, PERSON, { chosen: [1] });
    it.at("2027-03-14T16:01:00Z");
    const decisions = await it.decisions();
    it.store.answerDecisions(decisions.decisions.id, PERSON, { changed: [] });
    it.at("2027-03-14T16:02:00Z");
    const one = await it.request("Deploy the site");
    expect((await it.decide(one.id, "approved")).statusCode).toBe(200);
    it.at("2027-03-14T16:03:00Z");
    const two = await it.request("Send the letter", "Send the map");
    expect((await it.decide(two.id, "declined", 2)).statusCode).toBe(200);
    it.at("2027-03-14T16:04:00Z");
    const step = await it.step();
    it.store.answerStep(step.step.id, PERSON, { answer: "done" });
    it.at("2027-03-14T16:05:00Z");
    await it.tell("a", "b");
    await it.desk.person("POST", "/api/records/done", { sheet: "tasks", id: "a" });
    await it.desk.person("POST", "/api/records/done", { sheet: "tasks", id: "a" });
    const thread = { id: it.said.thread, title: "Hut trip", icon: "⛺" };
    const { lines } = await it.done();
    expect(lines.map(({ kind, text, card }) => [kind, text, card])).toEqual([
      ["record", "Task a", null],
      ["step", "Call the hut", step.id],
      ["approval", "2 actions: Send the letter", two.card],
      ["approval", "Deploy the site", one.card],
      ["decisions", "How the map is drawn", decisions.id],
      ["ask", "Which weekend?", ask.id],
    ]);
    expect(lines[0]).toMatchObject({ thread: null, message: null });
    for (const line of lines.slice(1)) expect(line.thread).toEqual(thread);
    expect(lines[3]?.message).toBe(one.message as string);
    expect(lines[5]).toMatchObject({ at: "2027-03-14T16:00:00.000Z", message: ask.ask.message });
  });

  test("has no Can’t, no Later, nothing withdrawn and nothing that ended unanswered", async () => {
    const it = await opened();
    const cant = await it.step("Create a token");
    it.store.answerStep(cant.step.id, PERSON, { answer: "cant", words: "I have no account." });
    const later = await it.step("Mend the tent");
    const until = "2027-03-16T04:00:00.000Z";
    it.store.answerStep(later.step.id, PERSON, { answer: "later", day: "2027-03-16", until });
    it.store.withdrawAsk((await it.ask()).ask.id);
    it.store.withdrawDecisions((await it.decisions()).decisions.id);
    it.store.withdrawStep((await it.step()).step.id);
    await it.request("Deploy the site");
    // All is done only where nothing is open.
    const other = await it.desk.say("The stove");
    const done = await it.desk.post(other, { cards: [{ kind: "done", summary: "All of it." }] });
    const [card] = (done.json() as Message).cards;
    if (card?.kind !== "done") throw new Error("There is no card.");
    await it.desk.person("POST", `/api/done/${card.done.id}/not-yet`, {});
    it.at("2027-03-14T20:00:00Z");
    expect((await it.done()).lines).toEqual([]);
  });

  test("loses a Done that a check found not done, and has the next one", async () => {
    const it = await opened();
    const { step } = await it.step();
    const done = () => it.store.answerStep(step.id, PERSON, { answer: "done" });
    done();
    expect((await it.done()).lines).toHaveLength(1);
    await it.desk.bot("POST", `/api/bot/steps/${step.id}/check`, { ok: false, text: "No answer." });
    expect(it.store.needsYou().items).toHaveLength(1);
    expect((await it.done()).lines).toEqual([]);
    done();
    expect((await it.done()).lines).toHaveLength(1);
    await it.desk.bot("POST", `/api/bot/steps/${step.id}/check`, { ok: true, text: "Called." });
    expect((await it.done()).lines).toHaveLength(1);
  });

  test("goes by the Desk’s day, also on one with a clock that is moved", async () => {
    // Eleven at night there, and the next day in UTC and on most hosts.
    const it = await opened("2027-03-14T03:30:00Z");
    it.store.answerAsk((await it.ask("Before midnight?")).ask.id, PERSON, { chosen: [1] });
    it.at("2027-03-14T05:00:00Z");
    it.store.answerAsk((await it.ask("At midnight?")).ask.id, PERSON, { chosen: [1] });
    // The clock went an hour ahead on this day.
    it.at("2027-03-15T03:59:59Z");
    it.store.answerAsk((await it.ask("Late?")).ask.id, PERSON, { chosen: [1] });
    const on = async (day: string) => (await it.done(day)).lines.map(({ text }) => text);
    expect(await on("2027-03-13")).toEqual(["Before midnight?"]);
    expect(await on(DAY)).toEqual(["Late?", "At midnight?"]);
    expect(await on("2027-03-15")).toEqual([]);
  });

  test("is for the person alone, and is about a day", async () => {
    const { desk } = await opened();
    expect((await desk.bot("GET", `/api/done?day=${DAY}`)).statusCode).toBe(403);
    for (const bad of ["", "?day=today", "?day=2027-02-30"]) {
      expect((await desk.person("GET", `/api/done${bad}`)).statusCode).toBe(400);
    }
  });
});
