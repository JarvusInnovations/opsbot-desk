import { describe, expect, test } from "bun:test";
import type { Message, MessagePage, SearchHit, ThreadList } from "../src/api.ts";
import { matchAll, searchWords } from "../src/store/words.ts";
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
    expect(await desk.wakeLines()).toHaveLength(1);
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
    const [line = ""] = await desk.wakeLines();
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
    expect(done).toMatchObject({ answers: [asked.id], text: "Nothing depends on it." });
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
    expect(after.unread_threads).toEqual([asked.thread]);
    expect(after.as_of).toBe(after.threads[0]?.cursor ?? 0);
    await desk.person("PUT", `/api/threads/${asked.thread}/read`, {
      cursor: after.threads[0]?.cursor,
    });
    expect(await threads(desk)).toMatchObject({ unread: 0, unread_threads: [] });
  });

  test("the list names every chat with something unread, also those on a later page", async () => {
    const desk = await TestDesk.start();
    const started: string[] = [];
    for (const title of ["Hut trip", "Ferry times"]) {
      const reply = await desk.bot("POST", "/api/bot/threads", { title, text: "There is news." });
      started.push((reply.json() as Message).thread);
    }
    const reply = await desk.person("GET", "/api/threads?limit=1");
    const list = reply.json() as ThreadList;
    expect(list.threads).toHaveLength(1);
    expect(list.unread_threads.toSorted()).toEqual(started.toSorted());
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
    // A question is an ask, whichever way it was posted.
    const ask = { text: "Which weekend?", options: cards[1]?.options, why: null };
    expect(sent.cards).toMatchObject([cards[0], { kind: "ask", ask }]);
    expect(sent.cards[0]?.id).toMatch(/^[0-9a-f]{20}$/);
    expect((await threads(desk)).threads[0]).toMatchObject({ title: "Hut trip", unread: 1 });
  });

  test.each([
    [{ kind: "link", title: "x", url: "javascript:alert(1)" }],
    [{ kind: "link", title: "x", url: "https://example.com", onclick: "x" }],
    [{ kind: "link", title: "x", url: "https://[" }],
    [{ kind: "pr", title: "x", url: "https://exa mple.com" }],
    [{ kind: "pr", title: "x", url: "https://example.com:99999/" }],
    [{ kind: "question", text: "x", options: [{ label: "only one" }] }],
    [{ kind: "ask", text: "x", why: "y", options: [{ label: "only one" }] }],
    [{ kind: "ask", text: "x", options: [{ label: "a" }, { label: "b" }] }],
    [
      {
        kind: "ask",
        text: "x",
        why: "y",
        options: [{ label: "a" }, { label: "b" }],
        recommended: 3,
      },
    ],
    [{ kind: "reference", reference: "a".repeat(20) }],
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

  test("a post that names no message is refused wherever the person has written", async () => {
    const { desk, asked } = await stopped();
    const later = await desk.say("And another thing", asked.thread);
    for (const message of [asked, later]) {
      const refused = await desk.post(message, { answers: undefined, text: "Here it is anyway" });
      expect([refused.statusCode, refused.json().error]).toEqual([409, "answers_required"]);
    }
    expect((await messages(desk, asked.thread)).at(-1)?.id).toBe(later.id);
  });

  test("a new chat may not carry on with what was stopped", async () => {
    let now = Date.now();
    const desk = await TestDesk.start(testConfig(), () => new Date(now));
    const start = (body: object = {}) =>
      desk.bot("POST", "/api/bot/threads", { title: "Report", text: "All is well.", ...body });
    const asked = await desk.say("Book it");
    const live = (await desk.post(asked, { step: "Opening the calendar" })).json() as Message;
    expect((await start()).statusCode).toBe(201);
    await desk.person("POST", `/api/threads/${asked.thread}/messages/${live.id}/stop`);

    expect((await start()).json().error).toBe("answers_required");
    expect((await start({ answers: asked.id })).json().error).toBe("stopped");
    expect((await start({ answers: live.id })).statusCode).toBe(400);
    const other = await desk.say("Something else");
    const named = await start({ answers: other.id });
    expect(named.statusCode).toBe(201);
    expect(named.json()).toMatchObject({ answers: [], text: "All is well." });
    // The page learns from the refusal that the bot knows.
    expect((await messages(desk, asked.thread)).at(-1)?.run?.stop_seen).toBe(true);

    now += 31 * 60_000;
    expect((await start()).statusCode).toBe(201);
  });

  test("sending the stopped message again frees new chats, and the old one names the newest", async () => {
    const { desk, asked } = await stopped();
    const start = (body: object = {}) =>
      desk.bot("POST", "/api/bot/threads", { title: "Report", text: "All is well.", ...body });
    const second = await desk.say("Again", asked.thread, { replaces: asked.id });
    expect((await start()).statusCode).toBe(201);
    const live = (await desk.post(second, { step: "Reading" })).json() as Message;
    await desk.person("POST", `/api/threads/${asked.thread}/messages/${live.id}/stop`);
    const third = await desk.say("Once more", asked.thread, { replaces: second.id });
    for (const refused of [
      await desk.post(asked, { text: "The old one" }),
      await start({ answers: asked.id }),
    ]) {
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ error: "replaced", newest: third.id });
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
  test("asks for each word once, the first ten, and only the last as a beginning", () => {
    const query = (text: string) => matchAll(searchWords(text));
    expect(query("Lake LAKE café la")).toBe('"lake" "café" "la"*');
    expect(query("a b lake c")).toBe('"lake"*');
    expect(query("a b")).toBe('"b"*');
    // What froze the server: a hundred one-letter words, each read as a beginning.
    expect(query("a b c d e f g h i j ".repeat(10))).toBe('"j"*');
    const many = Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ");
    expect(query(many).match(/"/g)).toHaveLength(20);
    expect(query(many).match(/\*/g)).toHaveLength(1);
    expect(query(" !? ")).toBe("");
  });

  test("runs the query it built, and no wider one", async () => {
    const desk = await TestDesk.start();
    const kept = await desk.say("the lake opens at nine");
    await desk.say("Hours. The lakeside opens at nine");
    const found = async (q: string) =>
      (await desk.person("GET", `/api/search?q=${encodeURIComponent(q)}`)).json().hits;
    // "lake" is a whole word now that another follows it.
    expect((await found("lake ope")).map((hit: SearchHit) => hit.message)).toEqual([kept.id]);
    expect(await found("lake")).toHaveLength(2);
    // Past the tenth word nothing narrows the search any more.
    const ten = "ant bee cat dog elk fox gnu hen ibis jay";
    const listed = await desk.say(`Animals. ${ten}`);
    expect((await found(`${ten} missing`))[0]).toMatchObject({ message: listed.id });
    expect(await found("ant missing")).toEqual([]);
  });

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

describe("one reply to several messages", () => {
  async function asked() {
    const desk = await TestDesk.start();
    const a = await desk.say("Which train?");
    const b = await desk.say("And is there a sleeper?", a.thread);
    const post = async (answers: string[], body: object) =>
      desk.bot("POST", `/api/bot/threads/${a.thread}/messages`, { answers, ...body });
    return { desk, a, b, post, all: () => messages(desk, a.thread) };
  }

  test("is one message that names them all, oldest first and each once", async () => {
    const { desk, a, b, post, all } = await asked();
    expect((await post([b.id, a.id, b.id], { step: "Reading the timetable" })).statusCode).toBe(
      201,
    );
    const done = await post([a.id, b.id], { text: "The 9:40 pm one, and yes." });
    expect(done.json()).toMatchObject({ answers: [a.id, b.id], run: { state: "done" } });
    const page = await all();
    expect(page).toHaveLength(3);
    expect(page.slice(0, 2).map((message) => message.stage?.name)).toEqual(["reading", "reading"]);
    expect((await threads(desk)).unread).toBe(1);
  });

  test("takes in a message that came while the bot worked, and ends work begun apart", async () => {
    const { desk, a, b, post, all } = await asked();
    const first = (await post([a.id], { step: "Reading the timetable" })).json() as Message;
    const other = (await post([b.id], { step: "Looking for sleepers" })).json() as Message;
    const c = await desk.say("On a Friday", a.thread);
    const done = (await post([a.id, b.id, c.id], { text: "The 9:40 pm one." })).json() as Message;
    expect(done).toMatchObject({ id: other.id, answers: [a.id, b.id, c.id] });
    const page = await all();
    expect(page.filter((message) => message.author === "bot")).toHaveLength(2);
    expect(page.find((message) => message.id === first.id)).toMatchObject({
      text: "",
      landed: null,
      run: { state: "done", steps: [{ text: "Reading the timetable" }] },
    });
  });

  test("is refused when any of them was stopped or sent again, and says which", async () => {
    const { desk, a, b, post, all } = await asked();
    const live = (await post([a.id], { step: "Booking" })).json() as Message;
    await desk.person("POST", `/api/threads/${a.thread}/messages/${live.id}/stop`);
    const stopped = await post([b.id, a.id], { text: "Booked." });
    expect(stopped.statusCode).toBe(409);
    expect(stopped.json()).toMatchObject({ error: "stopped" });
    expect(stopped.json().message).toContain(a.id);
    expect((await all()).find((message) => message.id === live.id)?.run?.stop_seen).toBe(true);

    const again = await desk.say("Which night train?", a.thread, { replaces: a.id });
    const replaced = await post([b.id, a.id], { text: "Booked." });
    expect(replaced.json()).toMatchObject({ error: "replaced", newest: again.id });
    expect(replaced.json().message).toContain(`${a.id} again`);
    expect(await all()).toHaveLength(4);
    expect((await post([b.id, again.id], { text: "The 9:40 pm one." })).statusCode).toBe(201);
  });

  test("stopping it stops them all, until each is sent again", async () => {
    const { desk, a, b, post } = await asked();
    const live = (await post([a.id, b.id], { step: "Booking" })).json() as Message;
    await desk.person("POST", `/api/threads/${a.thread}/messages/${live.id}/stop`);
    for (const message of [a, b]) {
      expect((await post([message.id], { text: "Booked." })).json().error).toBe("stopped");
    }
    const report = () =>
      desk.bot("POST", "/api/bot/threads", { title: "Report", text: "All is well." });
    await desk.say("Which night train?", a.thread, { replaces: a.id });
    expect((await report()).statusCode).toBe(409);
    await desk.say("Any sleeper?", a.thread, { replaces: b.id });
    expect((await report()).statusCode).toBe(201);
  });

  test("names messages of its own thread only", async () => {
    const { desk, a, post } = await asked();
    const other = await desk.say("Something else");
    expect((await post([a.id, other.id], { text: "Yes" })).statusCode).toBe(400);
    expect((await post([], { text: "Yes" })).statusCode).toBe(400);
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

describe("what is unread in a thread", () => {
  const open = async (desk: TestDesk, thread: string, query = "") =>
    (await desk.person("GET", `/api/threads/${thread}/messages${query}`)).json() as MessagePage;
  const read = async (desk: TestDesk, thread: string) => {
    const cursor = desk.app.store.latestCursor();
    await desk.person("PUT", `/api/threads/${thread}/read`, { cursor });
  };

  const post = async (desk: TestDesk, asked: Message, body: object) =>
    (await desk.post(asked, { ...body })).json() as Promise<Message>;

  test("starts at the first answer after the read mark, and counts the answers only", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Is the hut free?");
    await post(desk, asked, { text: "I will look." });
    await read(desk, asked.thread);
    expect((await open(desk, asked.thread)).unread).toBeNull();

    // The person's own message is never new to them, wherever it stands.
    const more = await desk.say("And in June?", asked.thread);
    expect((await open(desk, asked.thread)).unread).toBeNull();
    const first = await post(desk, more, { text: "June is free." });
    await desk.say("Thanks", asked.thread);
    await post(desk, more, { text: "May is full." });
    const page = await open(desk, asked.thread);
    expect(page.unread).toEqual({ first: first.id, count: 2 });

    await read(desk, asked.thread);
    expect((await open(desk, asked.thread)).unread).toBeNull();
  });

  test("steps alone are not, and the answer they end in is", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("How long is the walk?");
    const live = await post(desk, asked, { step: "Looking at the map" });
    await read(desk, asked.thread);
    await post(desk, asked, { step: "Measuring" });
    expect((await open(desk, asked.thread)).unread).toBeNull();
    await post(desk, asked, { text: "Three hours." });
    expect((await open(desk, asked.thread)).unread).toEqual({ first: live.id, count: 1 });
  });

  test("names a first message from an earlier page, and is not said to the bot", async () => {
    const desk = await TestDesk.start();
    const asked = await desk.say("Tell me all");
    const first = await post(desk, asked, { text: "One." });
    for (const text of ["Two.", "Three."]) await post(desk, asked, { text });
    const page = await open(desk, asked.thread, "?limit=2");
    expect(page.messages.map(({ text }) => text)).toEqual(["Two.", "Three."]);
    expect(page.unread).toEqual({ first: first.id, count: 3 });
    expect((await open(desk, asked.thread, `?before=${page.earlier}`)).unread).toBeNull();
    const bots = await desk.bot("GET", `/api/threads/${asked.thread}/messages`);
    expect((bots.json() as MessagePage).unread).toBeNull();
  });
});
