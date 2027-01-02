import { describe, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import type { PadAdded } from "../src/api.ts";
import { LOCK_MS } from "../src/pad-lock.ts";
import { ME, TestDesk, sendKey } from "./helpers.ts";
import { cloneTest, BODY, DAY, EVENT, LAPTOP, MEETING, PHONE, padDesk } from "./pad-desk.ts";

/* Lines the bot adds to a pad. */

async function botDesk(options: Parameters<typeof padDesk>[0] = {}) {
  const it = await padDesk(options);
  const add = (lines: unknown[], key = DAY) =>
    it.desk.bot("POST", `/api/bot/pads/${encodeURIComponent(key)}/lines`, {
      lines: lines.map((line) => (typeof line === "string" ? { text: line } : line)),
    });
  const added = async (...given: Parameters<typeof add>): Promise<PadAdded> => {
    const reply = await add(...given);
    if (reply.statusCode !== 201) throw new Error(reply.body);
    return reply.json();
  };
  /** What is done after an answer: looks until the pad says so. */
  const until = async (body: string) => {
    for (let i = 0; i < 400; i += 1) {
      if ((await it.read()).pad.body === body) return;
      await Bun.sleep(10);
    }
    expect((await it.read()).pad.body).toBe(body);
  };
  return { ...it, add, added, until };
}

describe("with nobody on the pad", () => {
  test("they are one commit of the bot's at its end, each with the mark", async () => {
    const { write, release, added, read, git, commits, cursor, notices } = await botDesk();
    await write(DAY, BODY);
    await release();
    const before = commits().length;
    const from = await cursor();
    const todo = { text: " Call the hut ", todo: true };
    expect(await added(["The stove is fine", todo])).toEqual({
      key: DAY,
      lines: 2,
      waits_for: null,
    });
    expect((await read()).pad).toMatchObject({
      body: `${BODY}\n- The stove is fine ^bot\n- [ ] Call the hut ^bot`,
      lines: 6,
      open_todos: 2,
    });
    expect(commits()).toHaveLength(before + 1);
    expect(git("log", "-1", "--format=%s|%an <%ae>|%cn", "desk/pads")).toBe(
      "pads: 2027-03-14 (6 lines)|Assistant <bot@localhost>|Desk",
    );
    expect((await notices(from)).map(({ type }) => type)).toEqual(["pad.saved"]);
  });

  test("they begin a day that has no record, and not the pad of an event", async () => {
    const { write, release, add, added, read } = await botDesk();
    await added(["First"]);
    expect((await read()).pad.body).toBe("- First ^bot");
    const none = await add(["x"], MEETING);
    expect(none.statusCode).toBe(400);
    expect(none.json()).toMatchObject({
      error: "event_required",
      message: "The person has no pad for that event yet, and only they can begin one.",
    });
    await write(MEETING, "- Minutes", EVENT);
    await release(MEETING);
    await added(["Next one in May"], MEETING);
    expect((await read(MEETING)).pad).toMatchObject({
      body: "- Minutes\n- Next one in May ^bot",
      event: { title: "Trail committee" },
    });
  });

  test("they wake nothing and push nothing", async () => {
    const { desk, added } = await botDesk();
    await added(["The stove is fine"]);
    await Bun.sleep(20);
    expect(existsSync(desk.app.config.wakeFile ?? "")).toBe(false);
    expect(desk.pushed).toEqual([]);
    expect(desk.app.store.presence()).toBeNull();
    expect(desk.app.store.threadsForBot(10)).toEqual([]);
  });

  test("only the bot adds them, one line of words each", async () => {
    const { desk, add, commits, added } = await botDesk();
    const url = `/api/bot/pads/${DAY}/lines`;
    const lines = [{ text: "x" }];
    expect((await desk.person("POST", url, { lines })).statusCode).toBe(403);
    for (const wrong of ["a\nb", "a\u2028b", "   ", "a\tb", "[ ] a", "x".repeat(1001)]) {
      expect((await add([wrong])).statusCode).toBe(400);
    }
    expect((await add([])).statusCode).toBe(400);
    expect((await add([{ text: "a", kind: "done" }])).statusCode).toBe(400);
    expect(() => commits()).toThrow();
    // A mark is the server's to put, and an emoji is a word.
    await added(["🏕️ Hut ^bot [sent](/chat/01ab)"]);
    expect((await desk.bot("GET", `/api/bot/pads/${DAY}`)).json().pad.body).toBe("- 🏕️ Hut ^bot");
  });
});

describe("while a device edits the pad", () => {
  test("they wait, and come with the next save in the same commit", async () => {
    const { lock, put, added, read, commits, git } = await botDesk();
    await lock();
    const first = (await put(DAY, { body: "- a" })).json();
    const before = commits().length;
    expect(await added(["One"])).toEqual({ key: DAY, lines: 1, waits_for: "Chrome on Mac" });
    await added([{ text: "Two", todo: true }]);
    await Bun.sleep(30);
    expect(commits()).toHaveLength(before);
    expect((await read()).pad.body).toBe("- a");

    const saved = (await put(DAY, { body: "- a\n- b", base: first.version })).json();
    const body = "- a\n- b\n- One ^bot\n- [ ] Two ^bot";
    expect(saved).toMatchObject({ body, lines: 4, open_todos: 1 });
    expect((await read()).pad).toMatchObject({ body, version: saved.version });
    expect(commits()).toHaveLength(before + 1);
    expect(git("log", "-1", "--format=%ae", "desk/pads")).toBe("sam@example.com");
    // Once, and the version that came with them is the one to go on from.
    const next = await put(DAY, { body: `${body}!`, base: saved.version });
    expect(next.statusCode).toBe(200);
    expect(next.json()).not.toHaveProperty("body");
  });

  test("they are added when it gives the pad up, and when its lock runs out", async () => {
    let now = Date.parse("2027-03-14T09:00:00Z");
    const { write, lock, release, added, until, git } = await botDesk({ now: () => new Date(now) });
    await write(DAY, BODY);
    await added(["One"]);
    await release();
    await until(`${BODY}\n- One ^bot`);
    expect(git("log", "-1", "--format=%an", "desk/pads")).toBe("Assistant");
    await lock();
    await added(["Two"]);
    now += LOCK_MS + 1;
    await until(`${BODY}\n- One ^bot\n- Two ^bot`);
  });

  test("another device that takes over gets them with its save", async () => {
    const { write, lock, put, added, read } = await botDesk();
    const { version } = await write(DAY, "- a");
    await added(["One"]);
    await lock(DAY, PHONE, true);
    await Bun.sleep(30);
    expect((await read()).pad.body).toBe("- a");
    await put(DAY, { body: "- a!", base: version, device: PHONE });
    expect((await read()).pad.body).toBe("- a!\n- One ^bot");
  });

  test("they come along when lines are sent, which are the ones that were chosen", async () => {
    const { desk, write, added } = await botDesk();
    const { version } = await write(DAY, "- a");
    await added(["One"]);
    const { message, pad } = (
      await desk.person("POST", `/api/pads/${DAY}/send`, {
        lines: [1],
        version,
        device: LAPTOP,
        thread: null,
        key: sendKey(),
      })
    ).json();
    expect(message.text).toBe("- a");
    expect(pad.body).toBe(`- a [sent](/chat/${message.thread})\n- One ^bot`);
  });

  test("a pad with no room is refused before anything waits", async () => {
    const { write, add, release, read } = await botDesk();
    const body = `- ${"x".repeat(99_990)}`;
    await write(DAY, body);
    const full = await add(["a few words"]);
    expect(full.statusCode).toBe(400);
    expect(full.json().message).toBe("That pad has no room for these lines.");
    await release();
    await Bun.sleep(30);
    expect((await read()).pad.body).toBe(body);
  });
});

test("lines that wait are kept when the server ends, and added once it is back", async () => {
  const { desk, write, added, git } = await botDesk();
  await write(DAY, "- a");
  await added(["One", "Two"]);
  const { config } = desk.app;
  await desk.app.close();
  expect(git("show", "desk/pads:pads/days/2027/03/2027-03-14.md")).toEndWith("\n\n- a");
  const again = await TestDesk.start(config);
  const read = async () =>
    (await again.app.inject({ method: "GET", url: `/api/pads/${DAY}`, headers: ME })).json().pad
      .body;
  for (let i = 0; i < 400 && (await read()) === "- a"; i += 1) await Bun.sleep(10);
  expect(await read()).toBe("- a\n- One ^bot\n- Two ^bot");
  expect(again.app.store.padPending.pads()).toEqual([]);
});

cloneTest(
  "they wait on while the clone cannot be read, and are in the bot's remote after",
  async () => {
    const { desk, bot, write, added } = await botDesk();
    await write(DAY, "- a");
    await added(["One"]);
    await desk.app.records.sync();
    await desk.app.close();
    rmSync(desk.clone, { recursive: true });
    bot.down();
    const again = await TestDesk.start(desk.app.config);
    await again.app.records.sync();
    expect(again.app.store.padPending.pads()).toEqual([DAY]);
    bot.up();
    await again.app.records.sync();
    for (let i = 0; i < 400 && again.app.store.padPending.pads().length; i += 1)
      await Bun.sleep(10);
    await again.app.records.sync();
    expect(bot.remote("show", "desk/pads:pads/days/2027/03/2027-03-14.md")).toEndWith(
      "- a\n- One ^bot",
    );
    expect(bot.remote("log", "-1", "--format=%an", "desk/pads")).toBe("Assistant");
  },
  30_000,
);
