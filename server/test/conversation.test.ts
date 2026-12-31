import { describe, expect, test } from "bun:test";
import type { Message, MessagePage, SearchHit, ThreadList } from "../src/api.ts";
import { PNG, TestDesk, sendKey, testConfig } from "./helpers.ts";

const threads = async (desk: TestDesk) =>
  (await desk.person("GET", "/api/threads")).json() as ThreadList;
const messages = async (desk: TestDesk, thread: string) =>
  ((await desk.person("GET", `/api/threads/${thread}/messages`)).json() as MessagePage).messages;

describe("writing", () => {
  test("a message starts a thread named by its first sentence", async () => {
    const desk = await TestDesk.start();
    await desk.say("Is the night train worth it? Or is flying easier.");
    const list = await threads(desk);
    expect(list.threads[0]).toMatchObject({
      title: "Is the night train worth it?",
      unread: 0,
      last: { author: "person", run: null },
    });
  });

  test("sending the same message twice says it once", async () => {
    const desk = await TestDesk.start();
    const body = { text: "Once is enough", key: sendKey() };
    const first = (await desk.person("POST", "/api/threads", body)).json();
    const second = (await desk.person("POST", "/api/threads", body)).json();
    expect(second.id).toBe(first.id);
    expect((await threads(desk)).threads).toHaveLength(1);
    const lines = (await Bun.file(desk.app.config.wakeFile ?? "").text()).trim().split("\n");
    expect(lines).toHaveLength(1);
  });

  test.each([
    [{ text: "   ", key: sendKey() }],
    [{ text: "x".repeat(20_001), key: sendKey() }],
    [{ text: "no key" }],
    [{ text: "odd", key: sendKey(), extra: true }],
  ])("refuses a message that cannot be kept (%#)", async (body) => {
    const desk = await TestDesk.start();
    expect((await desk.person("POST", "/api/threads", body)).statusCode).toBe(400);
  });

  test("a message wakes the loop with a line that does not quote it", async () => {
    const desk = await TestDesk.start();
    const sent = await desk.say("a private thought");
    await Bun.sleep(20);
    const line = await Bun.file(desk.app.config.wakeFile ?? "").text();
    expect(JSON.parse(line)).toEqual({
      at: sent.created_at,
      thread: sent.thread,
      message: sent.id,
    });
    expect(line).not.toContain("private");
  });

  test("a wake file that cannot be written does not lose the message", async () => {
    const desk = await TestDesk.start(testConfig({ DESK_WAKE_FILE: "/dev/null/wake" }));
    expect((await desk.say("still kept")).text).toBe("still kept");
  });
});

describe("the bot at work", () => {
  test("steps join one message, and the answer ends the run", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Do we still need the old bike rack?");
    const first = (await desk.post(asked, { step: "Reading your note" })).json() as Message;
    await desk.post(asked, { step: "Checking earlier threads" });
    const done = (await desk.post(asked, { text: "Nothing depends on it." })).json() as Message;
    expect(done.id).toBe(first.id);
    expect(done).toMatchObject({ answers: asked.id, text: "Nothing depends on it." });
    expect(done.run).toMatchObject({ state: "done" });
    expect(done.run?.steps.map((step) => step.text)).toEqual([
      "Reading your note",
      "Checking earlier threads",
    ]);
    expect(done.run?.ended_at).not.toBeNull();
  });

  test("an answer without steps is a plain message", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Thanks");
    expect((await desk.post(asked, { text: "Any time." })).json().run).toBeNull();
  });

  test("steps alone never make a thread unread; the answer does, even when the steps were read", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Look into it");
    await desk.post(asked, { step: "Looking" });
    const { cursor, unread } = (await threads(desk)).threads[0]!;
    expect(unread).toBe(0);
    await desk.person("PUT", `/api/threads/${asked.thread}/read`, { cursor });
    await desk.post(asked, { text: "Found it." });
    const after = await threads(desk);
    expect(after.unread).toBe(1);
    expect(after.threads[0]?.unread).toBe(1);
    await desk.person("PUT", `/api/threads/${asked.thread}/read`, {
      cursor: after.threads[0]?.cursor,
    });
    expect((await threads(desk)).unread).toBe(0);
  });

  test("a read mark never moves back", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Look into it");
    await desk.post(asked, { text: "Found it." });
    const url = `/api/threads/${asked.thread}/read`;
    await desk.person("PUT", url, { cursor: 9999 });
    await desk.person("PUT", url, { cursor: 0 });
    expect((await threads(desk)).unread).toBe(0);
    // A cursor from the future marks only what is there now.
    await desk.post(asked, { text: "One more thing." });
    expect((await threads(desk)).unread).toBe(1);
  });

  test("the bot starts a thread and carries cards", async () => {
    const desk = await TestDesk.start();
    const cards = [
      { kind: "link", title: "Hut booking", url: "https://example.com/hut", line: "Opens soon" },
      {
        kind: "question",
        text: "Which weekend?",
        options: [{ label: "First" }, { label: "Second" }],
      },
    ];
    const reply = await desk.bot("POST", "/api/bot/threads", { title: "Hut trip", cards });
    expect(reply.statusCode).toBe(201);
    const sent = reply.json() as Message;
    expect(sent.cards).toMatchObject(cards);
    expect(sent.cards[0]?.id).toMatch(/^[0-9a-f]{20}$/);
    expect((await threads(desk)).threads[0]).toMatchObject({ title: "Hut trip", unread: 1 });
  });

  test.each([
    [{ kind: "link", title: "x", url: "javascript:alert(1)" }],
    [{ kind: "link", title: "x", url: "https://example.com", onclick: "x" }],
    [{ kind: "question", text: "x", options: [{ label: "only one" }] }],
    [{ kind: "approval", text: "x" }],
  ])("refuses a card it does not know how to show (%#)", async (card) => {
    const desk = await TestDesk.start();
    const reply = await desk.bot("POST", "/api/bot/threads", { title: "x", cards: [card] });
    expect(reply.statusCode).toBe(400);
  });
});

describe("stop", () => {
  async function stopped() {
    const desk = await TestDesk.start();
    const file = await desk.file("legend.png", PNG);
    const asked = await desk.say("The legend covers the trail", undefined, { files: [file.id] });
    const live = (await desk.post(asked, { step: "Reading the screenshot" })).json() as Message;
    const url = `/api/threads/${asked.thread}/messages/${live.id}/stop`;
    const reply = await desk.person("POST", url);
    return { desk, asked, live, url, reply };
  }

  test("ends the run: the next step, answer and card are all refused", async () => {
    const { desk, asked, reply } = await stopped();
    expect(reply.json().run).toMatchObject({ state: "stopped", stop_seen: false });
    for (const body of [
      { step: "Trying again" },
      { text: "Here it is" },
      { cards: [{ kind: "link", title: "x", url: "https://example.com" }] },
      { answers: undefined, text: "Without naming what it answers" },
    ]) {
      const refused = await desk.post(asked, body);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toBe("stopped");
    }
    const after = (await messages(desk, asked.thread)).at(-1);
    expect(after?.text).toBe("");
    expect(after?.run).toMatchObject({ state: "stopped", stop_seen: true });
    expect(after?.run?.steps).toHaveLength(1);
  });

  test("stopping twice, or after the answer, changes nothing", async () => {
    const { desk, url } = await stopped();
    expect((await desk.person("POST", url)).json().run.state).toBe("stopped");
    const asked = await desk.say("Another");
    const live = (await desk.post(asked, { step: "Working" })).json() as Message;
    await desk.post(asked, { text: "Done" });
    const late = await desk.person("POST", `/api/threads/${asked.thread}/messages/${live.id}/stop`);
    expect(late.json()).toMatchObject({ text: "Done", run: { state: "done" } });
  });

  test("the next message in the thread can be answered", async () => {
    const { desk, asked } = await stopped();
    const next = await desk.say("Do this instead", asked.thread);
    expect((await desk.post(next, { text: "On it." })).statusCode).toBe(201);
    expect((await desk.post(asked, { text: "The old one" })).statusCode).toBe(409);
  });

  test("fix and resend keeps the old message and its files, and asks the bot only the new one", async () => {
    const { desk, asked } = await stopped();
    const again = await desk.say("The legend covers the trail on phones", asked.thread, {
      files: asked.files.map((file) => file.id),
      replaces: asked.id,
    });
    expect(again.files.map((file) => file.name)).toEqual(["legend.png"]);
    const [old, , latest] = await messages(desk, asked.thread);
    expect(old).toMatchObject({ replaced_by: again.id, files: [{ name: "legend.png" }] });
    expect(latest?.id).toBe(again.id);
    const inbox = await desk.bot("GET", "/api/bot/inbox?since=2020-01-01T00:00:00Z");
    expect(inbox.json().messages).toMatchObject([{ id: again.id, replaces: asked.id }]);
    for (const file of [...asked.files, ...again.files]) {
      const got = await desk.bot("GET", `/api/attachments/${file.id}`);
      expect(got.rawPayload.equals(PNG)).toBe(true);
    }
  });

  test("only a stopped message can be resent, and only once", async () => {
    const { desk, asked } = await stopped();
    const body = () => ({ text: "again", key: sendKey(), replaces: asked.id });
    const url = `/api/threads/${asked.thread}/messages`;
    expect((await desk.person("POST", url, body())).statusCode).toBe(201);
    expect((await desk.person("POST", url, body())).json().error).toBe("already_replaced");
    const fresh = await desk.say("fresh", asked.thread);
    const refused = await desk.person("POST", url, { ...body(), replaces: fresh.id });
    expect(refused.json().error).toBe("not_stopped");
  });
});

describe("search", () => {
  test("finds a word from an earlier thread, by its beginning and without its accents", async () => {
    const desk = await TestDesk.start();
    const old = await desk.say("The café by the lake opens at nine");
    await desk.say("Something else entirely");
    for (const q of ["lake", "cafe", "open", "LAKE nine"]) {
      const { hits } = (
        await desk.person("GET", `/api/search?q=${encodeURIComponent(q)}`)
      ).json() as { hits: SearchHit[] };
      expect(hits.map((hit) => hit.message)).toEqual([old.id]);
      expect(hits[0]?.parts.some((part) => part.hit)).toBe(true);
    }
  });

  test("finds the text of an answer that replaced its steps", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("When?");
    await desk.post(asked, { step: "Reading the timetable" });
    await desk.post(asked, { text: "The ferry leaves at noon." });
    const { hits } = (await desk.person("GET", "/api/search?q=ferry")).json();
    expect(hits).toHaveLength(1);
  });

  test("finds a thread by a title no message holds", async () => {
    const desk = await TestDesk.start();
    await desk.bot("POST", "/api/bot/threads", { title: "Nightly report", text: "All fine." });
    const { hits } = (await desk.person("GET", "/api/search?q=nightly")).json();
    expect(hits).toMatchObject([{ title: "Nightly report", message: null }]);
  });

  test.each(['"', "*", 'a" OR "b', "NEAR(", "%", "   "])("takes %p as text", async (q) => {
    const desk = await TestDesk.start();
    await desk.say("nothing to see");
    const reply = await desk.person("GET", `/api/search?q=${encodeURIComponent(q)}`);
    expect(reply.statusCode).toBe(200);
    expect(reply.json().hits).toEqual([]);
  });
});

test("threads and messages come in pages", async () => {
  const desk = await TestDesk.start();
  const first = await desk.say("thread 0");
  for (let i = 1; i < 5; i++) await desk.say(`thread ${i}`);
  const one = (await desk.person("GET", "/api/threads?limit=3")).json() as ThreadList;
  const two = (await desk.person("GET", `/api/threads?limit=3&before=${one.next}`)).json();
  expect([...one.threads, ...two.threads].map((thread) => thread.title)).toEqual([
    "thread 4",
    "thread 3",
    "thread 2",
    "thread 1",
    "thread 0",
  ]);
  expect(two.next).toBeNull();

  for (let i = 1; i < 5; i++) await desk.say(`message ${i}`, first.thread);
  const url = `/api/threads/${first.thread}/messages?limit=3`;
  const late = (await desk.person("GET", url)).json() as MessagePage;
  const early = (await desk.person("GET", `${url}&before=${late.earlier}`)).json() as MessagePage;
  expect([...early.messages, ...late.messages].map((message) => message.text)).toEqual([
    "thread 0",
    "message 1",
    "message 2",
    "message 3",
    "message 4",
  ]);
  expect(early.earlier).toBeNull();
});
