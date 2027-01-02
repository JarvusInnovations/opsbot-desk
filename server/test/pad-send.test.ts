import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Message, PadSent } from "../src/api.ts";
import { chooseLines, sentFrom, withSentMark } from "../src/outline.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import {
  sendKey,
  startedByBot,
  tempDir,
  withoutActs,
  withoutWorkReferences,
  withoutSentLines,
  withoutWorkReports,
} from "./helpers.ts";
import { cloneTest, DAY, EVENT, LAPTOP, MEETING, PHONE, padDesk } from "./pad-desk.ts";

/* Lines of a pad that the person sends to the bot. */

const BODY = `- Hut trip in May
  - [ ] Ask the warden
    - He is there on Mondays
  - [x] Book the train
- The ridge is closed`;

async function sendDesk() {
  const it = await padDesk();
  const { desk } = it;
  await it.write(DAY, BODY);
  /** As the page does: from the version that is there, in the name of the device with the lock. */
  const send = async (lines: number[], more: Record<string, unknown> = {}, key = DAY) => {
    const { pad } = await it.read(key);
    return desk.person("POST", `/api/pads/${encodeURIComponent(key)}/send`, {
      lines,
      version: pad.version,
      device: LAPTOP,
      thread: null,
      key: sendKey(),
      ...more,
    });
  };
  const sent = async (...given: Parameters<typeof send>): Promise<PadSent> => {
    const reply = await send(...given);
    if (reply.statusCode !== 201) throw new Error(reply.body);
    return reply.json();
  };
  const inbox = () =>
    desk.app.store.inbox({ since: "2000-01-01T00:00:00.000Z", limit: 50 }).messages;
  return { ...it, send, sent, inbox };
}

describe("lines that are sent", () => {
  test("make one message in a new thread, with what is under each and what each is", async () => {
    const { sent, read, git, commits, inbox } = await sendDesk();
    const before = commits().length;
    const { message, pad } = await sent([5, 2]);
    expect(message).toMatchObject({
      author: "person",
      text: "- [ ] Ask the warden\n  - He is there on Mondays\n- The ridge is closed",
      stage: { name: "sent" },
      pad: {
        key: DAY,
        kind: "day",
        day: "2027-03-14",
        lines: [
          { kind: "open", depth: 1, text: "Ask the warden" },
          { kind: "bullet", depth: 2, text: "He is there on Mondays" },
          { kind: "bullet", depth: 0, text: "The ridge is closed" },
        ],
      },
    });
    // The lines stay, and only those that were chosen lead to the chat.
    const mark = ` [sent](/chat/${message.thread})`;
    const body = BODY.replace("the warden", `the warden${mark}`).replace(
      "is closed",
      `is closed${mark}`,
    );
    expect(pad).toMatchObject({ body, version: expect.any(String), lines: 5, open_todos: 1 });
    expect((await read()).pad).toEqual(pad);
    expect(commits()).toHaveLength(before + 1);
    expect(git("log", "-1", "--format=%s %ae", "desk/pads")).toBe(
      "pads: 2027-03-14 (5 lines) sam@example.com",
    );
    expect(inbox()).toHaveLength(1);
    expect(inbox()[0]).toMatchObject({
      id: message.id,
      // Called after the words, without the box.
      title: "Ask the warden",
      pad: message.pad as object,
    });
  });

  test("go into a thread that was picked, and a line sent twice has two marks", async () => {
    const { desk, sent, read } = await sendDesk();
    const asked = await desk.say("The hut");
    const one = await sent([1], { thread: asked.thread });
    expect(one.message.thread).toBe(asked.thread);
    expect(one.message.pad?.lines.map(({ kind }) => kind)).toEqual([
      "bullet",
      "open",
      "bullet",
      "done",
    ]);
    const two = await sent([1]);
    expect(two.message.thread).not.toBe(asked.thread);
    // The first mark is not among the words that go the second time.
    expect(two.message.text).toBe(one.message.text);
    expect((await read()).pad.body.split("\n")[0]).toBe(
      `- Hut trip in May [sent](/chat/${asked.thread}) [sent](/chat/${two.message.thread})`,
    );
  });

  test("of an event say which", async () => {
    const { write, lock, sent } = await sendDesk();
    await write(MEETING, "- [ ] Send the minutes", EVENT);
    await lock(MEETING);
    const { message } = await sent([1], {}, MEETING);
    expect(message.pad).toEqual({
      key: MEETING,
      kind: "event",
      day: "2027-03-15",
      title: "Trail committee",
      lines: [{ kind: "open", depth: 0, text: "Send the minutes" }],
    });
  });

  test("wake the bot once, and nothing that is done in the pad afterwards does", async () => {
    const { desk, sent, write, read } = await sendDesk();
    const file = desk.app.config.wakeFile ?? "";
    expect(existsSync(file)).toBe(false);
    const { message } = await sent([2]);
    const lines = () => readFileSync(file, "utf8").trimEnd().split("\n");
    while (!existsSync(file)) await Bun.sleep(5);
    expect(lines().map((line) => JSON.parse(line))).toEqual([
      { at: message.created_at, thread: message.thread, message: message.id },
    ]);
    const { pad } = await read();
    await write(DAY, pad.body.replace("- [ ] Ask", "- [x] Ask"));
    await Bun.sleep(20);
    expect(lines()).toHaveLength(1);
    expect(desk.pushed).toEqual([]);
  });

  test("are one message however often they are sent with the same key", async () => {
    const { sent, commits, inbox } = await sendDesk();
    const key = sendKey();
    const one = await sent([5], { key });
    const again = await sent([5], { key, version: "0".repeat(40), device: PHONE });
    expect(again).toEqual(one);
    expect(inbox()).toHaveLength(1);
    expect(commits()[0]).toBe("pads: 2027-03-14 (5 lines)");
  });
});

describe("nothing is sent", () => {
  test("without the lock, from an older version, or into no thread", async () => {
    const { desk, send, lock, release, write, read, inbox, commits } = await sendDesk();
    const { version } = (await read()).pad;
    await write(DAY, `${BODY}\n- More`);
    const before = commits();
    const older = await send([1], { version });
    expect(older.statusCode).toBe(409);
    expect(older.json()).toMatchObject({
      error: "stale_version",
      message: "This pad was changed since it was opened. Nothing was sent.",
    });
    const nowhere = await send([1], { thread: "0".repeat(20) });
    expect(nowhere.statusCode).toBe(404);
    await lock(DAY, PHONE, true);
    const other = await send([1]);
    expect(other.statusCode).toBe(423);
    expect(other.json().message).toContain(
      "is being edited in Chrome on Mac now. Nothing was sent.",
    );
    await release(DAY, PHONE);
    expect((await send([1])).json()).toMatchObject({ error: "lock_lost", lock: null });
    expect(inbox()).toEqual([]);
    expect(commits()).toEqual(before);
    expect((await desk.bot("POST", `/api/pads/${DAY}/send`, {})).statusCode).toBeGreaterThanOrEqual(
      400,
    );
  });

  test("of empty lines, of lines that are not there, or of too much", async () => {
    const { send, write, inbox } = await sendDesk();
    await write(DAY, `- \n  - [ ] \n- a\n- ${"word ".repeat(4100)}`);
    expect((await send([1])).json().message).toContain("there is nothing to send");
    expect((await send([9])).json().message).toBe("This pad has no such line.");
    expect((await send([4])).json().message).toContain("too much for one message");
    for (const wrong of [{ lines: [] }, { lines: [0] }, { lines: ["1"] }, { thread: "x" }]) {
      expect((await send([3], wrong)).statusCode).toBe(400);
    }
    expect(inbox()).toEqual([]);
  });
});

test("marks that could not be written come with the next save, and its answer has them", async () => {
  const { desk, sent, read, put, lock } = await sendDesk();
  const { messagePads } = desk.app.store;
  const unmarked = messagePads.unmarked.bind(messagePads);
  messagePads.unmarked = () => {
    throw new Error("The disk is full.");
  };
  const { message, pad } = await sent([2, 5]);
  messagePads.unmarked = unmarked;
  expect(pad.body).toBe(BODY);
  expect(message.pad?.lines).toHaveLength(3);
  // The first has moved and is found, and the other says something else by now.
  const typed = BODY.replace("- Hut trip", "- New\n- Hut trip").replace("is closed", "is open");
  await lock();
  const saved = (await put(DAY, { body: typed, base: pad.version })).json();
  const body = typed.replace("the warden", `the warden [sent](/chat/${message.thread})`);
  expect(saved).toMatchObject({ body, lines: 6 });
  expect((await read()).pad).toMatchObject({ body, version: saved.version });
  // Once is enough.
  const next = (await put(DAY, { body: typed, base: saved.version })).json();
  expect(next).not.toHaveProperty("body");
  expect((await read()).pad.body).toBe(typed);
});

cloneTest(
  "the mark is in the bot's remote with the next push, also when it was away at the send",
  async () => {
    const { desk, bot, sent } = await sendDesk();
    await desk.app.records.sync();
    bot.down();
    const { message } = await sent([2]);
    await desk.app.records.sync();
    bot.up();
    await desk.app.records.sync();
    expect(bot.remote("show", "desk/pads:pads/days/2027/03/2027-03-14.md")).toContain(
      `Ask the warden [sent](/chat/${message.thread})`,
    );
    expect(await desk.changes()).toEqual([]);
  },
);

test("a message that is sent again after a stop is still about the same lines", async () => {
  const { desk, sent, inbox } = await sendDesk();
  const { message } = await sent([4]);
  const step = (
    await desk.bot("POST", `/api/bot/threads/${message.thread}/messages`, {
      answers: message.id,
      step: "Looking",
    })
  ).json() as Message;
  await desk.person("POST", `/api/threads/${message.thread}/messages/${step.id}/stop`);
  const again = await desk.say("Book it for June", message.thread, { replaces: message.id });
  expect(again.pad).toEqual(message.pad as NonNullable<Message["pad"]>);
  expect(inbox().map(({ id }) => id)).toEqual([again.id]);
});

test("a store from before lines could be sent opens in place", () => {
  const dataDir = join(tempDir(), "data");
  const store = new Store(dataDir);
  const { thread, id } = startedByBot(store, "Hut trip", { text: "Booked." });
  store.close();
  const old = new Database(join(dataDir, DB_FILE));
  withoutWorkReferences(old);
  withoutActs(old);
  withoutWorkReports(old);
  withoutSentLines(old);
  old.run(
    `PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE message_pads"))}`,
  );
  old.close();
  const now = new Store(dataDir);
  expect(now.message(thread, id)).not.toHaveProperty("pad");
  now.close();
});

describe("the lines that go", () => {
  test("are a list where each that was chosen stands at the left", () => {
    const body = "- a\n  - b\n    - [x] c\n      - d\n- e\n      - [ ] f";
    expect(chooseLines(body, [3, 4, 6])).toEqual({
      marked: [3, 6],
      lines: [
        { kind: "done", depth: 2, text: "c" },
        { kind: "bullet", depth: 3, text: "d" },
        { kind: "open", depth: 3, text: "f" },
      ],
      text: "- [x] c\n  - d\n- [ ] f",
    });
    // One that stands too deep is no code.
    expect(chooseLines(body, [5])?.text).toBe("- e\n  - [ ] f");
  });

  test("leave out what is empty, and keep an empty one over something", () => {
    const body = "- \n  - \n  - [ ] a ^bot [sent](/chat/01)\n- \n- b";
    expect(chooseLines(body, [1, 4, 5])).toEqual({
      marked: [1, 5],
      lines: [
        { kind: "bullet", depth: 0, text: "" },
        { kind: "open", depth: 1, text: "a" },
        { kind: "bullet", depth: 0, text: "b" },
      ],
      text: "-\n  - [ ] a\n- b",
    });
    expect(chooseLines(body, [4])?.lines).toEqual([]);
  });

  test("are marked after the bot's mark, also where another editor wrote no list", () => {
    const marked = (body: string, ...numbers: number[]) =>
      withSentMark(body, sentFrom(body, numbers), "01ab");
    expect(marked("- a ^bot\n  by hand\n- a", 1, 2)).toBe(
      "- a ^bot [sent](/chat/01ab)\n  - by hand [sent](/chat/01ab)\n- a",
    );
    // Of two that say the same it is the one that was meant.
    expect(marked("- a\n- b\n- a", 3)).toBe("- a\n- b\n- a [sent](/chat/01ab)");
  });
});
