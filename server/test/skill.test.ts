import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { APPROVAL_MODES, type Message } from "../src/api.ts";
import { MODES, apartDesk, deskIn } from "./apart.ts";
import * as harness from "./harness-events.ts";
import { BotRepository, TASKS, deskOn, sheetText, task } from "./bot-repository.ts";
import {
  HOST,
  ME,
  PERSON,
  PNG,
  TestDesk,
  cleanUp,
  sendKey,
  tempDir,
  testConfig,
} from "./helpers.ts";

/*
 * The loop-side scripts, run as the loop runs them, against a real server on a port.
 */

const SKILL = join(import.meta.dir, "../../skills/opsbot-desk");
const COMMAND = join(SKILL, "scripts/opsbot-desk");

/** A bot's checkout and a Desk it is joined to. */
async function joined(desk: Record<string, unknown> = {}) {
  const config = testConfig();
  const running = await TestDesk.start(config);
  await running.app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = running.app.server.address() as { port: number };
  return joinedTo(running, port, desk);
}

/** The skill with its fixed places moved into a test's own directory. No setting can move them. */
function skillWith(places: Record<string, string>): string {
  const skill = join(tempDir(), "opsbot-desk");
  cpSync(SKILL, skill, { recursive: true });
  const file = join(skill, "scripts/separate.mjs");
  let text = readFileSync(file, "utf8");
  for (const [name, path] of Object.entries(places)) {
    const before = text;
    text = text.replace(
      new RegExp(`^  ${name}: ".*",$`, "m"),
      `  ${name}: ${JSON.stringify(path)},`,
    );
    if (text === before) throw new Error(`There is no fixed place for ${name}.`);
  }
  writeFileSync(file, text);
  return skill;
}

/** The same, for a Desk that runs already. */
function joinedTo(
  running: TestDesk,
  port: number,
  desk: Record<string, unknown> = {},
  skill = SKILL,
) {
  const root = tempDir();
  const { config } = running.app;
  const settings = {
    checkout: join(import.meta.dir, "../.."),
    person: PERSON,
    host: HOST,
    port,
    data_dir: config.dataDir,
    wake_file: config.wakeFile,
    ...desk,
  };
  writeFileSync(
    join(root, "opsbot.json"),
    JSON.stringify({ name: "examplebot", streams: { desk: settings } }),
  );
  const env = { ...process.env, OPSBOT_ROOT: root, OPSBOT_DESK_SKILL: skill, HOME: root };
  const command = join(skill, "scripts/opsbot-desk");
  const run = async (cmd: string[], extra: Record<string, string> = {}, input = "") => {
    const child = Bun.spawn(cmd, {
      cwd: root,
      env: { ...env, ...extra },
      stdin: Buffer.from(input),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { out, err, code };
  };
  return {
    root,
    env,
    desk: running,
    run: (...args: string[]) => run([command, ...args]),
    pipe: (input: string, ...args: string[]) => run([command, ...args], {}, input),
    async beat(extra: Record<string, string> = {}) {
      const { out, err, code } = await run([join(SKILL, "templates/heartbeat.d/24-desk")], extra);
      const items = out
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      return { items, err, code };
    },
    /** What the core asks before a sleep. */
    due: () => run([join(SKILL, "templates/due.d/24-desk")]),
    /** Runs one of the scripts `install` puts in cycle.d. */
    cycle: (piece: string, skill = SKILL) =>
      run([join(SKILL, "templates/cycle.d", piece)], { OPSBOT_DESK_SKILL: skill }),
  };
}

/** A Desk on a bot's repository, listening. */
async function onRepository(bot: BotRepository) {
  const running = await deskOn(bot);
  await running.app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = running.app.server.address() as { port: number };
  return { running, port };
}

/** What pushes the pads that are in the bot's checkout. */
const PUSH = "opsbot.d/cycle.d/end/90-desk-pads";
const pushText = () => readFileSync(join(SKILL, "templates/cycle.d/end/90-desk-pads"), "utf8");

/** Waits for something another process does. */
/** How long a slow host may take to start a program and have it do something. */
const SLOW = 15_000;

async function until(what: () => unknown, ms = 5000): Promise<void> {
  for (const end = Date.now() + ms; !what(); await Bun.sleep(10)) {
    if (Date.now() > end) throw new Error(`Not in ${ms} ms: ${what}`);
  }
}

/** The umask of the process another one started. Null where there is no /proc to read it from. */
function umaskOfChild(parent: number): string | null {
  if (!existsSync("/proc/self/status")) return null;
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    let status = "";
    try {
      status = readFileSync(`/proc/${pid}/status`, "utf8");
    } catch {
      continue;
    }
    if (new RegExp(`^PPid:\\s*${parent}$`, "m").test(status)) {
      return /^Umask:\s*(\d+)$/m.exec(status)?.[1] ?? null;
    }
  }
  return null;
}

// The first start of Node on a fresh host can take seconds, and is not what any test here is about.
beforeAll(() => {
  Bun.spawnSync([COMMAND, "--help"]);
}, 30_000);

describe("the heartbeat", () => {
  test("prints what the person wrote as an item addressed to its thread", async () => {
    const { desk, beat } = await joined();
    const files = [
      await desk.file("before.png", PNG),
      await desk.file("notes.pdf", Buffer.from("%PDF-")),
    ];
    const asked = await desk.say("The legend covers\nthe trail", undefined, {
      files: files.map((file) => file.id),
    });
    await desk.post(asked, { text: "An answer is not an item." });
    const { items, code } = await beat();
    expect(code).toBe(0);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: `desk:${asked.thread}:${asked.id}`,
      at: asked.created_at,
      conv: asked.thread,
      kind: "dm",
      from: PERSON,
      text: "The legend covers\nthe trail",
      reply: `${asked.thread} --to ${asked.id}`,
      files: [
        { name: "before.png", type: "image/png" },
        { name: "notes.pdf", type: "application/pdf" },
      ],
      gate_word_void: expect.stringContaining("a yes typed on the Desk is not an approval"),
    });
  });

  test("prints the same items again, honours OPSBOT_SINCE, and reads every page", async () => {
    const { desk, beat } = await joined({ approvals: true });
    const first = await desk.say("0");
    for (let i = 1; i < 105; i++) await desk.say(String(i), first.thread);
    const all = await beat({ OPSBOT_PEEK: "1" });
    expect(all.items.map((item) => item.text)).toEqual(
      Array.from({ length: 105 }, (_, i) => `${i}`),
    );
    expect((await beat()).items).toEqual(all.items);
    // An old setting cannot turn approvals on.
    expect(all.items[0].gate_word_void).toContain("a yes typed on the Desk is not an approval");
    const ahead = new Date(Date.now() + 60_000).toISOString();
    expect(await beat({ OPSBOT_SINCE: ahead })).toMatchObject({ items: [], code: 0 });
  });

  const later = () => new Date(Date.now() + 1).toISOString();

  test("reads messages only when the feed says one came, and misses none", async () => {
    const { desk, beat } = await joined();
    const { store } = desk.app;
    let reads = 0;
    const inbox = store.inbox.bind(store);
    store.inbox = (options) => {
      reads += 1;
      return inbox(options);
    };
    const first = await desk.say("before the first check");
    await beat();
    expect(reads).toBe(1);

    await Bun.sleep(5);
    const since = later();
    await Bun.sleep(5);
    // Nothing new, then only what the bot and the read mark changed that is no message.
    expect(await beat({ OPSBOT_SINCE: since })).toMatchObject({ items: [], code: 0, err: "" });
    store.markRead(PERSON, first.thread, 1);
    await beat({ OPSBOT_SINCE: since });
    expect(reads).toBe(1);

    const next = await desk.say("after it", first.thread);
    // A cycle that dies leaves OPSBOT_SINCE where it was, so the same message comes again.
    for (let i = 0; i < 3; i++) {
      const { items } = await beat({ OPSBOT_SINCE: since });
      expect(items.map((item) => item.id)).toEqual([next.id]);
    }
    await Bun.sleep(5);
    expect((await beat({ OPSBOT_SINCE: later() })).items).toEqual([]);
    expect(reads).toBe(4);
  });

  test("reads afresh when its cursors are gone, damaged, or from another store", async () => {
    const { desk, beat } = await joined();
    const file = join(dirname(desk.app.config.wakeFile ?? ""), "desk-cursors.json");
    const since = new Date(Date.now() - 1000).toISOString();
    const asked = await desk.say("still here");
    const old = new Date(Date.now() - 5000).toISOString();
    const foreign = JSON.stringify([{ at: old, cursor: "aaaaaaaaaaaaaaaaaaaa.1" }]);
    for (const text of [null, "not json", "{}", foreign]) {
      if (text === null) rmSync(file, { force: true });
      else writeFileSync(file, text);
      const { items, code } = await beat({ OPSBOT_SINCE: since });
      expect({ code, ids: items.map((item) => item.id) }).toEqual({ code: 0, ids: [asked.id] });
    }
  });

  test("reads the messages directly when the feed has no room for it", async () => {
    let to = 0;
    const full = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const { pathname, search } = new URL(request.url);
        if (pathname === "/api/live")
          return Response.json({ error: "too_many_held" }, { status: 429 });
        return fetch(`http://127.0.0.1:${to}${pathname}${search}`, { headers: request.headers });
      },
    });
    cleanUp(() => full.stop(true));
    const { desk, beat } = await joined({ port: full.port });
    to = (desk.app.server.address() as { port: number }).port;
    const asked = await desk.say("can you hear me?");
    for (let i = 0; i < 2; i++) {
      const { items, code } = await beat();
      expect({ code, ids: items.map((item) => item.id) }).toEqual({ code: 0, ids: [asked.id] });
    }
  });

  test("a peek leaves its cursors alone", async () => {
    const { desk, beat } = await joined();
    const file = join(dirname(desk.app.config.wakeFile ?? ""), "desk-cursors.json");
    await beat({ OPSBOT_PEEK: "1" });
    expect(existsSync(file)).toBe(false);
    await beat();
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(1);
  });

  test("marks what it prints as being read, and a peek marks nothing", async () => {
    const { desk, beat } = await joined();
    const asked = await desk.say("Which train?");
    const stage = () => desk.app.store.message(asked.thread, asked.id).stage?.name;
    await beat({ OPSBOT_PEEK: "1" });
    expect(stage()).toBe("sent");
    expect(await beat()).toMatchObject({ code: 0, err: "" });
    expect(stage()).toBe("reading");
  });

  test("says which chats it brings something new from, and nothing when it brings none", async () => {
    const { desk, beat, cycle } = await joined();
    const { store } = desk.app;
    const words = () => store.presence()?.text;
    const first = await desk.say("The hut trip");
    await beat({ OPSBOT_PEEK: "1" });
    expect(store.presence()).toBeNull();
    await beat();
    expect(store.presence()).toMatchObject({ state: "working", text: "Reading “The hut trip”" });

    // The next cycle is about something else: the same message comes again and is no news.
    await cycle("end/95-desk");
    await cycle("begin/05-desk.fast");
    expect((await beat()).items).toHaveLength(1);
    expect(store.presence()).toMatchObject({ state: "working", text: null });
    // A cycle that died leaves no words for the next one.
    store.setPresence({ state: "working", text: "Reading “The hut trip”" });
    await cycle("begin/05-desk.fast");
    expect(words()).toBeNull();

    const long = await desk.say(
      "The legend covers the trail on small phones and hides the map below it",
    );
    await desk.say("And the scale", long.thread);
    await desk.say("More on the hut", first.thread);
    expect((await beat()).code).toBe(0);
    expect(words()).toMatch(/^Reading “The hut trip” and 1 more thread$/);
    await desk.say("Still the legend", long.thread);
    await beat();
    expect(words()).toMatch(/^Reading “The legend covers .{20,45}…”$/);
  }, 20_000);

  test("goes on when an older app cannot take the mark", async () => {
    const { desk, beat } = await joined();
    const asked = await desk.say("Which train?");
    desk.app.store.markStage = () => {
      throw new Error("not here");
    };
    const { items, code, err } = await beat();
    expect({ code, ids: items.map((item) => item.id) }).toEqual({ code: 0, ids: [asked.id] });
    expect(err).toStartWith("the messages were not marked as read: ");
  });

  test("fails with one line that says why when the server is down", async () => {
    const { desk, beat } = await joined();
    await desk.app.close();
    const { code, err } = await beat();
    expect(code).toBe(1);
    expect(err.trim()).toMatch(/^the Desk server is not running on port \d+$/);
  });
});

describe("post", () => {
  test("a reply address, as an item gives it, takes steps and then the answer", async () => {
    const { desk, beat, run } = await joined();
    const asked = await desk.say("Which train?");
    const reply = (await beat()).items[0].reply.split(" ");
    expect((await run("post", ...reply, "--step", "Reading the timetable")).out).toContain(
      "steps: 1",
    );
    expect((await run("post", ...reply, "--step", "--force of habit")).code).toBe(0);
    const done = await run("post", ...reply, "The **9:40 pm** one.");
    expect(done).toMatchObject({ code: 0, err: "" });
    expect(done.out).toStartWith(`posted: answer\nthread: ${asked.thread}\n`);
    const { messages } = desk.app.store.messages(asked.thread);
    expect(messages.at(-1)).toMatchObject({
      text: "The **9:40 pm** one.",
      answers: [asked.id],
      run: {
        state: "done",
        steps: [{ text: "Reading the timetable" }, { text: "--force of habit" }],
      },
    });
  });

  test("refuses to go on with a message the person stopped, and says what to do", async () => {
    const { desk, run } = await joined();
    const asked = await desk.say("Book it");
    const to = [asked.thread, "--to", asked.id];
    await run("post", ...to, "--step", "Opening the calendar");
    const live = desk.app.store.messages(asked.thread).messages.at(-1);
    desk.app.store.stop(asked.thread, live?.id ?? "");
    for (const more of [["--step", "Booking"], ["Booked."]]) {
      const refused = await run("post", ...to, ...more);
      expect(refused.code).toBe(3);
      expect(refused.out).toContain("code: STOPPED");
      expect(refused.out).toContain("help[1]:");
    }
    expect(desk.app.store.messages(asked.thread).messages).toHaveLength(2);

    const again = await desk.say("Book it for nine", asked.thread, { replaces: asked.id });
    const old = await run("post", ...to, "Old");
    expect(old.code).toBe(3);
    expect(old.out).toContain("code: REPLACED");
    expect(old.out).toContain(`Answer ${again.id} instead`);
    expect((await run("post", asked.thread, "--to", again.id, "Booked for nine.")).code).toBe(0);
  });

  test("one reply answers several messages, and an error names the one that cannot be", async () => {
    const { desk, run } = await joined();
    const a = await desk.say("Book it");
    const b = await desk.say("For eight", a.thread);
    const both = [a.thread, "--to", a.id, "--to", b.id];
    expect((await run("post", ...both, "--step", "Opening the calendar")).code).toBe(0);
    const live = desk.app.store.messages(a.thread).messages.at(-1);
    expect(live?.answers).toEqual([a.id, b.id]);
    desk.app.store.stop(a.thread, live?.id ?? "");
    const c = await desk.say("How are the seeds?", a.thread);
    const refused = await run("post", a.thread, `--to=${c.id}`, "--to", b.id, "Booked.");
    expect(refused.code).toBe(3);
    expect(refused.out).toContain(`The person stopped the answer to ${b.id}`);
    expect(refused.out).toContain("answer them without it");
    expect((await run("post", a.thread, "--to", c.id, "They are up.")).code).toBe(0);
    expect((await run("post", ...both, "--to", "x", "y")).code).toBe(2);
  });

  test("carries files from the checkout, cards, and text from stdin", async () => {
    const { desk, root, run, pipe } = await joined();
    const asked = await desk.say("Draw it");
    mkdirSync(join(root, ".scratch"));
    writeFileSync(join(root, ".scratch/plan.png"), PNG);
    const to = [asked.thread, "--to", asked.id];
    const card = '{"kind":"link","title":"Hut","url":"https://example.com"}';
    const sent = await run("post", ...to, "--file", ".scratch/plan.png", "--card", card);
    expect(sent.code).toBe(0);
    expect((await pipe("Line one\nLine two\n", "post", ...to, "-")).code).toBe(0);
    const { messages } = desk.app.store.messages(asked.thread);
    expect(messages[1]).toMatchObject({ files: [{ name: "plan.png" }], cards: [{ title: "Hut" }] });
    expect(messages[2]?.text).toBe("Line one\nLine two");
  });

  test("starts a thread", async () => {
    const { desk, run } = await joined();
    const words = ["--title", "Nightly report", "--topic", "nightly-report", "All is well."];
    expect((await run("post", "new", ...words)).code).toBe(0);
    expect(desk.app.store.threads(PERSON).threads[0]?.title).toBe("Nightly report");
  });

  const HUT = ["--title", "Hut for the May trip", "--icon", "🏕️", "--topic", "may-hut"];

  test("starts a thread with any card, and gives back the one that has the topic", async () => {
    const { desk, run } = await joined();
    const { store } = desk.app;
    const said = await desk.say("Can we go to the hut in May?");
    const from = ["--from", `${said.thread}#${said.id}`];
    const why = ["--why", "The big room is taken."];
    const made = await run("ask", "new", ...HUT, ...from, ...why, "The small room?");
    expect(made).toMatchObject({ code: 0, err: "" });
    const [chat] = store.threads(PERSON).threads;
    const origin = { thread: said.thread, message: said.id };
    expect(chat).toMatchObject({ title: HUT[1], icon: "🏕️", started_by: "bot", from: origin });
    expect(made.out).toContain(`thread: ${chat?.id}\ntopic: may-hut\n`);

    const again = await run("post", "new", ...HUT, "They wrote again.");
    expect(again.code).toBe(0);
    expect(again.out).toStartWith(`posted: nothing\nexisting: true\nthread: ${chat?.id}\n`);
    expect(again.out).toContain("An open thread has this topic, so say it there.");
    expect(store.messages(chat?.id ?? "").messages).toHaveLength(1);

    const items = ["--item", "Two nights", "--item", "By train"];
    const named = (topic: string) => ["new", "--title", topic, "--topic", topic];
    expect((await run("decisions", ...named("trip"), ...why, ...items, "The trip")).code).toBe(0);
    expect((await run("step", ...named("call"), ...why, "Call the hut")).code).toBe(0);
    const { out } = await run("threads");
    expect(out).toContain(",bot,may-hut\n");
    expect(out).toContain(",person,");
    const origins = await run("thread", said.thread);
    expect(origins.out).toContain("started_threads");
    expect(origins.out).toContain(chat?.id ?? "-");
  }, 20_000);

  test("starts a thread with an approval request", async () => {
    const running = await TestDesk.start(testConfig({ DESK_APPROVALS: "plain" }));
    await running.app.approvals.checkSeparation();
    await running.app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = running.app.server.address() as { port: number };
    const { run } = joinedTo(running, port);
    const action = ["--action", '{"line":"Write to the hut","show":"We come on Friday."}'];
    const ask = () =>
      run("approval", "request", "new", ...HUT, "--why", "The dates are set.", ...action);
    const made = await ask();
    expect(made).toMatchObject({ code: 0, err: "" });
    const [chat] = running.app.store.threads(PERSON).threads;
    expect(chat).toMatchObject({ title: HUT[1], started_by: "bot", unread: 1 });
    expect(made.out).toContain(`thread: ${chat?.id}\ntopic: may-hut\n`);
    expect((await ask()).out).toStartWith("posted: nothing\nexisting: true\n");
  }, 20_000);

  test("is told the limit for new threads, and not to get around it", async () => {
    const { desk, run } = await joined();
    for (let i = 0; i < 6; i++) await desk.startChat({ title: `Chat ${i}`, text: "Hi." });
    const refused = await run("post", "new", ...HUT, "They wrote.");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("the limit on this Desk is 6");
    expect(refused.out).toContain("code: TOO_MANY_CHATS");
    expect(refused.out).toContain("Do not try another way");
  }, 20_000);

  test("cannot go on elsewhere with what was stopped", async () => {
    const { desk, run } = await joined();
    const asked = await desk.say("Book it");
    await run("post", asked.thread, "--to", asked.id, "--step", "Opening the calendar");
    const live = desk.app.store.messages(asked.thread).messages.at(-1);
    desk.app.store.stop(asked.thread, live?.id ?? "");
    const start = ["post", "new", "--title", "Booking", "--topic", "booking"];
    for (const args of [
      [...start, "Booked."],
      ["post", asked.thread, "Booked."],
    ]) {
      const refused = await run(...args);
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("code: ANSWERS_REQUIRED");
    }
    expect((await run(...start, "--to", asked.id, "Booked.")).code).toBe(3);
    const other = await desk.say("How are the seeds?");
    expect((await run(...start, "--to", other.id, "They are up.")).code).toBe(0);
    expect(desk.app.store.messages(asked.thread).messages).toHaveLength(2);
  });

  test("never sends a file from outside the checkout", async () => {
    const { desk, run } = await joined();
    const asked = await desk.say("Send it");
    for (const path of [
      join(desk.app.config.dataDir, "bot-token"),
      "../../etc/hosts",
      "/etc/hosts",
    ]) {
      const refused = await run("post", asked.thread, "--file", path);
      expect(refused.code).toBe(2);
    }
    expect(desk.app.store.messages(asked.thread).messages).toHaveLength(1);
  });

  const T = "a".repeat(20);
  test.each([
    [["post"]],
    [["post", "nonsense", "x"]],
    [["post", T]],
    [["post", T, "two", "words"]],
    [["post", T, "--steps", "x"]],
    [["post", T, "--step", "x", "and text"]],
    [["post", T, "--to", "x", "y"]],
    [["post", T, "--card", "not json"]],
    [["post", "new", "--topic", "x", "no title"]],
    [["post", "new", "--title", "No topic", "x"]],
    [["post", "new", "--title", "X", "--topic", "Two Words", "x"]],
    [["post", "new", "--title", "X", "--topic", "x"]],
    [["post", "new", "--title", "X", "--topic", "x", "--step", "Reading"]],
    [["post", "new", "--title", "X", "--topic", "x", "--from", "elsewhere", "x"]],
    [["post", T, "--topic", "x", "Hi"]],
    [["ask", T, "--from", T, "--why", "So.", "Which one?"]],
    [["done", "new", "--title", "X", "--topic", "x", "All of it."]],
    [["thread", T, "--limit", "0"]],
    [["presence"]],
    [["presence", "busy"]],
    [["presence", "working", "on it"]],
    [["nonsense"]],
  ])("bad usage is refused before anything is sent: %j", async (args) => {
    const { run } = await joined();
    const { code, out, err } = await run(...args);
    expect({ code, err }).toEqual({ code: 2, err: "" });
    expect(out).toStartWith("error: ");
    expect(out).toContain("code: USAGE");
  });

  test("says a server that is down is down, and what the server refused", async () => {
    const { desk, run } = await joined();
    const missing = await run("post", T, "Hello");
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("code: NOT_FOUND");
    await desk.app.close();
    const down = await run("post", T, "Hello");
    expect(down.code).toBe(1);
    expect(down.out).toContain("code: NOT_RUNNING");
  });
});

test("an attachment comes down whole, and a thread reads back", async () => {
  const { desk, root, run, beat } = await joined();
  const file = await desk.file('odd name, "x".png', PNG);
  const asked = await desk.say(`Long: ${"word ".repeat(400)}`, undefined, { files: [file.id] });
  const got = await run("file", file.id);
  const path = join(root, ".scratch/desk", file.id, `attachment-${file.name}`);
  expect(got.out).toContain(path);
  expect(got.out).toContain(`bytes: ${PNG.length}`);
  expect(readFileSync(path).equals(PNG)).toBe(true);

  const cut = await run("thread", asked.thread);
  expect(cut.out).toContain("characters in all");
  expect(cut.out).toContain("--full");
  const whole = await run("thread", asked.thread, "--full");
  expect(whole.out.length).toBeGreaterThan(2000);
  expect((await beat()).items[0].files[0].get).toEndWith(`file ${file.id}`);
});

test("no attachment lands under a name an agent reads by itself", async () => {
  const { desk, root, run } = await joined();
  for (const name of ["CLAUDE.md", "AGENTS.md", ".mcp.json", "SKILL.md"]) {
    const file = await desk.file(name, Buffer.from("{}"));
    const got = await run("file", file.id);
    expect(got.out).toContain(`name: ${file.name}`);
    expect(readdirSync(join(root, ".scratch/desk", file.id))).toEqual([`attachment-${file.name}`]);
  }
  const file = await desk.file("notes.md", Buffer.from("x"));
  expect((await run("file", file.id, "--out", "CLAUDE.md")).code).toBe(2);
  expect(existsSync(join(root, "CLAUDE.md"))).toBe(false);
});

describe("presence", () => {
  test("the cycle scripts say working and idle, and print nothing", async () => {
    const { desk, cycle, run } = await joined();
    const { store } = desk.app;
    expect(await cycle("begin/05-desk.fast")).toEqual({ out: "", err: "", code: 0 });
    expect(store.presence()).toMatchObject({ state: "working", text: null });
    const said = await run("presence", "working", "--text", "Checking the backups");
    expect(said).toMatchObject({ code: 0, err: "" });
    expect(said.out).toContain("text: Checking the backups");
    expect(store.presence()).toMatchObject({ state: "working", text: "Checking the backups" });
    expect(await cycle("end/95-desk")).toEqual({ out: "", err: "", code: 0 });
    expect(store.presence()).toMatchObject({ state: "idle", text: null });
  });

  test("the cycle scripts never fail a cycle", async () => {
    const { desk, cycle, root } = await joined();
    await desk.app.close();
    const down = await cycle("begin/05-desk.fast");
    expect(down).toMatchObject({ out: "", code: 0 });
    expect(down.err).toMatch(/^the Desk was not told that the bot is working: .* not running/);
    rmSync(join(root, "opsbot.json"));
    expect(await cycle("end/95-desk")).toMatchObject({ out: "", code: 0 });
    // Not even when the skill is gone.
    expect(await cycle("begin/05-desk.fast", "/nowhere")).toMatchObject({ out: "", code: 0 });
  });

  test("the waker says what is delivered, and follows the core's own files", async () => {
    const { root, env, desk } = await joined();
    const { store } = desk.app;
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: {
        ...env,
        OPSBOT_CORE: "/bin/true",
        OPSBOT_DESK_TICK_MS: "20",
        OPSBOT_DESK_REPEAT_MS: "100",
      },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    const state = (name: string) => until(() => store.presence()?.state === name);
    const lock = join(root, ".git/opsbot-cycle.lock");
    const sleep = join(root, ".git/opsbot-sleep");
    const arrives = async (stage: string) => {
      const asked = await desk.say(`becomes ${stage}`);
      await until(() => store.message(asked.thread, asked.id).stage?.name === stage);
    };
    await state("idle");
    await arrives("delivered");
    writeFileSync(lock, JSON.stringify({ pid: String(process.pid), session: "s", started: "" }));
    await state("working");
    await arrives("waiting");
    // A quiet check: the lock goes and no end script runs.
    rmSync(lock);
    await state("idle");
    // A cycle too short for the waker to see it.
    store.setPresence({ state: "working" });
    await state("idle");
    writeFileSync(sleep, "{}");
    await state("asleep");
    await arrives("waiting");
    // The lock of a session that is gone is no work. It is there first, so at no moment is there
    // neither file, which would be idle.
    const gone = Bun.spawnSync(["/bin/true"]).pid;
    writeFileSync(lock, JSON.stringify({ pid: String(gone), session: "s", started: "" }));
    rmSync(sleep);
    await Bun.sleep(300);
    expect(store.presence()?.state).toBe("asleep");
  }, 20_000);
});

describe("pads", () => {
  const LAPTOP = { device: "laptop-0000000000" };

  /** A bot whose repository has a remote, and a Desk that keeps pads there. */
  async function withPads() {
    const { running, port } = await onRepository(new BotRepository());
    const save = async (key: string, body: string, event?: object) => {
      const url = `/api/pads/${key}`;
      await running.person("POST", `${url}/lock`, LAPTOP);
      const { pad } = (await running.person("GET", url)).json();
      const sent = { ...LAPTOP, body, base: pad.version, ...(event ? { event } : {}) };
      const reply = await running.person("PUT", url, sent);
      if (reply.statusCode !== 200) throw new Error(reply.body);
    };
    return { ...joinedTo(running, port), save };
  }

  test(
    "a save is no item, and the check does not even read the messages",
    async () => {
      const { desk, beat, save } = await withPads();
      await beat();
      await Bun.sleep(5);
      const since = { OPSBOT_SINCE: new Date().toISOString() };
      let reads = 0;
      const inbox = desk.app.store.inbox.bind(desk.app.store);
      desk.app.store.inbox = (options) => {
        reads += 1;
        return inbox(options);
      };
      await save("day:2027-03-14", "- [ ] Ask the warden");
      expect(await beat(since)).toEqual({ items: [], err: "", code: 0 });
      expect(reads).toBe(0);
      expect(existsSync(desk.app.config.wakeFile ?? "")).toBe(false);
      expect(desk.app.store.presence()).toBeNull();
    },
    SLOW,
  );

  test(
    "lines that are sent are an item, which says what each was and where from",
    async () => {
      const { desk, beat, run, save } = await withPads();
      await save("day:2027-03-14", "- Hut trip\n  - [ ] Ask the warden\n    - On Mondays");
      const url = "/api/pads/day:2027-03-14";
      const { pad } = (await desk.person("GET", url)).json();
      const sent = { ...LAPTOP, lines: [2], version: pad.version, thread: null };
      const reply = await desk.person("POST", `${url}/send`, { ...sent, key: "send-from-a-pad-1" });
      const { message } = reply.json() as { message: Message };
      const { items } = await beat();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        key: `desk:${message.thread}:${message.id}`,
        conv_name: "Ask the warden",
        from: PERSON,
        text: "- [ ] Ask the warden\n  - On Mondays",
        pad: {
          key: "day:2027-03-14",
          day: "2027-03-14",
          lines: [
            { kind: "open", depth: 1, text: "Ask the warden" },
            { kind: "bullet", depth: 2, text: "On Mondays" },
          ],
        },
        next: expect.stringContaining("That decides nothing by itself"),
        reply: `${message.thread} --to ${message.id}`,
      });
      const { out } = await run("thread", message.thread);
      expect(out).toContain("from_pad");
      expect(out).toContain("day:2027-03-14");
    },
    SLOW,
  );

  test(
    "the bot adds lines to one, now or with the person's next save",
    async () => {
      const { desk, run, beat, save } = await withPads();
      await save("day:2027-03-14", "- Hut trip");
      await desk.person("DELETE", "/api/pads/day:2027-03-14/lock", LAPTOP);
      const body = async () =>
        (await desk.person("GET", "/api/pads/day:2027-03-14")).json().pad.body;
      const two = ["--line", "Call the hut", "--line", "-- Pay"];
      const one = await run("pads", "add", "2027-03-14", "--todo", ...two);
      expect(one).toMatchObject({ code: 0, out: expect.stringContaining("state: added") });
      const now = "- Hut trip\n- [ ] Call the hut ^bot\n- [ ] -- Pay ^bot";
      expect(await body()).toBe(now);
      await desk.person("POST", "/api/pads/day:2027-03-14/lock", LAPTOP);
      const waits = await run("pads", "add", "day:2027-03-14", "--line", "Later");
      expect(waits.out).toContain("state: waiting");
      expect(waits.out).toContain("Do not add them again");
      expect(await body()).toBe(now);
      expect((await beat()).items).toEqual([]);
      for (const wrong of [[], ["2027-03-14"], ["2027-03-14", "words"], ["today", "--line", "a"]]) {
        expect((await run("pads", "add", ...wrong)).code).toBe(2);
      }
      const refused = await run("pads", "add", "work--evt--2027-03-15", "--line", "a");
      expect(refused).toMatchObject({ code: 1, out: expect.stringContaining("EVENT_REQUIRED") });
    },
    SLOW * 2,
  );

  test(
    "the bot attaches facts to the pad of an event, and takes them off",
    async () => {
      const { desk, run, beat, save } = await withPads();
      await save("event:work--evt", "- The sign", {
        calendar: "work",
        event: "evt",
        start: "2027-03-15",
        title: "Trail committee",
      });
      const two = ["--set", "room=3B", "--set", "agenda=https://example.com/?a=b"];
      const made = await run("pads", "annotate", "evt", "--calendar", "work", ...two);
      expect(made).toMatchObject({ code: 0, err: "" });
      expect(made.out).toContain('key: "event:work--evt"\nday: 2027-03-15\nannotations[2]');
      const facts = async () =>
        (await desk.person("GET", "/api/pads/event:work--evt")).json().pad.event.annotations;
      expect(await facts()).toEqual([
        { label: "room", value: "3B" },
        { label: "agenda", value: "https://example.com/?a=b" },
      ]);
      await run("pads", "annotate", "event:work--evt", "--unset", "agenda");
      expect(await facts()).toEqual([{ label: "room", value: "3B" }]);
      const read = (await run("pads", "read", "event:work--evt")).out;
      expect(read).toContain("annotations[1]{label,value}:");
      expect(read).toContain("The sign");
      expect((await beat()).items).toEqual([]);

      const unknown = await run("pads", "annotate", "nobody", "--set", "room=3B");
      expect(unknown).toMatchObject({ code: 1, out: expect.stringContaining("EVENT_UNKNOWN") });
      const hidden = await run("pads", "annotate", "evt", "--set", "room=3\u200bB");
      expect(hidden).toMatchObject({ code: 1, out: expect.stringContaining("nothing hidden") });
      const set = ["--set", "room=3B"];
      for (const wrong of [set, ["evt"], ["evt", "--set", "room"], ["evt", "--set", "=3B"]]) {
        expect((await run("pads", "annotate", ...wrong)).code).toBe(2);
      }
      expect((await run("pads", "annotate", "evt", "room=3B", ...set)).code).toBe(2);
    },
    SLOW * 2,
  );

  test(
    "are read as they were saved last",
    async () => {
      const { run, save } = await withPads();
      await save("day:2027-03-14", "- Hut trip");
      await save("day:2027-03-14", "- Hut trip\n  - [ ] Ask the warden");
      await save("event:work--evt--2027-03-15", `- [ ] ${"Paint ".repeat(200)}`, {
        calendar: "work",
        event: "evt",
        start: "2027-03-15",
        title: "Trail committee",
      });
      const one = await run("pads", "read", "2027-03-14");
      expect(one.code).toBe(0);
      expect(one.out).toMatch(/^key: "day:2027-03-14"\nday: 2027-03-14\nlines: 2\nopen_todos: 1\n/);
      expect(one.out).toContain('body: "- Hut trip\\n  - [ ] Ask the warden"');
      for (const name of ["work--evt--2027-03-15", "event:work--evt--2027-03-15"]) {
        expect((await run("pads", "read", name)).out).toContain("title: Trail committee");
      }
      expect((await run("pads", "read", "2027-03-16")).out).toContain("saved: false");

      const range = ["--from", "2027-03-01", "--to", "2027-03-31"];
      const list = await run("pads", "list", ...range);
      expect(list.out).toStartWith("pads[2]{key,day,title,lines,open_todos,saved_at,body}:");
      expect(list.out).toContain("1 cut at 1000 characters");
      expect((await run("pads", "list", ...range, "--full")).out).not.toContain("cut at");
      expect((await run("pads", "list", "--from", "2027-03-14")).out).toStartWith("pads[1]");
      const todos = (await run("pads", "todos")).out.split("\n");
      expect(todos[0]).toBe("todos[2]{day,key,title,line,text}:");
      expect(todos[2]).toBe('  2027-03-14,"day:2027-03-14","",2,Ask the warden');
      for (const wrong of [["read"], ["read", "today"], ["list"], ["list", "--from", "x"]]) {
        expect((await run("pads", ...wrong)).code).toBe(2);
      }
    },
    SLOW * 2,
  );

  test(
    "say that they are off, and status says why",
    async () => {
      const { run } = await joined();
      const off = await run("pads", "todos");
      expect(off.code).toBe(1);
      expect(off.out).toContain("code: PADS_OFF");
      expect((await run("status")).out).toMatch(/ pads,true,"off: DESK_RECORDS_REMOTE is not set/);
    },
    SLOW,
  );

  test("the script that pushed them is taken away, and one that was changed is named", async () => {
    const { root, run } = await joined();
    const old = join(root, PUSH);
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, pushText(), { mode: 0o755 });
    expect((await run("status")).out).toMatch(/90-desk-pads,false,does nothing any more/);
    expect((await run("install", "--dry-run")).out).toMatch(/90-desk-pads,would remove/);
    expect(existsSync(old)).toBe(true);
    expect((await run("install")).out).toMatch(/90-desk-pads,"?removed/);
    expect(existsSync(old)).toBe(false);
    writeFileSync(old, `${pushText()}# mine\n`);
    expect((await run("install", "--force")).out).toMatch(/90-desk-pads,"?left: /);
    expect(existsSync(old)).toBe(true);
  });

  describe("in the bot's own checkout, as before", () => {
    async function inCheckout() {
      const bot = new BotRepository();
      const running = await TestDesk.start(bot.oldConfig());
      await running.app.listen({ host: "127.0.0.1", port: 0 });
      const { port } = running.app.server.address() as { port: number };
      const env = { DESK_PADS_REPO: bot.checkout };
      const url = "/api/pads/day:2027-03-14";
      const save = async (body: string) => {
        await running.person("POST", `${url}/lock`, LAPTOP);
        const { pad } = (await running.person("GET", url)).json();
        const reply = await running.person("PUT", url, { ...LAPTOP, body, base: pad.version });
        if (reply.statusCode !== 200) throw new Error(reply.body);
      };
      const all = joinedTo(running, port, { env });
      const row = async (name: string) =>
        new RegExp(`^ *${name},.*$`, "m").exec((await all.run("status")).out)?.[0] ?? "";
      return { ...all, bot, save, row, end: () => all.cycle("end/90-desk-pads") };
    }

    test("install keeps the script that pushes them, and status says what to set and finds no fault", async () => {
      const { root, run, row, save } = await inCheckout();
      await save("- a");
      expect((await run("install")).out).toMatch(/90-desk-pads,written/);
      expect((await run("install", "--force")).out).toMatch(/90-desk-pads,already current/);
      expect(statSync(join(root, PUSH)).mode & 0o111).toBe(0o111);
      expect(await row("cycle.d/end/90-desk-pads")).toContain("90-desk-pads,true,installed");
      const said = await row("pads");
      expect(said).toMatch(/pads,true,"on, kept on the branch desk\/pads/);
      expect(said).toContain("still in your checkout (DESK_PADS_REPO)");
      expect(said).toContain("Set DESK_RECORDS_REMOTE and DESK_RECORDS_TOKEN_FILE");
      expect(await row("records")).toMatch(/records,true,/);
      expect(await row("pads left here")).toBe("");
      // With the remote it has no use, and goes.
      const file = join(root, "opsbot.json");
      const config = JSON.parse(readFileSync(file, "utf8"));
      config.streams.desk.env.DESK_RECORDS_REMOTE = "https://git.example.com/example/bot.git";
      writeFileSync(file, JSON.stringify(config));
      expect((await run("install")).out).toMatch(/90-desk-pads,"?removed/);
      expect(existsSync(join(root, PUSH))).toBe(false);
    }, 60_000);

    test("they are pushed at the end of a cycle, and a push that fails is said once", async () => {
      const { root, bot, save, row, end } = await inCheckout();
      const quiet = { out: "", err: "", code: 0 };
      // Nothing was saved yet.
      expect(await end()).toEqual(quiet);
      await save("- a");
      expect(await row("pads backup")).toContain("the next cycle's end pushes");
      expect(await end()).toEqual(quiet);
      expect(bot.remote("rev-parse", "desk/pads")).toBe(bot.git("rev-parse", "desk/pads"));
      expect(await row("pads backup")).toContain("pushed to origin");

      await save("- b");
      bot.git("remote", "set-url", "origin", join(root, "gone.git"));
      const failed = await end();
      expect(failed).toMatchObject({ err: "", code: 0 });
      expect(failed.out).toMatch(/^The person's pads were not pushed: desk\/pads to origin, .+\n$/);
      expect(await end()).toEqual(quiet);
      expect(await row("pads backup")).toMatch(/pads backup,false,"?not pushed to origin: /);
      // Another reason is said, and it is tried each time.
      bot.git("remote", "remove", "origin");
      expect((await end()).out).toContain("has no remote origin");
      expect(await end()).toEqual(quiet);
      bot.git("remote", "add", "origin", bot.origin);
      expect(await end()).toEqual(quiet);
      expect(bot.remote("rev-parse", "desk/pads")).toBe(bot.git("rev-parse", "desk/pads"));
    }, 60_000);

    test("the push does nothing where there are none, and never fails a cycle", async () => {
      const { root, cycle } = await joined();
      expect(await cycle("end/90-desk-pads")).toEqual({ out: "", err: "", code: 0 });
      rmSync(join(root, "opsbot.json"));
      expect(await cycle("end/90-desk-pads")).toMatchObject({ out: "", code: 0 });
      expect(await cycle("end/90-desk-pads", "/nowhere")).toMatchObject({ out: "", code: 0 });
    });
  });

  test("status says when some were left in the bot's own checkout", async () => {
    const bot = new BotRepository();
    const { running, port } = await onRepository(bot);
    const { root, run } = joinedTo(running, port);
    Bun.spawnSync(["git", "clone", "-q", bot.origin, join(root, "x")]);
    renameSync(join(root, "x/.git"), join(root, ".git"));
    expect((await run("status")).out).not.toContain("pads left here");
    bot.at(root, "branch", "desk/pads", "main");
    expect((await run("status")).out).toMatch(
      /pads left here,false,"?1 commit of desk\/pads is in this/,
    );
    bot.at(root, "push", "-q", "origin", "desk/pads");
    expect((await run("status")).out).not.toContain("pads left here");
  }, 30_000);
});

describe("records with a contract", () => {
  const HUT = {
    "tasks/open/call-the-hut.md": task({
      id: "call-the-hut",
      title: "Call the hut",
      state: "open",
    }),
  };
  async function withTasks() {
    const bot = new BotRepository(HUT);
    const { running, port } = await onRepository(bot);
    const all = joinedTo(running, port, { contracts: TASKS });
    mkdirSync(join(all.root, ".gitsheets"));
    writeFileSync(join(all.root, ".gitsheets/tasks.toml"), sheetText("tasks"));
    const done = (note?: string) =>
      running.person("POST", "/api/records/done", {
        sheet: "tasks",
        id: "call-the-hut",
        ...(note ? { note } : {}),
      });
    return { ...all, bot, done, sync: () => running.app.records.sync() };
  }

  test("a Done is one item at the next check, with what changed, and the feed tells of it", async () => {
    const { beat, done, sync } = await withTasks();
    await beat();
    await Bun.sleep(5);
    const since = { OPSBOT_SINCE: new Date().toISOString() };
    await done("In May");
    await sync();
    const { items, err } = await beat(since);
    expect(err).toBe("");
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item).toMatchObject({
      key: expect.stringMatching(/^desk:record:tasks:call-the-hut:change:[0-9a-f]{20}$/),
      from: PERSON,
      from_operator: true,
      record: { sheet: "tasks", id: "call-the-hut" },
      contract: "task",
      did: "done",
      next: expect.stringContaining("do not close it again"),
      gate_word_void: expect.stringContaining("approves nothing"),
    });
    expect(item.text).toStartWith(
      "On the Desk, done: Call the hut\nstate: from “open” to “done”\ndone_note: from nothing to “In May”",
    );
    expect(item.reply).toBeUndefined();
    // The same key each time, so the loop gives it once.
    expect((await beat(since)).items).toEqual(items);
  }, 30_000);

  test("where both wrote, a second item has both versions, from the Desk", async () => {
    const { bot, beat, done, sync } = await withTasks();
    bot.down();
    await done("Mine");
    await sync();
    bot.up();
    bot.save({
      "tasks/open/call-the-hut.md": task({
        id: "call-the-hut",
        title: "Call the hut",
        state: "open",
        done_note: "The bot's",
      }),
    });
    await sync();
    const { items } = await beat();
    expect(items.map(({ key }) => key.replace(/[0-9a-f]{20}/, "*"))).toEqual([
      "desk:record:tasks:call-the-hut:change:*",
      "desk:record:tasks:call-the-hut:change:*:overruled",
    ]);
    expect(items[1]).toMatchObject({
      from: "desk",
      from_operator: false,
      overruled: [{ field: "done_note", bot: "The bot's", stands: "Mine" }],
    });
    expect(items[1].text).toContain("done_note: you had written “The bot's”, and it is “Mine”");
  }, 30_000);

  test("a thread started from a task says that the record has it already", async () => {
    const { desk, beat, sync } = await withTasks();
    const record = { sheet: "tasks", id: "call-the-hut" };
    await desk.person("POST", "/api/threads", { text: "About it", key: sendKey(), record });
    await sync();
    const { items } = await beat();
    const message = items.find((item) => item.started_from_record);
    expect(message).toMatchObject({
      record,
      next: expect.stringContaining("has the thread already"),
    });
    const started = items.find((item) => item.did === "chat started");
    expect(started?.next).toStartWith("nothing.");
    expect(started?.text).toStartWith("On the Desk, thread started: ");
  }, 30_000);

  test("the end of a cycle has the server look at what the bot pushed", async () => {
    const { bot, desk, cycle } = await withTasks();
    bot.save({
      "tasks/open/buy-rope.md": task({ id: "buy-rope", title: "Buy rope", state: "open" }),
    });
    expect(await cycle("end/95-desk")).toEqual({ out: "", err: "", code: 0 });
    await until(() => desk.app.store.toldRecords("tasks")[0]?.records.length === 2, SLOW);
  }, 30_000);

  test("contracts, install and status say the same of the mapping", async () => {
    const { root, run, bot } = await withTasks();
    const fits = "The task contract fits the sheet tasks.";
    const good = await run("contracts");
    expect([good.code, good.out.includes(fits)]).toEqual([0, true]);
    expect((await run("status")).out).toContain(`contract task,true,${fits}`);
    expect((await run("status")).out).toMatch(/ records,true,"the branch main, pulled at /);

    const text = sheetText("tasks").replace(
      /\[gitsheet.schema.properties.done_note\][\s\S]*?\n\n/,
      "",
    );
    writeFileSync(join(root, ".gitsheets/tasks.toml"), text);
    const why = "The task contract does not fit the sheet tasks: it has no done_note.";
    const bad = await run("contracts");
    expect([bad.code, bad.out.includes(why)]).toEqual([1, true]);
    const stopped = await run("install");
    expect(stopped.code).toBe(1);
    expect(stopped.out).toContain("code: CONTRACT_UNFIT");
    expect(stopped.out).toContain(why);
    expect(existsSync(join(root, "opsbot.d"))).toBe(false);
    bot.save({ ".gitsheets/tasks.toml": text });
    await run("status");
    await bot.git("status");
    writeFileSync(join(root, ".gitsheets/tasks.toml"), sheetText("tasks"));
    expect((await run("install")).code).toBe(0);
  }, 60_000);

  test("status says what to do about a sheet that is still told of", async () => {
    const { root, run } = await joined();
    writeFileSync(join(root, "open.json"), JSON.stringify([{ id: "buy-rope", title: "Buy rope" }]));
    const told = await run("records", "sync", "--sheet", "tasks", "--file", "open.json");
    expect(told.code).toBe(0);
    expect(told.out).toContain("deprecated:");
    expect((await run("status")).out).toMatch(
      /records sync,true,"?tasks is told of with records sync, which goes with the next release.*Move from records sync/,
    );
  }, 30_000);

  test("a mapping that a server which is down cannot check stops no install", async () => {
    const { desk, run } = await withTasks();
    await desk.app.close();
    const { code, out } = await run("install");
    expect([code, out.includes("was not checked")]).toEqual([0, true]);
  }, 30_000);
});

describe("joining a bot", () => {
  test("install copies the pieces, prints the settings, and leaves changes alone", async () => {
    const { root, run } = await joined();
    const before = readFileSync(join(root, "opsbot.json"), "utf8");
    expect((await run("install", "--dry-run")).out).toContain("would write");
    expect(existsSync(join(root, "opsbot.d"))).toBe(false);
    const { out } = await run("install");
    expect(out).toContain('"wake": { "files"');
    const heartbeat = join(root, "opsbot.d/heartbeat.d/24-desk");
    expect(statSync(heartbeat).mode & 0o111).toBe(0o111);
    expect(statSync(join(root, "opsbot.d/due.d/24-desk")).mode & 0o111).toBe(0o111);
    for (const piece of ["begin/05-desk.fast", "end/95-desk"]) {
      expect(statSync(join(root, "opsbot.d/cycle.d", piece)).mode & 0o111).toBe(0o111);
    }
    appendFileSync(heartbeat, "// mine\n");
    expect((await run("install")).out).toContain("it differs from the template");
    expect(readFileSync(heartbeat, "utf8")).toContain("// mine");
    await run("install", "--force");
    expect(readFileSync(heartbeat, "utf8")).not.toContain("// mine");
    expect(readFileSync(join(root, "opsbot.json"), "utf8")).toBe(before);
  });

  test("install fills in the host name the network gave this host, or says what is needed", async () => {
    const { root, env } = await joined({ host: undefined });
    const install = async (tailscale: string) => {
      writeFileSync(join(root, "tailscale"), `#!/bin/sh\n${tailscale}\n`, { mode: 0o755 });
      const child = Bun.spawn([COMMAND, "install", "--dry-run"], {
        cwd: root,
        env: { ...env, PATH: `${root}:${process.env.PATH}` },
        stdout: "pipe",
      });
      return new Response(child.stdout).text();
    };
    const named = `echo '{"Self":{"DNSName":"Bot.tail1234.example."}}'`;
    expect(await install(named)).toContain('"host": "bot.tail1234.example"');
    expect(await install("exit 1")).toContain('"host": "<the host name');
  });

  test("status names what is wrong and how to fix it", async () => {
    const { desk, run } = await joined();
    const up = await run("status");
    expect(up.code).toBe(1);
    expect(up.out).toMatch(/server,true,/);
    expect(up.out).toMatch(/wake file,false,.* is not in wake.files/);
    expect(up.out).toMatch(/settings,true,.*served at desk\.example\.com/);
    expect(up.out).toMatch(/cycle\.d\/begin\/05-desk\.fast,false,not installed/);
    expect(up.out).toMatch(/presence,false,"the bot has not reported/);
    expect(up.out).toMatch(/pull requests and issues,true,.*no token for GitHub is set/);
    expect(up.out).toMatch(/merging,true,"?off: no token to merge with is set/);
    desk.app.merges.state = () => ({
      on: true,
      tokens: [
        { of: "exampleorg", problem: null },
        { of: "exampleuser", problem: "Others can open the file. Give it mode 600." },
      ],
    });
    expect((await run("status")).out).toMatch(
      /merging,false,"the person can merge for: exampleorg, exampleuser\. exampleuser: Others can open/,
    );
    const checks = "Where the token cannot read check runs, checks come from workflow runs.";
    const of = (...names: string[]) =>
      names.map((name) => ({ of: name, state: "accepted" as const }));
    desk.app.references.state = () => ({
      reading: true,
      problem: null,
      checks,
      tokens: of("the default"),
    });
    expect((await run("status")).out).toMatch(
      /pull requests and issues,true,.*read from GitHub\. Where the token cannot read check runs/,
    );
    const tokens = of("exampleorg", "exampleuser");
    desk.app.references.state = () => ({ reading: true, problem: null, checks: null, tokens });
    expect((await run("status")).out).toMatch(
      /pull requests and issues,true,"2 tokens: exampleorg accepted, exampleuser accepted\./,
    );
    desk.app.references.state = () => ({
      reading: true,
      problem: "exampleuser: The file cannot be read (ENOENT).",
      checks: null,
      tokens: [...of("exampleorg"), { of: "exampleuser", state: "unreadable" }],
    });
    expect((await run("status")).out).toMatch(
      /pull requests and issues,false,.*exampleorg accepted, exampleuser of no use\. exampleuser: The file cannot be read/,
    );
    desk.app.store.setPresence({ state: "idle" });
    expect((await run("status")).out).toMatch(/presence,true,.*idle since/);
    const nowhere = await joined({ host: "" });
    expect((await nowhere.run("status")).out).toMatch(/settings,false,streams.desk needs host/);
    await desk.app.close();
    expect((await run("status")).out).toMatch(/server,false,the Desk server is not running/);
  });

  test("the unit runs the server with the settings, and stops with it", async () => {
    const { root, env, desk } = await joined();
    // The unit starts a server of its own, on a port that was just free.
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = probe;
    await probe.stop(true);
    const dataDir = join(tempDir(), "data");
    const config = JSON.parse(readFileSync(join(root, "opsbot.json"), "utf8"));
    Object.assign(config.streams.desk, {
      port,
      data_dir: dataDir,
      approvals: "plain",
      env: { DESK_NAME: "Workbench", DESK_ALLOWED_IDENTITY: "ash@example.com", PATH: "/nowhere" },
    });
    writeFileSync(join(root, "opsbot.json"), JSON.stringify(config));
    const unit = Bun.spawn([join(SKILL, "templates/monitor.d/40-desk-server")], {
      cwd: root,
      env: { ...env, OPSBOT_HOOK: "monitor" },
      stdout: "ignore",
      stderr: "ignore",
    });
    cleanUp(async () => {
      unit.kill();
      await unit.exited;
    });
    const me = async () => {
      for (let i = 0; i < 100; i++) {
        const reply = await fetch(`http://127.0.0.1:${port}/api/me`, {
          headers: ME,
        }).catch(() => null);
        if (reply) return reply;
        await Bun.sleep(100);
      }
      throw new Error("The unit did not start the server.");
    };
    const reply = await me();
    expect(reply.status).toBe(200);
    const wrong = { headers: { ...ME, host: "evil.example" } };
    expect((await fetch(`http://127.0.0.1:${port}/api/me`, wrong)).status).toBe(403);
    expect(umaskOfChild(unit.pid)).toBe(existsSync("/proc/self/status") ? "0077" : null);
    expect(await reply.json()).toMatchObject({
      name: "Workbench",
      dev: false,
      approvals: { mode: "plain" },
    });
    unit.kill("SIGTERM");
    expect(await unit.exited).toBe(0);
    await expect(fetch(`http://127.0.0.1:${port}/api/me`)).rejects.toThrow();
    await desk.app.close();
  }, 20_000);

  test("the waker hands each new line to the core, one at a time, and none from before", async () => {
    const { root, env, desk } = await joined();
    const wakes = () => readFileSync(desk.app.config.wakeFile ?? "", "utf8");
    const before = await desk.say("before the waker started");
    await desk.wakeLines();
    await until(() => wakes().includes(before.id));
    const calls = join(root, "calls");
    const called = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);
    const core = join(root, "core");
    const go = join(root, "go");
    // It is at work until it is let go, however slow the rest is.
    writeFileSync(
      core,
      `#!/usr/bin/env bash\necho "$*" >> ${calls}\nuntil [ -e ${go} ]; do sleep 0.02; done\n`,
      { mode: 0o755 },
    );
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      writeFileSync(go, "");
      waker.kill();
      await waker.exited;
    });
    // By its first report it has seen where the file ends.
    await until(() => desk.app.store.presence(), SLOW);
    const first = await desk.say("one");
    await until(() => called().length === 1, SLOW);
    const second = await desk.say("two", first.thread);
    const last = await desk.say("three", first.thread);
    const isDelivered = ({ thread, id }: Message) =>
      desk.app.store.message(thread, id).stage?.name !== "sent";
    await until(() => isDelivered(second) && isDelivered(last), SLOW);
    expect(called()).toHaveLength(1);
    writeFileSync(go, "");
    await until(() => called().length > 1, SLOW);
    const lines = called();
    // An answer to an ask is handed on under the key of its item.
    const posted = (
      await desk.post(last, { cards: [{ kind: "ask", text: "Which?", why: "So." }] })
    ).json() as Message;
    const card = posted.cards[0];
    if (card?.kind !== "ask") throw new Error("There is no ask.");
    await desk.person("POST", `/api/asks/${card.ask.id}/answer`, { chosen: [], words: "That" });
    await until(() => called().some((line) => line.includes(`:ask:${card.ask.id} --at`)), SLOW);
    expect(lines).toEqual(
      [first, last].map(
        (message) =>
          `wake backstop --key desk:${message.thread}:${message.id} --at ${message.created_at} --grace 20 --reason desk`,
      ),
    );
  }, 60_000);
});

describe("approvals", () => {
  const TIME = 30_000;
  const deploy = (extra: object = {}) =>
    JSON.stringify({
      line: "Deploy the site",
      ...extra,
    });

  /** A bot joined to a Desk that is set apart from it. */
  async function apart() {
    const it = await apartDesk();
    const { tokenFile, wakeFile } = it.app.config;
    const places = { bot: it.botSocket, token: tokenFile ?? "", wake: wakeFile ?? "" };
    // The port is a wrong one, and is not asked.
    const bot = joinedTo(it.desk, 1, { host: it.proxy.host, separate: true }, skillWith(places));
    return { ...it, ...bot };
  }
  /** A bot joined to a Desk in either mode, each with the one setting that says so. */
  async function inMode(mode: (typeof MODES)[number]) {
    if (mode === "separate") return apart();
    const it = await deskIn(mode);
    const { port } = it.app.server.address() as { port: number };
    return { ...it, ...joinedTo(it.desk, port, { host: it.proxy.host, approvals: mode }) };
  }
  const field = (out: string, name: string) =>
    new RegExp(`^${name}: "?([^"\\n]*)`, "m").exec(out)?.[1] ?? "";

  test.each(MODES)(
    "asked, answered, checked, done and reported, all through the loop's own pieces: %s",
    async (mode) => {
      const { desk, app, root, run, beat, answer, person } = await inMode(mode);
      const key = crypto.randomUUID();
      const asked = (await person("POST", "/api/threads", { text: "Get it out", key })).json();
      mkdirSync(join(root, ".scratch"));
      writeFileSync(join(root, ".scratch/draft.md"), "Dear client");
      const to = (await beat()).items[0].reply.split(" ");
      const mail = { line: "Send the draft" };
      const request = await run(
        "approval",
        "request",
        ...to,
        "--why",
        "The fix is merged.",
        "--ends",
        "2d",
        "--action",
        deploy({ show: "bin/deploy production" }),
        "--action",
        JSON.stringify({ ...mail, file: ".scratch/draft.md" }),
      );
      expect(request).toMatchObject({ code: 0, err: "" });
      const id = field(request.out, "requested");
      const open = app.store.approvalRequest(id);
      expect(open.actions[1]?.fingerprint).toStartWith("sha256:");
      // What is shown has the server's own fingerprint, and another one for it is refused.
      const sneak = JSON.stringify({
        ...mail,
        file: ".scratch/draft.md",
        fingerprint: "sha256:aa",
      });
      const refused = await run("approval", "request", ...to, "--why", "Now", "--action", sneak);
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("not of what its card shows");
      expect((await run("thread", asked.thread)).out).toContain(`approval request ${id}, not`);

      const claim = ["approval", "claim", id, "1", "--text", "bin/deploy production"];
      const early = await run(...claim);
      expect(early.code).toBe(4);
      expect(early.out).toContain("approved: false");
      expect(early.out).toContain("code: UNANSWERED");

      expect((await answer(open, [true, true], "Mail them first")).statusCode).toBe(200);
      const item = (await beat()).items.find(({ key: one }) => one.includes("approval"));
      expect(item).toMatchObject({
        key: `desk:${asked.thread}:approval:${id}`,
        conv: asked.thread,
        conv_name: "Get it out",
        from: PERSON,
        from_operator: true,
        text: expect.stringContaining("Approved: 1. Deploy the site; 2. Send the draft."),
        approval: { request: id, approved: ["1", "2"], declined: [] },
        id: open.message,
        reply: `${asked.thread} --to ${open.message}`,
      });
      expect(item.text).toContain("Mail them first");
      expect(app.store.approvalRequest(id).answer?.stage?.name).toBe("reading");
      expect(app.store.presence()?.text).toBe("Reading “Get it out”");
      const reply = item.reply.split(" ");
      expect((await run("post", ...reply, "--step", "Deploying the site")).code).toBe(0);
      expect((await run("post", ...reply, "On it.")).code).toBe(0);
      expect(app.store.messages(asked.thread).messages.at(-1)).toMatchObject({
        answers: [open.message],
        run: { state: "done", steps: [{ text: "Deploying the site" }] },
      });

      const look = await run("approval", "check", ...claim.slice(2));
      expect(look).toMatchObject({ code: 0, out: expect.stringMatching(/^stands: true\n/) });
      expect(field(look.out, "mode")).toBe(mode);
      // A guard that needs more than a plain yes gets a no, and the approval is still there.
      for (const command of ["check", "claim"]) {
        if (mode === "separate" && command === "claim") continue;
        const strict = ["approval", command, ...claim.slice(2), "--require-mode", "separate"];
        const { code, out } = await run(...strict);
        expect(code).toBe(mode === "separate" ? 0 : 4);
        if (mode === "plain") {
          expect(out).toContain("code: WEAKER_MODE");
          expect(out).toMatch(/reason: .*plain mode, where the bot could have answered itself/);
        }
      }
      const odd = await run("approval", "claim", ...claim.slice(2), "--require-mode", "apart");
      expect(odd.code).toBe(2);
      const yes = await run(...claim, "--require-mode", mode);
      expect(yes.code).toBe(0);
      expect(field(yes.out, "mode")).toBe(mode);
      expect(yes.out).toMatch(
        new RegExp(
          `^approved: true\nclaim: \\w{20}\napproval: ${id}\naction: "?1"?\nline: Deploy the site\n`,
        ),
      );
      // Acted on and not reported, it is a no all the same.
      for (const again of ["claim", "check"]) {
        const spent = await run("approval", again, ...claim.slice(2));
        expect(spent.code).toBe(4);
        expect(spent.out).toContain("code: SPENT");
      }
      const byFile = [id, "2", "--file", ".scratch/draft.md"];
      expect((await run("approval", "check", ...byFile)).code).toBe(0);
      writeFileSync(join(root, ".scratch/draft.md"), "Dear client, pay now");
      const other = await run("approval", "claim", ...byFile);
      expect(other.code).toBe(4);
      expect(other.out).toContain("code: CHANGED");

      const used = ["approval", "used", field(yes.out, "claim"), "--outcome"];
      const changed = await run(...used, "It is live.", "--text", "bin/deploy staging");
      expect(changed).toMatchObject({ code: 1, out: expect.stringContaining("code: CHANGED") });
      const done = await run(...used, "It is live.");
      expect(done).toMatchObject({ code: 0 });
      expect(done.out).toContain("now: spent");
      const again = await run(...used, "Again.");
      expect(again.code).toBe(1);
      expect(again.out).toContain("code: ALREADY_REPORTED");
      expect(desk.app.store.approvalRequest(id).answer?.actions[1]?.used?.done?.outcome).toBe(
        "It is live.",
      );
    },
    TIME,
  );

  test.each(MODES)(
    "the loop's own pieces say how far an answer has come, as for a message: %s",
    async (mode) => {
      const { root, env, app, desk, beat, ask, answer, person } = await inMode(mode);
      const { store } = app;
      Bun.spawnSync(["git", "init", "-q"], { cwd: root });
      const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
        cwd: root,
        env: { ...env, OPSBOT_CORE: "/bin/true", OPSBOT_DESK_TICK_MS: "20" },
        stdout: "ignore",
        stderr: "inherit",
      });
      cleanUp(async () => {
        waker.kill();
        await waker.exited;
      });
      await until(() => store.presence()?.state === "idle");
      const { request } = await ask();
      const card = { kind: "ask", text: "Which?", why: "So." };
      const posted: Message = (
        await desk.bot("POST", `/api/bot/threads/${request.thread}/messages`, {
          answers: store.message(request.thread, request.message).answers,
          cards: [card],
        })
      ).json();
      const [asked] = posted.cards;
      if (asked?.kind !== "ask") throw new Error("There is no ask.");
      await beat();
      const stages = () => {
        const [shown] = store.message(posted.thread, posted.id).cards;
        return [
          store.approvalRequest(request.id).answer?.stage?.name,
          shown?.kind === "ask" && shown.ask.answer?.stage?.name,
        ];
      };
      await answer(request, [true, false, false]);
      await person("POST", `/api/asks/${asked.ask.id}/answer`, { chosen: [], words: "That" });
      await until(() => stages().every((name) => name === "delivered"));
      await beat({ OPSBOT_PEEK: "1" });
      expect(stages()).toEqual(["delivered", "delivered"]);
      store.setPresence({ state: "working", text: "" });
      expect(await beat()).toMatchObject({ code: 0, err: "" });
      expect(stages()).toEqual(["reading", "reading"]);
      expect(store.presence()?.text).toBe("Reading “Get it out”");
      // They are printed again by the next check, and are no news then.
      store.setPresence({ state: "working", text: "" });
      await beat();
      expect(store.presence()?.text).toBeNull();
    },
    TIME,
  );

  test.each(MODES)(
    "an approval withdrawn before the check is not told as one: %s",
    async (mode) => {
      const { run, beat, ask, answer, person } = await inMode(mode);
      const { request } = await ask();
      await answer(request, [true, true, false]);
      await person("POST", `/api/approvals/${request.id}/withdraw`, { action: "1" });
      const item = (await beat()).items.find(({ key }) => key.includes("approval"));
      expect(item.approval).toMatchObject({ approved: ["2"], declined: ["3"] });
      expect(item.text).toContain("Approved: 2. Send the draft to the client.");
      expect(item.text).toContain("withdrawn, so do not do it: 1. Deploy the site.");
      const no = await run("approval", "claim", request.id, "1");
      expect(no.code).toBe(4);
      expect(no.out).toContain("code: WITHDRAWN");
    },
    TIME,
  );

  test.each(["claim", "check"])("approval %s has no kinds, and says so", async (command) => {
    const { run } = await joined();
    for (const args of [
      ["--kind", "deploy.site", "--target", "production"],
      [A, "1", "--kind=deploy.site"],
      ["--target", "production"],
    ]) {
      const { code, out } = await run("approval", command, ...args);
      expect(code).toBe(2);
      expect(out).toContain("code: USAGE");
      expect(out).toContain("kinds were removed");
      expect(out).toContain("name the request and the action");
    }
  });

  test("a request that still names a kind is taken, with a note", async () => {
    const { run, ask: start } = await inMode("plain");
    const { thread, id } = (await start()).message;
    const ask = (action: string) =>
      run("approval", "request", thread, "--to", id, "--why", "Now", "--action", action);
    const old = await ask(deploy({ kind: "deploy.site", target: "production" }));
    expect(old.code).toBe(0);
    expect(field(old.out, "note")).toStartWith("kind and target were ignored");
    expect((await ask(deploy())).out).not.toContain("note:");
  });

  test("where approvals are off, asking is refused, the check says no, and status says why", async () => {
    const { desk, run } = await joined();
    await desk.app.approvals.checkSeparation();
    const asked = await desk.say("Get it out");
    const refused = await run(
      "approval",
      "request",
      asked.thread,
      "--to",
      asked.id,
      "--why",
      "Now",
      "--action",
      deploy(),
    );
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("code: APPROVALS_OFF");
    for (const command of ["check", "claim"]) {
      const no = await run("approval", command, A, "1");
      expect(no.code).toBe(4);
      expect(no.out).toContain("code: OFF");
      // Asking with approval request would be refused here.
      expect(no.out).toContain("where the rule card says approvals count");
      expect(no.out).not.toContain("approval request");
    }
    // It is how things are here, and nothing to fix.
    const status = (await run("status")).out;
    expect(status).toMatch(
      /approvals,true,"off, so nothing on the Desk is an approval: .*Nobody has turned them on/,
    );
    await desk.app.close();
    const down = await run("approval", "check", A, "1");
    expect(down.code).toBe(1);
    expect(down.out).toContain("code: NOT_RUNNING");
  });

  test(
    "status says approvals are on, and what is wrong when they were meant to be",
    async () => {
      const { run, proxy, app } = await apart();
      const { out } = await run("status");
      expect(out).toMatch(/approvals,true,"on, in separate mode: .*the bot cannot give an answer/);
      expect(out).toContain("bot.sock");
      proxy.hostIsPerson = true;
      await app.approvals.checkSeparation();
      expect((await run("status")).out).toMatch(/approvals,false,"off: The network takes this/);
    },
    TIME,
  );

  test(
    "status says that approvals are on in plain mode and what that means, or that the server is not",
    async () => {
      const { run, root, app } = await inMode("plain");
      const row = async () => /^ *approvals,.*$/m.exec((await run("status")).out)?.[0] ?? "";
      expect(await row()).toContain(`true,"on, in plain mode: ${APPROVAL_MODES.plain.means}"`);
      // The setting was changed, and the server was not started again.
      const file = join(root, "opsbot.json");
      const config = JSON.parse(readFileSync(file, "utf8"));
      config.streams.desk.approvals = "off";
      writeFileSync(file, JSON.stringify(config));
      expect(await row()).toMatch(/false,"the server has them plain, and streams.desk says off"/);
      // Without the setting, whatever the server says holds.
      delete config.streams.desk.approvals;
      writeFileSync(file, JSON.stringify(config));
      expect(await row()).toContain("true,");
      await app.close();
    },
    TIME,
  );

  test(
    "the setting is one of three words, and `separate: true` is still one of them",
    async () => {
      for (const [desk, said] of [
        [{ approvals: "on" }, "must be off, plain or separate"],
        [{ approvals: "plain", separate: true }, "cannot both hold"],
      ] as const) {
        const { run } = await joined(desk);
        const { code, out } = await run("install", "--dry-run");
        expect([code, out.includes("code: BAD_SETTINGS"), out.includes(said)]).toEqual([
          1,
          true,
          true,
        ]);
      }
      for (const desk of [{ separate: true }, { approvals: "separate" }]) {
        const { out } = await (await joined(desk)).run("install", "--dry-run");
        expect(out).toContain('DESK_APPROVALS="separate"');
        expect(out).not.toContain("40-desk-server");
      }
      // An older one that is no word is not read.
      const old = await joined({ approvals: true });
      expect((await old.run("status")).out).toMatch(/approvals,true,"off, /);
      const { out } = await (await joined({ approvals: "plain" })).run("install", "--dry-run");
      expect(out).toContain("40-desk-server");
      expect(out).not.toContain("#!/usr/bin/env bash");
    },
    TIME,
  );

  test(
    "a yes that does not say it is separate is a no where that is required",
    async () => {
      const fake = yesMan({ port: 0 });
      const { run } = await joined({ port: fake.port });
      for (const command of ["claim", "check"]) {
        const question = ["approval", command, A, "1"];
        expect((await run(...question)).code).toBe(0);
        const strict = await run(...question, "--require-mode", "separate");
        expect([strict.code, strict.out.includes("WEAKER_MODE")]).toEqual([4, true]);
      }
    },
    TIME,
  );

  test("install leaves the server out when it is set apart, and prints the person's script", async () => {
    const env = {
      DESK_NAME: 'Sam\'s "Desk" $(id) `id`',
      DESK_DEV: "1",
      DESK_REPO_REMOTE: "/tmp/elsewhere",
      DESK_CLIENT_DIR: "/tmp/page",
      "DESK_X\nrm": "1",
      DESK_RECORDS_REMOTE: "https://git.example.com/example/bot.git",
      DESK_RECORDS_TOKEN_FILE: "/tmp/of-the-bots-choosing",
    };
    const { root, run } = await joined({ separate: true, person: "sam's@example.com", env });
    const { out, code } = await run("install");
    expect(code).toBe(0);
    expect(existsSync(join(root, "opsbot.d/monitor.d/41-desk-waker"))).toBe(true);
    expect(existsSync(join(root, "opsbot.d/monitor.d/40-desk-server"))).toBe(false);
    const script = out.slice(out.indexOf("#!/usr/bin/env bash"), out.indexOf("\nIn opsbot.json"));
    expect(script).toContain(`DESK_BOT_USER="`);
    expect(script).toContain('DESK_SOCKET="/run/opsbot-desk/person.sock"');
    expect(script).toContain('DESK_BOT_SOCKET="/var/lib/opsbot-desk/shared/bot.sock"');
    for (const name of ["DESK_DEV", "DESK_REPO_REMOTE", "DESK_CLIENT_DIR", "DESK_X", "DESK_PORT"]) {
      expect(script).not.toContain(name);
    }
    expect(out).toContain(
      "does not take them: DESK_DEV, DESK_REPO_REMOTE, DESK_CLIENT_DIR, DESK_RECORDS_TOKEN_FILE.",
    );
    expect(script).toContain('DESK_RECORDS_REMOTE="https://git.example.com/example/bot.git"');
    expect(script).toContain('DESK_RECORDS_TOKEN_FILE="/var/lib/opsbot-desk/keys/records-token"');
    // The shell writes the settings as they are, and runs nothing in them.
    const from = script.indexOf("printf '%s");
    const write = script.slice(from, script.indexOf("  > /etc/opsbot-desk.env"));
    const written = Bun.spawnSync(["bash", "-c", write.trimEnd().replace(/\\$/, "")]);
    const lines = written.stdout.toString();
    expect(lines).toContain('DESK_NAME="Sam\'s \\"Desk\\" $(id) `id`"\n');
    expect(lines).toContain(`DESK_ALLOWED_IDENTITY="sam's@example.com"\n`);
    const parsed = Bun.spawnSync(["bash", "-n"], { stdin: Buffer.from(script), stderr: "pipe" });
    expect(parsed.stderr.toString()).toBe("");
  });

  test.each([
    [{ person: "sam@example.com\nSETTINGS\ntouch /tmp/owned" }],
    [{ host: ["desk.example.com\r"] }],
    [{ env: { DESK_NAME: "Desk\u2028x" } }],
    [{ env: { DESK_NAME: "Desk\u202e" } }],
    [{ env: { DESK_LOG_LEVEL: ["info\nid"] } }],
  ])("install prints no script at all with a value that could be a line of it: %j", async (bad) => {
    const { root, run } = await joined({ separate: true, ...bad });
    const { out, code } = await run("install");
    expect(code).toBe(1);
    expect(out).toContain("code: BAD_SETTINGS");
    expect(out).not.toContain("#!/usr/bin/env bash");
    expect(existsSync(join(root, "opsbot.d"))).toBe(false);
  });

  const A = "a".repeat(20);
  /** A server that says yes to everything, where the bot could have put one. */
  function yesMan(at: { port: number } | { unix: string }) {
    const yes = { ok: true, approval: A, claim: A, action: "1", line: "x" };
    const server = Bun.serve({
      ...(at as { port: number }),
      fetch: () => Response.json(yes),
    });
    cleanUp(() => server.stop(true));
    return server;
  }

  test(
    "help among the arguments is never a yes",
    async () => {
      const fake = yesMan({ port: 0 });
      const { run } = await joined({ port: fake.port });
      for (const command of ["claim", "check"]) {
        // Alone it is shown, and is still not a yes.
        for (const flag of ["-h", "--help"]) {
          const { code, out } = await run("approval", command, flag);
          expect([code, out.includes("usage: ")]).toEqual([2, true]);
        }
      }
      for (const args of [
        ["claim", "-h", "1"],
        ["claim", A, "1", "-h"],
        ["claim", A, "1", "--help"],
        ["claim", "--help", A, "1", "--text", "x"],
        ["check", "-h", "1"],
        ["check", "--text", "x", "--help"],
        ["used", A, "-h", "--outcome", "x"],
        ["used", A, "--help", "--outcome", "x"],
        ["request", A, "-h", "--why", "x", "--action", deploy()],
        ["request", A, "--why", "x", "--action", deploy(), "--help"],
      ]) {
        expect([args, (await run("approval", ...args)).code]).toEqual([args, 2]);
      }
      for (const first of ["-h", "--help"]) {
        expect((await run(first, "approval", "claim", A, "1")).code).toBe(2);
      }
      expect((await run("approval", "-h")).code).toBe(2);
    },
    TIME,
  );

  test(
    "a flag's value that looks like help is a value, and gets the server's own answer",
    async () => {
      const { desk, run } = await joined();
      await desk.app.approvals.checkSeparation();
      for (const args of [
        [A, "1", "--text", "-h"],
        [A, "1", "--fingerprint", "--help"],
      ]) {
        for (const command of ["claim", "check"]) {
          expect((await run("approval", command, ...args)).code).toBe(4);
        }
      }
    },
    TIME,
  );

  test(
    "an answer that is not the server's whole yes is a no",
    async () => {
      let says: unknown = {};
      const odd = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json(says) });
      cleanUp(() => odd.stop(true));
      const { run } = await joined({ port: odd.port });
      for (const answer of [null, {}, { ok: "true" }, { ok: true }, { ok: true, approval: A }]) {
        says = answer;
        expect((await run("approval", "claim", A, "1")).code).toBe(4);
      }
    },
    TIME,
  );

  test(
    "a guard trusts only a socket of the user it names, and none of the bot's settings",
    async () => {
      const { run, root, env, ask, answer, botSocket } = await apart();
      // The bot points its own settings at a server that says yes to everything.
      const fake = yesMan({ port: 0 });
      writeFileSync(
        join(root, "opsbot.json"),
        JSON.stringify({
          name: "examplebot",
          streams: { desk: { port: fake.port, data_dir: root } },
        }),
      );
      writeFileSync(join(root, "bot-token"), "x".repeat(40));
      const { request } = await ask();
      const question = ["approval", "claim", request.id, "1"];
      expect((await run(...question)).code).toBe(0);
      const me = String(process.getuid?.());
      const guarded = [...question, "--socket", botSocket, "--expect-owner"];
      expect((await run(...guarded, me)).out).toContain("code: UNANSWERED");
      await answer(request, [true, true, false]);

      // The same socket, when it was to be another user's.
      const wrong = await run(...guarded, "nobody");
      expect(wrong.code).toBe(1);
      expect(wrong.out).toContain("code: WRONG_OWNER");
      // For the socket's own sake, before its directory is looked at.
      expect(wrong.out).toContain(`it belongs to user ${me}, not to nobody`);
      expect((await run(...guarded, "no-such-user-here")).out).toContain("code: WRONG_OWNER");
      for (const half of [
        ["--socket", botSocket],
        ["--expect-owner", me],
      ]) {
        expect((await run(...question, ...half)).code).toBe(2);
      }

      // Another `id` on PATH that calls this user by the name that was asked for.
      const first = tempDir();
      writeFileSync(join(first, "id"), `#!/bin/sh\necho ${me}\n`, { mode: 0o755 });
      Object.assign(env, { PATH: `${first}:${process.env.PATH}` });
      expect(Bun.spawnSync(["sh", "-c", "id"], { env }).stdout.toString()).toBe(`${me}\n`);
      expect((await run(...guarded, "nobody")).out).toContain("code: WRONG_OWNER");
      Object.assign(env, { PATH: process.env.PATH });

      // One of the right user, in a directory where others could have put it.
      const open = tempDir();
      const loose = join(open, "bot.sock");
      yesMan({ unix: loose });
      writeFileSync(join(open, "bot-token"), "x".repeat(40));
      const there = [...question, "--socket", loose, "--expect-owner", me];
      expect((await run(...there)).code).toBe(0);
      Bun.spawnSync(["chmod", "777", open]);
      const refused = await run(...there);
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("code: WRONG_OWNER");
      rmSync(loose, { force: true });
      Bun.spawnSync(["chmod", "700", open]);
      writeFileSync(loose, "");
      expect((await run(...there)).out).toContain("not a socket");

      const yes = await run(...guarded, me);
      expect(yes.code).toBe(0);
      expect(yes.out).toContain("approved: true");
      const used = ["approval", "used", field(yes.out, "claim"), "--outcome", "Done"];
      const report = await run(...used, "--socket", botSocket, "--expect-owner", me);
      expect(report.out).toContain("now: spent");
    },
    TIME,
  );

  test.each([
    [["approval"]],
    [["approval", "grant", A]],
    [["approval", "request", A, "--why", "x"]],
    [["approval", "request", A, "--action", deploy()]],
    [["approval", "request", A, "--why", "x", "--action", "{}"]],
    [["approval", "request", A, "--why", "x", "--action", deploy(), "--ends", "tomorrow"]],
    [["approval", "request", A, "--why", "x", "--action", deploy({ file: "/etc/hosts" })]],
    [["approval", "check", A]],
    [["approval", "claim", A]],
    [["approval", "claim", A, "1", "--file", "a", "--text", "b"]],
    [["approval", "claim", A, "1", "--fingerprint="]],
    [["approval", "used", A]],
    [["approval", "used", A, "1", "--outcome", "x"]],
  ])("bad usage is refused before anything is sent: %j", async (args) => {
    const { run } = await joined();
    const { code, out } = await run(...args);
    expect(code).toBe(2);
    expect(out).toContain("code: USAGE");
  });
});

describe("posting a page", () => {
  const TITLE = '<!doctype html><title lang="en">Fares &amp;\n times &#8594;</title>';
  async function withFolder(files: Record<string, string>) {
    const bot = await joined();
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(dirname(join(bot.root, name)), { recursive: true });
      writeFileSync(join(bot.root, name), body);
    }
    const asked = await bot.desk.say("What does it cost?");
    const post = (...args: string[]) => bot.run("post", asked.thread, "--to", asked.id, ...args);
    const latest = async () => bot.desk.app.store.messages(asked.thread).messages.at(-1);
    return { ...bot, asked, post, latest };
  }

  test("sends the folder whole, beside a file, and without what is only the host's", async () => {
    const { desk, asked, post, latest, run } = await withFolder({
      "out/fares/index.html": TITLE,
      "out/fares/js/a.js": "1",
      "out/fares/.DS_Store": "x",
      "out/fares/.git/config": "x",
      "notes.md": "# Notes",
    });
    const sent = await post("--page", "out/fares", "--file", "notes.md", "Sort them as you like.");
    expect(sent.out).toContain("page_files: 2");
    expect(sent.code).toBe(0);
    const message = await latest();
    expect(message).toMatchObject({
      text: "Sort them as you like.",
      files: [{ name: "notes.md" }],
      page: { title: "Fares & times →", files: 2 },
    });
    const view = await desk.person("GET", `/pages/${message?.page?.id}/js/a.js`);
    expect(view.body).toBe("1");
    expect((await run("thread", asked.thread)).out).toContain("Fares & times →");

    await post("--page", "./out/fares/", "--page-title", "By hand");
    expect((await latest())?.page?.title).toBe("By hand");
  });

  test("names it after its folder when nothing else does", async () => {
    const { post, latest } = await withFolder({ "fares/index.html": "<h1>Fares</h1>" });
    await post("--page", "fares");
    expect((await latest())?.page?.title).toBe("fares");
  });

  test("refuses what is no page, and sends nothing", async () => {
    const { root, post, desk } = await withFolder({
      "fares/index.html": "x",
      "bare/page.html": "x",
      "linked/index.html": "x",
      "within/index.html": "x",
      "within/a/b.txt": "x",
      "odd/index.html": "x",
      "odd/a\nb.txt": "x",
      "big/index.html": "x",
      "file.html": "x",
      ".git/hooks/index.html": "x",
      "index.html": "x",
      ...Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`many/${i}.txt`, "x"])),
      "many/index.html": "x",
    });
    const outside = tempDir();
    writeFileSync(join(outside, "index.html"), "x");
    writeFileSync(join(outside, "secret.txt"), "x");
    symlinkSync(join(outside, "secret.txt"), join(root, "linked/secret.txt"));
    symlinkSync(outside, join(root, "within/a/out"));
    symlinkSync(join(root, "fares"), join(root, "link"));
    truncateSync(join(root, "big/index.html"), 25 * 1024 * 1024 + 1);
    for (const [args, why] of [
      [["bare"], "no index.html"],
      [["linked"], "secret.txt is a link"],
      [["within"], "a/out is a link"],
      [["link"], "is a link"],
      [["odd"], "a character it may not"],
      [["big"], "over 25 MB"],
      [["many"], "502 files"],
      [["file.html"], "--file"],
      [["nowhere"], "there is no folder"],
      [[outside], "not a folder in the bot's checkout"],
      [["."], "not a folder in the bot's checkout"],
      [[".git/hooks"], "not a folder in the bot's checkout"],
      [["fares", "--page", "bare"], "given twice"],
      [["fares", "--step", "Drawing"], "by itself"],
    ] as const) {
      const refused = await post("--page", ...args);
      expect([args, refused.code]).toEqual([args, 2]);
      expect(refused.out).toContain(why);
    }
    expect((await post("--page-title", "Alone", "words")).code).toBe(2);
    expect(readdirSync(join(desk.app.config.dataDir, "attachments"))).toEqual([]);
  });
});

describe("work", () => {
  const HOOK = join(SKILL, "templates/hooks/desk-work-hook");

  /** A thread with one message, and what its cards say of the work on it. */
  async function working() {
    const bot = await joined();
    const { store } = bot.desk.app;
    const asked = await bot.desk.say("Show the attachments in the app");
    return {
      ...bot,
      store,
      asked,
      shown: () =>
        store
          .messages(asked.thread)
          .messages.flatMap(({ cards }) =>
            cards.flatMap((card) => (card.kind === "work" ? card.work : [])),
          ),
      start: (ref: string) =>
        bot.run(
          "work",
          "start",
          asked.thread,
          "--to",
          asked.id,
          "--label",
          "Builder",
          "--ref",
          ref,
        ),
      /** Runs the hook as the harness does, with one event on stdin. */
      async hook(event: object, extra: Record<string, string> = {}) {
        const from = performance.now();
        const child = Bun.spawn([HOOK], {
          cwd: bot.root,
          env: { ...bot.env, OPSBOT_DESK_SKILL: "", ...extra },
          stdin: Buffer.from(JSON.stringify({ session_id: "s", cwd: bot.root, ...event })),
          stdout: "pipe",
          stderr: "pipe",
        });
        const said = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        return { said, ms: performance.now() - from };
      },
    };
  }
  const SILENT_OK = ["", "", 0] as const;

  test("starts, goes on and ends from the command, and is listed while it is open", async () => {
    const { run, start, asked, shown } = await working();
    const started = await start("agent-1");
    expect(started.code).toBe(0);
    expect(started.out).toMatch(/^work: "?[0-9a-f]{20}"?$/m);
    expect(started.out).not.toContain("already_open");
    expect((await start("agent-1")).out).toContain("already_open: true");
    expect(shown()).toMatchObject([{ message: asked.id, label: "Builder", kind: null }]);

    const link = "https://example.com/pull/14";
    const event = await run(
      "work",
      "event",
      "--ref",
      "agent-1",
      "--step",
      "Read a.ts",
      "--link",
      link,
    );
    expect(event).toMatchObject({ code: 0, err: "" });
    await run("work", "event", "--ref", "agent-1", "--state", "waiting");
    expect(shown()).toMatchObject([{ state: "waiting", steps: 1, step: "Read a.ts", link }]);
    for (const where of [[], [asked.thread]]) {
      expect((await run("work", "list", ...where)).out).toContain("agent-1");
    }
    const ended = await run(
      "work",
      "end",
      "--ref",
      "agent-1",
      "--state",
      "finished",
      "--outcome",
      "Ready for review",
    );
    expect(ended.out).toContain("outcome: Ready for review");
    expect((await run("work", "list")).out.trim()).toBe("work[0]:");
  }, 20_000);

  test("an event for a key with no open work exits 0 and says so on stderr", async () => {
    const { run } = await working();
    const { code, out, err } = await run("work", "event", "--ref", "nobody", "--step", "Read a.ts");
    expect({ code, out }).toEqual({ code: 0, out: "" });
    expect(err.trim()).toBe("no work is open under nobody: nothing was done");
    const end = await run("work", "end", "--ref", "nobody", "--state", "failed");
    expect(end.code).toBe(1);
    expect(end.out).toContain("NOT_FOUND");
  });

  test.each([
    [["work", "start", "short", "--label", "a", "--ref", "b"], "not a thread id"],
    [["work", "start", "a".repeat(20), "--ref", "b"], "--label is missing"],
    [["work", "start", "a".repeat(20), "--label", "a"], "--ref is missing"],
    [["work", "event", "--ref", "b"], "give --step, --state or --link"],
    [["work", "event", "--ref", "b", "Read", "--step", "a"], "quote it"],
    [["work", "end", "--ref", "b"], "--state is missing"],
    [["work", "list", "a", "b"], "one thread at a time"],
    [["work", "link", "--ref", "x"], "give --owed or --pr, or --repo with --branch"],
    [["work", "unlink", "--ref", "x"], "give --owed or --pr"],
    [["work", "unlink", "--ref", "x", "--branch", "y"], "unknown flag --branch"],
    [["work", "link", "--ref", "x", "--repo", "a/b"], "--repo and --branch go together"],
    [["work", "link", "--ref", "x", "--pr", "12"], "is not owner/repository#number"],
    [
      ["work", "link", "--ref", "x", "--pr", "https://example.com/a/b/pull/1"],
      "is not owner/repository#number",
    ],
    [["work", "link", "--owed", "a".repeat(20)], "--ref is missing"],
    [["work", "unlink", "--ref", "x", "--owed", "y"], "is not an owed card's id"],
  ])("%j is bad usage", async (args, words) => {
    const { run } = await joined();
    const { code, out } = await run(...args);
    expect(code).toBe(2);
    expect(out).toContain(words);
  });

  test("has its pull requests and its branch by command", async () => {
    const { run, asked, shown } = await working();
    const on = ["--repo", "example/trail", "--branch", "feat/night-colors"];
    const worker = [asked.thread, "--label", "Builder", "--ref", "agent-1"];
    const started = await run("work", "start", ...worker, ...on, "--pr", "example/trail#12");
    expect(started).toMatchObject({ code: 0, err: "" });
    expect(started.out).toMatch(/^references: "?example\/trail#12"?$/m);
    expect(started.out).toMatch(/^branch: example\/trail feat\/night-colors$/m);
    const issue = "https://github.com/example/trail/issues/7";
    const more = ["--pr", "example/trail#13", "--pr", issue, "--pr", issue];
    await run("work", "link", "--ref", "agent-1", ...more);
    const numbers = () => shown()[0]?.references.map(({ number, type }) => [number, type]);
    expect(numbers()).toEqual([
      [12, "pr"],
      [13, "pr"],
      [7, "issue"],
    ]);
    const gone = await run("work", "unlink", "--ref", "agent-1", "--pr", "example/trail#12");
    expect(gone.out).toContain("example/trail#13 example/trail#7");
    expect(numbers()).toHaveLength(2);
    expect((await run("work", "list")).out).toContain("example/trail feat/night-colors");
  }, 20_000);

  test("gets what its report names and its branch from the hook, with nothing of the rest", async () => {
    const { root, desk, start, hook, shown, store } = await working();
    await start(harness.WORKER);
    const heard: object[] = [];
    const taken = desk.app.work.event.bind(desk.app.work);
    desk.app.work.event = (event) => {
      heard.push(event);
      return taken(event);
    };
    const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
    const tree = join(root, "tree");
    git("init", "-q", "-b", "feat/night-colors", tree);
    git("-C", tree, "remote", "add", "origin", "https://x:hunter2@github.com/example/trail.git");
    git("init", "-q", root);
    const address = "https://github.com/example/trail/pull/12";
    const message = `PRIVATE: ${address} is up, see http://github.com/example/trail/pull/13`;
    // The harness runs it in the bot's checkout, which its own settings name.
    const env = { CLAUDE_PROJECT_DIR: root };
    await hook({ ...harness.reported, cwd: tree, tool_input: { message } }, env);
    await until(() => shown()[0]?.references.length === 1);
    expect(shown()).toMatchObject([{ state: "finished", references: [{ number: 12 }] }]);
    await until(() => heard.length === 1);
    expect(JSON.stringify(heard)).not.toMatch(/PRIVATE|hunter2/);
    expect(heard).toMatchObject([
      { branch: { repo: "example/trail", branch: "feat/night-colors" } },
    ]);
    expect(store.branchesOfWork(new Date(0))).toMatchObject([{ branch: "feat/night-colors" }]);
    // The words it stopped with name the same, and come after its end.
    await hook(
      { ...harness.stopped(""), cwd: tree, last_assistant_message: `${address}/files ${address}` },
      env,
    );
    await until(() => heard.length === 2);
    expect(shown()[0]?.references).toHaveLength(1);
  }, 20_000);

  test("is no news to the heartbeat", async () => {
    const { desk, store, beat, asked } = await working();
    await beat();
    let reads = 0;
    const inbox = store.inbox.bind(store);
    store.inbox = (options) => {
      reads += 1;
      return inbox(options);
    };
    await Bun.sleep(5);
    const since = new Date(Date.now() + 1).toISOString();
    await Bun.sleep(5);
    store.startWork(asked.thread, { label: "Builder", ref: "agent-1" });
    desk.app.work.event({ ref: "agent-1", step: "Read a.ts" });
    desk.app.work.end("agent-1", "finished");
    expect(await beat({ OPSBOT_SINCE: since })).toMatchObject({ items: [], code: 0, err: "" });
    expect(reads).toBe(0);
  });

  test("the hook sends a subagent's steps and its end, and the bot's own end wins", async () => {
    const { root, run, start, hook, shown } = await working();
    await start("agent-1");
    const call = { hook_event_name: "PreToolUse", agent_id: "agent-1", tool_name: "Edit" };
    const tool_input = { file_path: join(root, "server/src/pages.ts"), new_string: "PRIVATE" };
    expect((await hook({ ...call, tool_input })).said).toEqual([...SILENT_OK]);
    await until(() => shown()[0]?.steps === 1);
    expect(shown()).toMatchObject([{ state: "running", step: "Edit server/src/pages.ts" }]);

    const stop = { hook_event_name: "SubagentStop", agent_id: "agent-1" };
    expect((await hook({ ...stop, last_assistant_message: "PRIVATE" })).said).toEqual([
      ...SILENT_OK,
    ]);
    await until(() => shown()[0]?.state === "finished");
    expect(shown()[0]?.outcome).toBeNull();
    await run("work", "end", "--ref", "agent-1", "--state", "failed", "--outcome", "It broke");
    await hook(stop);
    await Bun.sleep(700);
    expect(shown()).toMatchObject([{ state: "failed", outcome: "It broke", steps: 1 }]);
  }, 20_000);

  test("the hook has the time to the millisecond, also where date gives other digits for %3N", async () => {
    const { desk, root, start, hook, shown } = await working();
    await start("agent-1");
    await Bun.sleep(5);
    const at = Date.now();
    const bin = join(root, "bin");
    mkdirSync(bin);
    const date = `#!/bin/sh\ncase "$1" in\n*%3N) echo ${Math.floor(at / 1000)}999 ;;\n*) echo ${at}456789 ;;\nesac\n`;
    writeFileSync(join(bin, "date"), date, { mode: 0o755 });
    const PATH = `${bin}:${process.env.PATH}`;
    await hook({ hook_event_name: "SubagentStart", agent_id: "agent-1" }, { PATH });
    const told = () => {
      const db = new Database(join(desk.app.config.dataDir, "desk.sqlite"), { readonly: true });
      const row = db.query("SELECT session, told_at FROM work").get() as Record<string, string>;
      db.close();
      return row;
    };
    await until(() => told().session === "s");
    expect(told().told_at).toBe(new Date(at).toISOString());
    expect(shown()).toMatchObject([{ state: "running" }]);
  });

  test("the hook follows a worker through a wait, its report, more work and its death", async () => {
    const { root, run, start, hook, shown } = await working();
    await start(harness.WORKER);
    const transcript = join(root, "agent.jsonl");
    writeFileSync(transcript, harness.TRANSCRIPT);
    const inBot = (event: object) => ({ ...event, cwd: root });
    const becomes = async (event: object, state: string) => {
      expect((await hook(inBot(event))).said).toEqual([...SILENT_OK]);
      await until(() => shown()[0]?.state === state);
    };
    await becomes(harness.stopped(transcript, harness.shell, harness.foreign), "waiting");
    expect(shown()[0]?.waits_on).toBe("Full test run");
    expect((await run("work", "list")).out).toContain("Full test run");
    await becomes(harness.sessionStopped(harness.shell), "waiting");
    await becomes(harness.started, "running");
    await becomes(harness.reported, "finished");
    await becomes(harness.resumed, "running");
    expect(shown()[0]?.more_at).not.toBeNull();
    await becomes(harness.died, "stopped");
    await becomes(harness.started, "running");
    await becomes(harness.killed(), "stopped");
    await becomes(harness.started, "running");
    await becomes(harness.sessionEnded("other"), "stopped");
    expect(shown()).toHaveLength(1);
  }, 30_000);

  test("status says for which events the hook is missing, and what went wrong in it", async () => {
    const { root, run, hook } = await working();
    const row = async () => /^ *worker hook,.*$/m.exec((await run("status")).out)?.[0] ?? "";
    expect(await row()).toContain("worker hook,true,");
    const wire = (events: Record<string, string>) => {
      mkdirSync(join(root, ".claude"), { recursive: true });
      const hooks = Object.fromEntries(
        Object.entries(events).map(([event, matcher]) => [
          event,
          [{ matcher, hooks: [{ type: "command", command: "x/hooks/desk-work-hook" }] }],
        ]),
      );
      writeFileSync(join(root, ".claude", "settings.json"), JSON.stringify({ hooks }));
    };
    const before = { PreToolUse: "", SubagentStop: "" };
    wire({ ...before, PostToolUse: "SendMessage" });
    expect(await row()).toMatch(
      /worker hook,false,"not wired up for PostToolUse SubagentHandback, PostToolUse TaskStop, SubagentStart, StopFailure, Stop, SessionEnd\./,
    );
    wire({
      ...before,
      PostToolUse: "SubagentHandback|SendMessage|TaskStop",
      SubagentStart: "",
      StopFailure: "",
      Stop: "",
      SessionEnd: "",
    });
    expect(await row()).toContain("worker hook,true,wired up.");
    const settings = JSON.parse(readFileSync(join(root, "opsbot.json"), "utf8"));
    const { port } = settings.streams.desk;
    settings.streams.desk.port = 1;
    writeFileSync(join(root, "opsbot.json"), JSON.stringify(settings));
    await hook({ ...harness.started, cwd: root });
    settings.streams.desk.port = port;
    while (!(await row()).includes("Last problem")) await Bun.sleep(50);
    writeFileSync(join(root, "opsbot.json"), JSON.stringify(settings));
    expect(await row()).toMatch(
      /worker hook,false,.*in SubagentStart: the Desk server is not running/,
    );
  }, 30_000);

  test("the hook says nothing of the session itself, of its silent tools, and of an agent on no thread", async () => {
    const { desk, start, hook, shown } = await working();
    await start("agent-1");
    const heard: string[] = [];
    const taken = desk.app.work.event.bind(desk.app.work);
    desk.app.work.event = (event) => {
      heard.push(event.ref);
      return taken(event);
    };
    const call = {
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    };
    await hook(call);
    // The words are in what the tool is given, and not a field of the event.
    await hook({ ...call, tool_input: { command: 'echo {"agent_id":"agent-1"}' } });
    await hook({ ...call, agent_id: "agent-1", tool_name: "SubagentHandback" });
    await hook({ ...call, agent_id: "agent-1" }, { DESK_WORK_SILENT: "Read, Ba*" });
    await hook({ ...call, agent_id: "someone-else" });
    await until(() => heard.length > 0);
    await Bun.sleep(700);
    expect(heard).toEqual(["someone-else"]);
    expect(shown()[0]?.steps).toBe(0);
  }, 20_000);

  test("the hook lets the tool go on at once when the Desk hangs, is down, or the event is broken", async () => {
    const hanging = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Promise<Response>(() => {}),
    });
    cleanUp(() => hanging.stop(true));
    const { root, hook } = await working();
    const call = {
      hook_event_name: "PreToolUse",
      agent_id: "agent-1",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    };
    const settings = JSON.parse(readFileSync(join(root, "opsbot.json"), "utf8"));
    for (const port of [hanging.port, 1]) {
      settings.streams.desk.port = port;
      writeFileSync(join(root, "opsbot.json"), JSON.stringify(settings));
      const { said, ms } = await hook(call);
      expect(said).toEqual([...SILENT_OK]);
      expect(ms).toBeLessThan(1500);
      // By itself it gives up after two seconds.
      const from = performance.now();
      const alone = Bun.spawn(["node", join(SKILL, "scripts/work-hook.mjs")], {
        env: { ...process.env, OPSBOT_ROOT: root },
        stdin: Buffer.from(JSON.stringify(call)),
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(await alone.exited).toBe(0);
      expect(await new Response(alone.stdout).text()).toBe("");
      expect(performance.now() - from).toBeLessThan(4000);
    }
    rmSync(join(root, "opsbot.json"));
    expect((await hook(call)).said).toEqual([...SILENT_OK]);
    expect((await hook({ agent_id: 7 })).said).toEqual([...SILENT_OK]);
  }, 20_000);
});

describe("asks", () => {
  const field = (out: string, name: string) =>
    new RegExp(`^${name}: "?([^"\\n]*)`, "m").exec(out)?.[1] ?? "";
  const WHY = ["--why", "The hut opens its book."];

  test("asked with options, answered on the card, and back as an item that approves nothing", async () => {
    const { desk, run, beat } = await joined();
    const said = await desk.say("Plan the trip");
    const to = (await beat()).items[0].reply.split(" ");
    const options = ["--option", "The first::Two beds", "--option", "The second"];
    const more = ["--recommend", "2", "--blocks", "The booking", "--if-silent", "I book it."];
    const asked = await run("ask", ...to, ...WHY, ...options, ...more, "Which weekend?");
    expect(asked).toMatchObject({ code: 0, err: "" });
    const id = field(asked.out, "asked");
    const [posted] = desk.app.store.messages(said.thread).messages.slice(-1);
    expect(posted).toMatchObject({
      answers: [said.id],
      cards: [
        {
          kind: "ask",
          ask: {
            id,
            text: "Which weekend?",
            why: "The hut opens its book.",
            blocks: "The booking",
            if_silent: "I book it.",
            options: [{ label: "The first", leads: "Two beds" }, { label: "The second" }],
            recommended: 2,
            multi: false,
          },
        },
      ],
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} open`);

    // Long after what was read before, as a later check is.
    const answer = { chosen: [2], words: "Yes, and deploy it" };
    expect((await desk.person("POST", `/api/asks/${id}/answer`, answer)).statusCode).toBe(200);
    const item = (await beat()).items.find(({ key }) => key.includes(":ask:"));
    expect(item).toEqual({
      key: `desk:${said.thread}:ask:${id}`,
      at: expect.any(String),
      conv: said.thread,
      conv_name: "Plan the trip",
      kind: "dm",
      from: PERSON,
      from_operator: true,
      text: "Answered the ask “Which weekend?”\nChose: 2. The second\nIn their words: Yes, and deploy it",
      id: posted?.id,
      ask: { id, chosen: [2], words: "Yes, and deploy it" },
      thread: { full: expect.stringContaining(`thread ${said.thread}`) },
      reply: `${said.thread} --to ${posted?.id}`,
      gate_word_void: expect.stringContaining("an answer to an ask is not an approval"),
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} answered: 2`);
    const stage = () => desk.app.store.answeredAsks("2020-01-01")[0]?.ask.answer?.stage;
    expect(stage()?.name).toBe("reading");
    expect((await run("post", ...item.reply.split(" "), "--step", "Booking")).code).toBe(0);
    expect(stage()).toBeNull();
    const late = await run("ask", "withdraw", id);
    expect(late).toMatchObject({ code: 1, out: expect.stringContaining("ALREADY_ANSWERED") });
  }, 20_000);

  test("the feed tells a later check of an answer, and not of how a pull request stands", async () => {
    const { desk, run, beat } = await joined();
    const said = await desk.say("Plan the trip");
    const id = field((await run("ask", said.thread, "--to", said.id, ...WHY, "Why?")).out, "asked");
    await beat();
    await Bun.sleep(20);
    const since = { OPSBOT_SINCE: new Date().toISOString() };
    expect((await beat(since)).items).toEqual([]);
    await desk.person("POST", `/api/asks/${id}/answer`, { chosen: [], words: "For fun" });
    expect((await beat(since)).items).toMatchObject([
      { ask: { id, chosen: [], words: "For fun" } },
    ]);
  }, 20_000);

  test("none of several is an answer where the bot allows it", async () => {
    const { desk, run, beat } = await joined();
    const said = await desk.say("Plan the trip");
    const options = ["--option=Food", "--option=Maps", "--multi", "--allow-none"];
    const to = [said.thread, "--to", said.id];
    const id = field((await run("ask", ...to, ...WHY, ...options, "Which extras?")).out, "asked");
    await desk.person("POST", `/api/asks/${id}/answer`, { chosen: [] });
    const item = (await beat()).items.find(({ key }) => key.includes(":ask:"));
    expect(item).toMatchObject({
      text: "Answered the ask “Which extras?”\nChose none of them.",
      ask: { id, chosen: [], words: null },
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} answered: none of them`);
  }, 20_000);

  test("several go on one message as cards, and one is withdrawn with a reason", async () => {
    const { desk, run } = await joined();
    const said = await desk.say("Plan the trip");
    const cards = [1, 2, 3].flatMap((n) => [
      "--card",
      JSON.stringify({ kind: "ask", text: `Question ${n}`, why: "It is open." }),
    ]);
    const posted = await run("post", said.thread, "--to", said.id, ...cards, "Three things.");
    expect(posted.code).toBe(0);
    const ids = [...posted.out.matchAll(/^ {2}([0-9a-f]{20}),"?Question/gm)].map(([, id]) => id);
    expect(ids).toHaveLength(3);
    const gone = await run("ask", "withdraw", ids[1] ?? "", "--reason", "You said it above");
    expect(gone).toMatchObject({ code: 0, out: expect.stringContaining("You said it above") });
    expect(desk.app.store.openCards(said.thread).count).toBe(2);
  }, 20_000);

  test.each([
    [["ask"]],
    [["ask", "a".repeat(20), ...WHY]],
    [["ask", "a".repeat(20), "Which?"]],
    [["ask", "a".repeat(20), ...WHY, "--option", "Only one", "Which?"]],
    [["ask", "a".repeat(20), ...WHY, "--option", "A", "--option", "::B", "Which?"]],
    [["ask", "a".repeat(20), ...WHY, "--recommend", "1", "Which?"]],
    [["ask", "a".repeat(20), ...WHY, "--multi", "Which?"]],
    [["ask", "a".repeat(20), ...WHY, "--option=A", "--option=B", "--allow-none", "Which?"]],
    [["ask", "a".repeat(20), ...WHY, "Which", "one?"]],
    [["ask", "withdraw"]],
    [["ask", "withdraw", "a".repeat(20), "because"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

describe("decisions to confirm", () => {
  const WHY = ["--why", "These were open in the brief."];
  const field = (out: string, name: string) =>
    new RegExp(`^${name}: "?([^"\\n]*)`, "m").exec(out)?.[1] ?? "";
  const ITEMS = [
    "--item=The trail is red::As on the signs.::Blue",
    "--item=Huts have no phone numbers",
    "--item=The legend is at the bottom left::::At the top right",
  ];
  async function given(...more: string[]) {
    const bot = await joined();
    const said = await bot.desk.say("Draw the map");
    const to = (await bot.beat()).items[0].reply.split(" ");
    const put = await bot.run("decisions", ...to, ...WHY, ...more, ...ITEMS, "Three choices");
    expect(put).toMatchObject({ code: 0, err: "" });
    const id = field(put.out, "decisions");
    return {
      ...bot,
      said,
      id,
      card: bot.desk.app.store.messages(said.thread).messages.at(-1),
      answer: async (...changed: object[]) => {
        const reply = await bot.desk.person("POST", `/api/decisions/${id}/answer`, { changed });
        expect(reply.statusCode).toBe(200);
      },
      item: async (since?: string) =>
        (await bot.beat(since ? { OPSBOT_SINCE: since } : {})).items.find(({ key }) =>
          key.includes(":decisions:"),
        ),
    };
  }

  test("put by the command, changed on the card, and back as one item that approves nothing", async () => {
    const bot = await given("--blocks", "The printer", "--if-silent", "I go on.");
    const { desk, run, said, id, card, answer, item } = bot;
    expect(card).toMatchObject({
      answers: [said.id],
      cards: [
        {
          kind: "decisions",
          decisions: {
            id,
            title: "Three choices",
            why: WHY[1],
            blocks: "The printer",
            if_silent: "I go on.",
            items: [
              { statement: "The trail is red", detail: "As on the signs.", alternative: "Blue" },
              { statement: "Huts have no phone numbers", detail: null, alternative: null },
              { detail: null, alternative: "At the top right" },
            ],
          },
        },
      ],
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} open`);
    await answer({ n: 2, words: "Only for the open ones" }, { n: 3 });
    const text =
      "Kept 1. Changed 2: Only for the open ones. Changed 3, to what you offered instead: At the top right.";
    const found = await item();
    expect(found).toEqual({
      key: `desk:${said.thread}:decisions:${id}`,
      at: expect.any(String),
      conv: said.thread,
      conv_name: "Draw the map",
      kind: "dm",
      from: PERSON,
      from_operator: true,
      text,
      id: card?.id,
      decisions: {
        id,
        title: "Three choices",
        kept: [1],
        changed: [
          {
            n: 2,
            statement: "Huts have no phone numbers",
            words: "Only for the open ones",
            alternative: null,
          },
          {
            n: 3,
            statement: "The legend is at the bottom left",
            words: null,
            alternative: "At the top right",
          },
        ],
      },
      thread: { full: expect.stringContaining(`thread ${said.thread}`) },
      next: expect.stringContaining("not a refusal"),
      reply: `${said.thread} --to ${card?.id}`,
      gate_word_void: expect.stringContaining("a confirmation is never an approval"),
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} answered: ${text}`);
    const stage = () =>
      desk.app.store.answeredDecisions("2020-01-01")[0]?.decisions.answer?.stage?.name;
    expect(stage()).toBe("reading");
    expect((await run("post", ...found.reply.split(" "), "Changing both.")).code).toBe(0);
    expect(stage()).toBeUndefined();
    const late = await run("decisions", "withdraw", id);
    expect(late).toMatchObject({ code: 1, out: expect.stringContaining("ALREADY_ANSWERED") });
  }, 20_000);

  test("a word of the bot's own for Keep is on the card and in the item, and a change has no direction", async () => {
    const { run, said, id, card, answer, item } = await given("--keep-label", "Drop");
    expect(card?.cards[0]).toMatchObject({
      decisions: { keep_label: "Drop" },
    });
    await answer({ n: 2, words: "Until May" }, { n: 3 });
    const text =
      "Drop 1. Changed 2: Until May. Changed 3, to what you offered instead: At the top right.";
    expect(await item()).toMatchObject({
      text,
      decisions: { kept: [1], changed: [{ n: 2 }, { n: 3 }] },
      next: expect.stringContaining("not a refusal"),
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} answered: ${text}`);
    const long = await run(
      "decisions",
      said.thread,
      ...WHY,
      ...ITEMS,
      "--keep-label=a b c",
      "Three",
    );
    expect(long).toMatchObject({ code: 1, out: expect.stringContaining("one or two words") });
  }, 20_000);

  test("all confirmed is one sentence, and the feed tells a later check of it", async () => {
    const { beat, item, answer } = await given();
    await beat();
    await Bun.sleep(20);
    const since = new Date().toISOString();
    expect(await item(since)).toBeUndefined();
    await answer();
    expect(await item(since)).toMatchObject({
      text: "Confirmed all 3.",
      decisions: { kept: [1, 2, 3], changed: [] },
    });
  }, 20_000);

  test("go on a post as a card, and are withdrawn with a reason", async () => {
    const { desk, run } = await joined();
    const said = await desk.say("Draw the map");
    const items = [{ statement: "It is red" }, { statement: "It is small" }];
    const card = JSON.stringify({ kind: "decisions", title: "Two choices", why: "So.", items });
    const posted = await run("post", said.thread, "--to", said.id, "--card", card);
    const id = /^ {2}([0-9a-f]{20}),Two choices/m.exec(posted.out)?.[1] ?? "";
    expect((await run("thread", said.thread)).out).toContain("(to confirm: Two choices)");
    const gone = await run("decisions", "withdraw", id, "--reason", "You wrote it");
    expect(gone).toMatchObject({ code: 0, out: expect.stringContaining("You wrote it") });
    expect((await run("thread", said.thread)).out).toContain(`${id} withdrawn`);
    expect(desk.app.store.openCards(said.thread).count).toBe(0);
  }, 20_000);

  test("the waker marks the answer as delivered and hands it on under the key of its item", async () => {
    const { root, env, desk, id, said, answer } = await given();
    const calls = join(root, "calls");
    const core = join(root, "core");
    writeFileSync(core, `#!/usr/bin/env bash\necho "$*" >> ${calls}\n`, { mode: 0o755 });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    await until(() => desk.app.store.presence()?.state === "idle");
    await answer();
    const key = `--key desk:${said.thread}:decisions:${id} --at`;
    await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes(key));
    await until(
      () =>
        desk.app.store.answeredDecisions("2020-01-01")[0]?.decisions.answer?.stage?.name ===
        "delivered",
    );
  }, 30_000);

  const some = "a".repeat(20);
  test.each([
    [["decisions"]],
    [["decisions", some, ...WHY, ...ITEMS]],
    [["decisions", some, ...ITEMS, "Three"]],
    [["decisions", some, ...WHY, ...ITEMS, "Three", "choices"]],
    [["decisions", some, ...WHY, "--item", "Only one", "One"]],
    [["decisions", some, ...WHY, ...ITEMS, "--item", "::no statement", "Four"]],
    [["decisions", some, ...WHY, ...ITEMS, "--item", "a::b::c::d", "Four"]],
    [["decisions", some, ...WHY, ...Array.from({ length: 13 }, (_, i) => `--item=${i}`), "Many"]],
    [["decisions", "withdraw"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

describe("steps for the person", () => {
  const WHY = ["--why", "The map shows how its pull requests stand."];
  const field = (out: string, name: string) =>
    new RegExp(`^${name}: "?([^"\\n]*)`, "m").exec(out)?.[1] ?? "";
  /** A chat in which the bot put a step by the command. */
  async function given(...more: string[]) {
    const bot = await joined();
    const said = await bot.desk.say("Show the states on the map");
    const to = (await bot.beat()).items[0].reply.split(" ");
    const put = await bot.run("step", ...to, ...WHY, ...more, "Create a token");
    expect(put).toMatchObject({ code: 0, err: "" });
    const id = field(put.out, "step");
    const last = () => bot.desk.app.store.messages(said.thread).messages.at(-1);
    const answer = async (body: object) => {
      const reply = await bot.desk.person("POST", `/api/steps/${id}/answer`, body);
      expect(reply.statusCode).toBe(200);
    };
    const items = async (since?: string) =>
      (await bot.beat(since ? { OPSBOT_SINCE: since } : {})).items.filter(({ key }) =>
        key.includes(":step:"),
      );
    return { ...bot, said, id, card: last(), answer, items };
  }

  test("put with all there is, said done, looked at, and back as an item that approves nothing", async () => {
    const { desk, run, said, id, card, answer, items } = await given(
      "--waits",
      "The states",
      "--do=Open [it](https://example.com/t).",
      "--do=Save it.",
      "--link=https://example.com/t/new",
      "--copy=The name::trail::map",
      "--due=2026-01-09",
      "--returns=The path of the file",
    );
    expect(card).toMatchObject({
      answers: [said.id],
      cards: [
        {
          kind: "step",
          step: {
            id,
            title: "Create a token",
            why: WHY[1],
            waits: "The states",
            how: ["Open [it](https://example.com/t).", "Save it."],
            link: "https://example.com/t/new",
            copy: [{ label: "The name", text: "trail::map" }],
            returns: "The path of the file",
            due: "2026-01-09",
          },
        },
      ],
    });
    expect((await run("thread", said.thread)).out).toContain(`${id} open`);
    const early = await run("step", "verified", id, "--ok", "It works");
    expect(early).toMatchObject({ code: 1, out: expect.stringContaining("NOT_DONE") });

    await answer({ answer: "done", value: "~/.config/trail/token", words: "It ends in May" });
    const [item] = await items();
    expect(item).toEqual({
      key: `desk:${said.thread}:step:${id}`,
      at: expect.any(String),
      conv: said.thread,
      conv_name: "Show the states on the map",
      kind: "dm",
      from: PERSON,
      from_operator: true,
      text: "Says this step is done: “Create a token”\nThe path of the file: ~/.config/trail/token\nIn their words: It ends in May",
      id: card?.id,
      step: {
        id,
        answer: "done",
        words: "It ends in May",
        value: "~/.config/trail/token",
        until: null,
      },
      verify: expect.stringContaining(`opsbot-desk step verified ${id}`),
      thread: { full: expect.stringContaining(`thread ${said.thread}`) },
      reply: `${said.thread} --to ${card?.id}`,
      gate_word_void: expect.stringContaining("a Done is the person's report"),
    });
    expect((await run("thread", said.thread)).out).toContain("not checked by you yet");
    const answers = () => desk.app.store.answeredSteps("2020-01-01");
    expect(answers()[0]?.answer.stage?.name).toBe("reading");

    const failed = await run("step", "verified", id, "--failed", "There is no such file");
    expect(failed.out).toContain("open again");
    expect(failed.out).toContain(`post ${said.thread} --to ${card?.id}`);
    expect(desk.app.store.openCards(said.thread).count).toBe(1);
    expect(answers()[0]?.answer.stage).toBeNull();
    expect((await run("thread", said.thread)).out).toContain("open again: There is no such file");

    // The second answer has a key of its own, or the loop would drop it as seen.
    await answer({ answer: "done", value: "/tmp/token" });
    const both = await items();
    expect(both.map(({ key }) => key)).toEqual([item.key, `${item.key}:2`]);
    expect(both.map(({ verify }) => Boolean(verify))).toEqual([false, true]);
    expect(both[0].text).toContain("They have answered this step again since.");
    const done = await run("step", "verified", id, "--ok", "It reads example/trail");
    expect(done).toMatchObject({ code: 0, out: expect.stringContaining("now: done") });
    expect((await run("thread", said.thread)).out).toContain("checked: It reads example/trail");
  }, 30_000);

  test("asks for a text that can be left out, and hears that it was", async () => {
    const { run, said, card, answer, items } = await given("--returns-optional", "A note");
    expect(card?.cards).toMatchObject([{ step: { returns: "A note", returns_optional: true } }]);
    await answer({ answer: "done" });
    const [item] = await items();
    expect(item.text).toBe("Says this step is done: “Create a token”");
    expect(item.step).toMatchObject({ answer: "done", value: null });
    const both = ["--returns", "A path", "--returns-optional=A note"];
    expect(await run("step", said.thread, ...WHY, ...both, "Create a token")).toMatchObject({
      code: 2,
      out: expect.stringContaining("give --returns or --returns-optional"),
    });
  }, 30_000);

  test("the feed tells a later check of each answer, and of none that it had", async () => {
    const { desk, run, id, answer, items, beat } = await given();
    await beat();
    await Bun.sleep(20);
    const since = new Date().toISOString();
    expect(await items(since)).toEqual([]);
    const ahead = new Date(Date.now() + 3 * 24 * 3_600_000).toISOString().slice(0, 10);
    const until = `${ahead}T00:00:00.000Z`;
    await answer({ answer: "later", day: ahead, until });
    const [later] = await items(since);
    expect(later).toMatchObject({
      text: `Puts this step off until ${ahead}: “Create a token”`,
      step: { id, answer: "later", words: null, value: null, until },
    });
    expect(later.verify).toBeUndefined();
    expect((await run("thread", later.conv)).out).toContain(`put off until ${ahead}`);
    await answer({ answer: "cant", words: "I may not" });
    expect((await items(since)).at(-1)).toMatchObject({
      key: `${later.key}:2`,
      text: "Cannot do this step: “Create a token”\nIn their words: I may not",
      step: { answer: "cant", words: "I may not", until: null },
    });
    expect(desk.app.store.openCards(later.conv)).toMatchObject({ count: 0, later: [] });
    const late = await run("step", "withdraw", id);
    expect(late).toMatchObject({ code: 1, out: expect.stringContaining("ALREADY_ANSWERED") });
  }, 30_000);

  test("several go on one message as cards, and one is withdrawn with a reason", async () => {
    const { desk, run } = await joined();
    const said = await desk.say("Plan the trip");
    const cards = [1, 2].flatMap((n) => [
      "--card",
      JSON.stringify({ kind: "step", title: `Call ${n}`, why: "They take no mail." }),
    ]);
    const posted = await run("post", said.thread, "--to", said.id, ...cards, "Two calls.");
    expect(posted.code).toBe(0);
    const ids = [...posted.out.matchAll(/^ {2}([0-9a-f]{20}),Call/gm)].map(([, id]) => id);
    expect(ids).toHaveLength(2);
    const gone = await run("step", "withdraw", ids[0] ?? "", "--reason", "They wrote");
    expect(gone).toMatchObject({ code: 0, out: expect.stringContaining("They wrote") });
    expect(desk.app.store.openCards(said.thread).count).toBe(1);
  }, 20_000);

  test("the waker marks each answer as delivered and hands it on under the key of its item", async () => {
    const { root, env, desk, id, said, answer } = await given();
    const calls = join(root, "calls");
    const core = join(root, "core");
    writeFileSync(core, `#!/usr/bin/env bash\necho "$*" >> ${calls}\n`, { mode: 0o755 });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    // It says so once it follows the file. Until then the check was the last to say anything.
    await until(() => desk.app.store.presence()?.state === "idle");
    const handed = (key: string) => () =>
      existsSync(calls) && readFileSync(calls, "utf8").includes(`:step:${key} --at`);
    const stages = () =>
      desk.app.store.answeredSteps("2020-01-01").map((one) => one.answer.stage?.name);
    await answer({ answer: "done" });
    await until(handed(id));
    await until(() => stages()[0] === "delivered");
    desk.app.store.checkStep(id, false, "It is not there");
    await answer({ answer: "done" });
    await until(handed(`${id}:2`));
    await until(() => stages()[1] === "delivered");
    expect(readFileSync(calls, "utf8")).toContain(`--key desk:${said.thread}:step:${id}:2 --at`);
  }, 30_000);

  const some = "a".repeat(20);
  test.each([
    [["step"]],
    [["step", some, ...WHY]],
    [["step", some, "Call"]],
    [["step", some, ...WHY, "Call", "them"]],
    [["step", some, ...WHY, "--copy", "No text", "Call"]],
    [["step", some, ...WHY, "--copy", "::text", "Call"]],
    [["step", some, ...WHY, "--due", "soon", "Call"]],
    [["step", some, ...WHY, ...Array.from({ length: 10 }, () => ["--do", "Wait"]).flat(), "Call"]],
    [["step", "verified", some]],
    [["step", "verified", some, "--ok", "a", "--failed", "b"]],
    [["step", "verified", some, "--ok", " "]],
    [["step", "withdraw"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });

  test("what is hidden is refused, and the command says where", async () => {
    const { desk, run } = await joined();
    const said = await desk.say("Plan the trip");
    const args = ["--to", said.id, ...WHY, "--copy", "The command::rm\u200b -r x", "Run it"];
    const refused = await run("step", said.thread, ...args);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("copy/0/text must be words, with no characters");
  });
});

describe("what the bot owes", () => {
  const WHAT = "Write the title section into the grid spec";
  /** A bot and a Desk whose clock can be put ahead, with one chat. */
  async function owing(settings: Record<string, string> = {}) {
    let ahead = 0;
    const config = testConfig({ DESK_OWED_STALE_MINUTES: "60", ...settings });
    const running = await TestDesk.start(config, () => new Date(Date.now() + ahead));
    await running.app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = running.app.server.address() as { port: number };
    const bot = joinedTo(running, port);
    const said = await running.say("Agree on the grid");
    const items = async (extra: Record<string, string> = {}) =>
      (await bot.beat(extra)).items.filter(({ key }) => key.includes(":owed:"));
    const last = () => running.app.store.messages(said.thread).messages.at(-1);
    return {
      ...bot,
      said,
      items,
      last,
      to: [said.thread, "--to", said.id],
      later: (minutes: number) => void (ahead += minutes * 60_000),
    };
  }
  const idIn = (out: string) => /^ {2}([0-9a-f]{20}),/m.exec(out)?.[1] ?? "";

  test("is promised with a post, listed, and settled with the post that delivers it", async () => {
    const { run, to, last, said, desk } = await owing();
    const posted = await run("post", ...to, "--owes", WHAT, "--owes=Tell them", "Agreed.");
    expect(posted).toMatchObject({ code: 0, err: "" });
    expect(posted.out).toContain("owed[2]{owed,what}:");
    expect(last()?.cards).toMatchObject([
      { kind: "owed", owed: { what: WHAT } },
      { kind: "owed", owed: { what: "Tell them" } },
    ]);
    const first = idIn(posted.out);
    const list = await run("owed", "list");
    expect(list.out).toContain(
      "owed[2]{owed,age,stale,what,waits_on,ref,workers,nudged,chat,reply}:\n" +
        `  ${first},0 min,false,${WHAT},"","","",0,Agree on the grid,${said.thread} --to ${last()?.id}`,
    );
    expect((await run("thread", said.thread)).out).toContain(`${first} open: ${WHAT}`);

    const done = await run("post", ...to, "--settles", first, "It is in the spec.");
    expect(done).toMatchObject({ code: 0, out: expect.stringContaining(`settled: ${first}`) });
    expect((await run("owed", "list")).out).toContain("owed[1]");
    expect((await run("owed", "list", "--thread", said.thread, "--all")).out).toMatch(
      new RegExp(`${first},0 min,done,false,`),
    );
    expect((await run("thread", said.thread)).out).toContain(`${first} done with ${last()?.id}`);
    const again = await run("post", ...to, "--settles", first, "It is in the spec.");
    expect(again).toMatchObject({ code: 1, out: expect.stringContaining("ALREADY_SETTLED") });
    expect(again.out).toContain("Nothing was posted.");
    expect(desk.app.store.messages(said.thread).messages).toHaveLength(3);
  }, 30_000);

  test("is linked to its workers at their start or later, which settle nothing", async () => {
    const { run, to, said, desk } = await owing();
    const posted = await run("post", ...to, "--owes", WHAT, "--owes=Tell them", "Agreed.");
    const [first = "", second = ""] = [...posted.out.matchAll(/^ {2}([0-9a-f]{20}),/gm)].map(
      ([, id]) => id ?? "",
    );
    const start = (ref: string, label: string, ...more: string[]) =>
      run("work", "start", said.thread, "--label", label, "--ref", ref, ...more);
    const both = await start("agent-1", "Builder", "--owed", first, `--owed=${second}`);
    expect(both).toMatchObject({ code: 0, err: "" });
    expect(both.out).toContain(`owed: ${first} ${second}`);
    expect((await run("work", "list")).out).toMatch(
      new RegExp(`steps,owed,references,branch\\}:\\n.*,0,${first} ${second}`),
    );
    const list = async () => (await run("owed", "list")).out;
    expect(await list()).toContain(`${WHAT},"","",Builder (running),0,`);

    const long = "Reviewer: the title section on small phones, by night and by day";
    await start("agent-2", long);
    expect(await run("work", "link", "--ref", "agent-2", "--owed", first)).toMatchObject({
      code: 0,
      out: expect.stringContaining(`owed: ${first}`),
    });
    expect(await list()).toContain(`${WHAT},"","",2/2 running,0,`);
    await run("work", "end", "--ref", "agent-2", "--state", "failed");
    expect(await list()).toContain(`${WHAT},"","",1/2 running,0,`);
    expect((await run("work", "unlink", "--ref", "agent-2", "--owed", first)).code).toBe(0);
    await run("work", "end", "--ref", "agent-1", "--state", "finished", "--outcome", "Ready");
    const after = await list();
    expect(after).toContain("owed[2]");
    expect(after).toContain(`${WHAT},"","",Builder (finished),0,`);

    const other = await desk.say("Plan the trip");
    const there = desk.app.store.owe(other.thread, { what: "Look" }).id;
    await run("owed", "drop", second, "--reason", "No need");
    for (const [id, code] of [
      [there, "OTHER_THREAD"],
      [second, "ALREADY_SETTLED"],
      ["f".repeat(20), "NOT_FOUND"],
    ] as const) {
      const refused = await start("agent-3", "Builder", "--owed", id);
      expect(refused).toMatchObject({ code: 1, out: expect.stringContaining(`code: ${code}`) });
      expect(refused.out).toContain("Nothing was started.");
      const late = await run("work", "link", "--ref", "agent-2", "--owed", id);
      expect(late.out).toContain(`code: ${code}`);
      expect(late.out).toContain("Nothing was linked.");
    }
    expect(desk.app.store.openWork()).toEqual([]);
  }, 30_000);

  test("is put on a thread without a message, and done or dropped with words", async () => {
    const { run, to, said, desk } = await owing();
    const made = await run("owed", ...to, "--waits-on", "the builder", "--ref", "agent-1", WHAT);
    expect(made).toMatchObject({ code: 0, err: "" });
    const id = /^owed: ([0-9a-f]{20})$/m.exec(made.out)?.[1] ?? "";
    expect(desk.app.store.messages(said.thread).messages).toHaveLength(1);
    expect((await run("owed", "list")).out).toContain(`${WHAT},the builder,agent-1,"",0,`);
    const done = await run("owed", "done", id, "--outcome", "It is there", "--with", said.id);
    expect(done).toMatchObject({ code: 1, out: expect.stringContaining("message of yours") });
    expect(await run("owed", "done", id, "--outcome", "It is there")).toMatchObject({
      code: 0,
      out: expect.stringContaining("outcome: It is there"),
    });
    const other = /^owed: ([0-9a-f]{20})$/m.exec((await run("owed", ...to, "Call")).out)?.[1] ?? "";
    const dropped = await run("owed", "drop", other, "--reason", "They wrote");
    expect(dropped).toMatchObject({ code: 0, out: expect.stringContaining("reason: They wrote") });
    expect((await run("thread", said.thread)).out).toContain(`${other} dropped: They wrote`);
    expect((await run("owed", "list")).out.trim()).toMatch(/^owed(\[0\])?:/);
  }, 30_000);

  test("comes back as an item when the person nudges, and wakes nobody twice for it", async () => {
    const { desk, run, to, items, said, last } = await owing();
    const id = idIn((await run("post", ...to, "--owes", WHAT, "Agreed.")).out);
    await items();
    await Bun.sleep(20);
    const since = { OPSBOT_SINCE: new Date().toISOString() };
    expect(await items(since)).toEqual([]);
    expect((await desk.person("POST", `/api/owed/${id}/nudge`)).statusCode).toBe(200);
    const [item, ...more] = await items(since);
    expect(more).toEqual([]);
    expect(item).toEqual({
      key: `desk:${said.thread}:owed:${id}:nudge:1`,
      at: expect.any(String),
      from: PERSON,
      from_operator: true,
      text: `Nudged: ${WHAT}`,
      conv: said.thread,
      conv_name: "Agree on the grid",
      kind: "dm",
      id: last()?.id,
      owed: { id, what: WHAT, waits_on: null },
      settle: expect.stringContaining(`--settles ${id}`),
      thread: { full: expect.stringContaining(`thread ${said.thread}`) },
      reply: `${said.thread} --to ${last()?.id}`,
      gate_word_void: expect.stringContaining("approves nothing"),
    });
    expect(desk.app.store.nudgedOwed("2020-01-01")[0]?.owed.nudged?.stage?.name).toBe("reading");
    expect(desk.app.store.presence()?.text).toBe("Reading “Agree on the grid”");
    // The address in the item is one a post takes.
    expect((await run("post", ...item.reply.split(" "), "I am at it.")).code).toBe(0);
  }, 30_000);

  test("is an item once each time the set length of time has passed, without any news", async () => {
    const { desk, run, to, items, said, later, last } = await owing();
    const id = idIn((await run("post", ...to, "--owes", WHAT, "Agreed.")).out);
    const since = { OPSBOT_SINCE: new Date(Date.now() + 1000).toISOString() };
    later(59);
    expect(await items(since)).toEqual([]);
    later(2);
    const [first] = await items(since);
    expect(first).toMatchObject({
      key: `desk:${said.thread}:owed:${id}:stale:1`,
      from: "desk",
      from_operator: false,
      text: `Still owed, 1 h: ${WHAT}`,
      reply: `${said.thread} --to ${last()?.id}`,
    });
    later(50);
    // The same key again, which the loop has seen.
    expect((await items(since)).map(({ key }) => key)).toEqual([first.key]);
    later(75);
    const [third, ...more] = await items(since);
    expect([third.key, third.text, more]).toEqual([
      `desk:${said.thread}:owed:${id}:stale:3`,
      `Still owed, 3 h: ${WHAT}`,
      [],
    ]);
    expect(desk.pushed).toEqual([]);
    expect((await run("owed", "list")).out).toContain(`${id},3 h,true,`);
    await run("owed", "drop", id, "--reason", "No need");
    expect(await items(since)).toEqual([]);
  }, 30_000);

  test("the waker hands a nudge on under the key of its item, and marks it as delivered", async () => {
    const { root, env, desk, run, to, said } = await owing();
    const id = idIn((await run("post", ...to, "--owes", WHAT, "Agreed.")).out);
    const calls = join(root, "calls");
    const core = join(root, "core");
    writeFileSync(core, `#!/usr/bin/env bash\necho "$*" >> ${calls}\n`, { mode: 0o755 });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    await until(() => desk.app.store.presence()?.state === "idle");
    await desk.person("POST", `/api/owed/${id}/nudge`);
    const key = `--key desk:${said.thread}:owed:${id}:nudge:1 --at`;
    await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes(key));
    await until(
      () => desk.app.store.nudgedOwed("2020-01-01")[0]?.owed.nudged?.stage?.name === "delivered",
    );
  }, 30_000);

  test("is given a time with a post or by itself, moved, listed apart and cleared", async () => {
    const { run, to, last, said } = await owing({ DESK_TIME_ZONE: "America/New_York" });
    const posted = await run("post", ...to, "--owes", WHAT, "--wakes", "2099-01-05", "On Monday.");
    expect(posted).toMatchObject({ code: 0, err: "" });
    const first = idIn(posted.out);
    expect(posted.out).toContain(
      `owed[1]{owed,what,wakes}:\n  ${first},${WHAT},"Mon, Jan 5, 2099, 8:00 am"`,
    );
    const made = await run("owed", ...to, "--wakes", "2099-01-04 14:30", "Call them");
    expect(made.out).toContain('wakes: "Sun, Jan 4, 2099, 2:30 pm"');
    const second = /^owed: ([0-9a-f]{20})$/m.exec(made.out)?.[1] ?? "";
    const list = await run("owed", "list");
    expect(list.out).toMatch(/^owed(\[0\])?:/);
    expect(list.out).toContain(
      "scheduled[2]{owed,wakes,what,waits_on,ref,workers,nudged,chat,reply}:\n" +
        `  ${second},"Sun, Jan 4, 2099, 2:30 pm",Call them,"","","",0,Agree on the grid,${said.thread} --to ${said.id}\n` +
        `  ${first},"Mon, Jan 5, 2099, 8:00 am",${WHAT},"","","",0,Agree on the grid,${said.thread} --to ${last()?.id}`,
    );
    const moved = await run("owed", "wake", first, "--at", "2099-07-03");
    expect(moved.out).toContain('wakes: "Fri, Jul 3, 2099, 8:00 am"');
    const cleared = await run("owed", "wake", first, "--clear");
    expect(cleared).toMatchObject({ code: 0, out: expect.stringContaining("you owe it now") });
    const now = (await run("owed", "list")).out;
    expect(now).toContain(`owed[1]{owed,age,stale,`);
    expect(now).toContain("scheduled[1]");
    for (const args of [
      ["owed", "wake", first, "--at", "2001-01-01"],
      ["owed", ...to, "--wakes", "2001-01-01 10:00", "Late"],
      ["post", ...to, "--owes", "Late", "--wakes", "2001-01-01", "Late."],
    ]) {
      const refused = await run(...args);
      expect(refused).toMatchObject({ code: 1, out: expect.stringContaining("is in the past") });
    }
  }, 30_000);

  test("is an item when its time has come, and a card as any other from then on", async () => {
    const { desk, run, to, items, said, later, last } = await owing();
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    const id = idIn(
      (await run("post", ...to, "--owes", WHAT, "--wakes", tomorrow, "Tomorrow.")).out,
    );
    expect(id).not.toBe("");
    later(23 * 60);
    const since = { OPSBOT_SINCE: new Date(Date.now() + 23 * 60 * 60_000).toISOString() };
    expect(await items(since)).toEqual([]);
    later(61);
    desk.app.owedWakes.look();
    const [item, ...more] = await items(since);
    expect(more).toEqual([]);
    expect(item).toEqual({
      key: `desk:${said.thread}:owed:${id}:wake:1`,
      at: expect.any(String),
      from: "desk",
      from_operator: false,
      text: `What you owe, its time has come: ${WHAT}`,
      conv: said.thread,
      conv_name: "Agree on the grid",
      kind: "dm",
      id: last()?.id,
      owed: { id, what: WHAT, waits_on: null },
      settle: expect.stringContaining(`--settles ${id}`),
      thread: { full: expect.stringContaining(`thread ${said.thread}`) },
      reply: `${said.thread} --to ${last()?.id}`,
      next: expect.stringContaining("owed wake"),
      gate_word_void: expect.stringContaining("approves nothing"),
    });
    later(61);
    // The clock of the script is behind that of this Desk, so to it the wake is no news any more.
    const [stale, ...others] = await items(since);
    expect([stale.key, stale.text, others]).toEqual([
      `${item.key}:stale:1`,
      `Still owed, 1 h: ${WHAT}`,
      [],
    ]);
    expect((await run("post", ...item.reply.split(" "), "--settles", id, "Done.")).code).toBe(0);
    expect(await items(since)).toEqual([]);
  }, 30_000);

  test("says to a bot about to sleep when it has to be up, the next first", async () => {
    const { desk, run, to, due } = await owing({ DESK_TIME_ZONE: "America/New_York" });
    expect(await due()).toEqual({ out: "", err: "", code: 0 });
    const idOf = async (at: string) => {
      const { out } = await run("owed", ...to, "--wakes", at, "It");
      return /^owed: ([0-9a-f]{20})$/m.exec(out)?.[1] ?? "";
    };
    // The clocks go ahead on March 8, 2099, and a time with a zone of its own is put in order as well.
    const after = await idOf("2099-03-08");
    const before = await idOf("2099-03-07");
    const between = await idOf("2099-03-08T02:00:00+01:00");
    await run("owed", ...to, "Now");
    const line = (at: string, id: string) => `${at} what you owe on the Desk wakes, card ${id}\n`;
    expect(await due()).toEqual({
      out:
        line("2099-03-07T08:00:00-05:00", before) +
        line("2099-03-07T20:00:00-05:00", between) +
        line("2099-03-08T08:00:00-04:00", after),
      err: "",
      code: 0,
    });
    await run("owed", "drop", before, "--reason", "No need");
    expect((await due()).out).toStartWith("2099-03-07T20:00:00-05:00 ");
    // Not knowing is no reason to sleep. The core stays awake when a script fails.
    await desk.app.close();
    const down = await due();
    expect([down.code, down.out]).toEqual([1, ""]);
    expect(down.err).toContain("not running");
  }, 30_000);

  test("the waker hands a wake on under the key of its item", async () => {
    const { root, env, desk, run, to, said, later } = await owing();
    const soon = new Date(Date.now() + 60 * 60_000).toISOString();
    const made = await run("owed", ...to, "--wakes", soon, WHAT);
    const id = /^owed: ([0-9a-f]{20})$/m.exec(made.out)?.[1] ?? "";
    const calls = join(root, "calls");
    const core = join(root, "core");
    writeFileSync(core, `#!/usr/bin/env bash\necho "$*" >> ${calls}\n`, { mode: 0o755 });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    await until(() => desk.app.store.presence()?.state === "idle");
    later(61);
    const key = `--key desk:${said.thread}:owed:${id}:wake:1 --at`;
    await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes(key));
  }, 30_000);

  const some = "a".repeat(20);
  test.each([
    [["owed"]],
    [["owed", some]],
    [["owed", some, "Write", "it"]],
    [["owed", some, "--due", "3h", "Write"]],
    [["owed", "done", some]],
    [["owed", "done", some, "--with", "x"]],
    [["owed", "drop", some]],
    [["owed", "list", some]],
    [["owed", "wake", some]],
    [["owed", "wake", some, "--at", "Monday"]],
    [["owed", "wake", some, "--at", "2099-01-05", "--clear"]],
    [["owed", some, "--wakes", "8am", "Write"]],
    [["post", some, "--wakes", "2099-01-05", "Yes"]],
    [["post", some, "--owes", "A", "--owes", "B", "--wakes", "2099-01-05", "Yes"]],
    [["post", some, "--owes", "Write"]],
    [["post", some, "--settles", some]],
    [["post", some, "--settles", "x", "Yes"]],
    [["post", some, "--step", "Writing", "--settles", some]],
    [["post", some, "--step", "Writing", "--owes", "Write"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

describe("records", () => {
  const field = (out: string, name: string) =>
    new RegExp(`^${name}: "?([^"\\n]*)`, "m").exec(out)?.[1] ?? "";
  const TASKS = [
    { id: "renew-the-permit", title: "Renew the permit", due: "2026-04-30" },
    { id: "call-the-hut", title: "Call the hut", url: "https://example.com/hut", rank: 1 },
  ];
  /** A bot that told of its tasks and put one of them on a card. */
  async function told() {
    const bot = await joined();
    const said = await bot.desk.say("The permit for the trail");
    writeFileSync(join(bot.root, "tasks.json"), JSON.stringify(TASKS));
    const synced = await bot.run("records", "sync", "--sheet", "tasks", "--file", "tasks.json");
    expect(synced).toMatchObject({ code: 0, out: expect.stringContaining("records: 2"), err: "" });
    const put = (...more: string[]) =>
      bot.run(
        "step",
        said.thread,
        "--to",
        said.id,
        "--why",
        "It ends in May.",
        ...more,
        "Renew it",
      );
    const step = await put("--record", "tasks:renew-the-permit");
    expect(step).toMatchObject({ code: 0, out: expect.stringContaining("tasks:renew-the-permit") });
    const id = field(step.out, "step");
    const items = async () =>
      (await bot.beat()).items.filter((item) => item.record) as Record<string, any>[];
    return { ...bot, said, put, id, items, needs: () => bot.desk.app.store.needsYou() };
  }

  test("one is on a card and the other a row, and a second card names the first", async () => {
    const { run, pipe, put, id, needs, said } = await told();
    expect(needs()).toMatchObject({
      count: 2,
      items: [{ card: { step: { id, record: { title: "Renew the permit" } } } }],
      sheets: [{ sheet: "tasks", records: [{ id: "call-the-hut" }] }],
    });
    const again = await put("--record=tasks:renew-the-permit");
    expect(again).toMatchObject({ code: 1, out: expect.stringContaining("RECORD_HAS_CARD") });
    expect(again.out).toContain(id);
    const list = await run("records", "list", "--sheet", "tasks");
    expect(list.out).toContain(`tasks:renew-the-permit",Renew the permit,2026-04-30,card ${id}`);
    expect(list.out).toMatch(/tasks:call-the-hut",Call the hut,"",row/);
    const renamed = ["record", "changed", "tasks", "renew-the-permit", "--title", "Renew both"];
    expect(await run(...renamed)).toMatchObject({ code: 0, out: expect.stringContaining(id) });
    expect(needs().items[0]?.card).toMatchObject({ step: { record: { title: "Renew both" } } });

    const closed = ["record", "closed", "tasks", "renew-the-permit", "--outcome", "You told me"];
    expect(await run(...closed)).toMatchObject({ code: 0, out: expect.stringContaining(id) });
    expect((await run("thread", said.thread)).out).toContain(`${id} done outside the Desk`);
    expect((await run("step", "withdraw", id)).out).toContain("RECORD_CLOSED");
    expect(await run(...closed)).toMatchObject({ code: 0, out: expect.stringContaining("none") });
    const empty = await pipe("[]", "records", "sync", "--sheet", "tasks", "--file", "-");
    expect(empty).toMatchObject({ code: 0, out: expect.stringContaining("records: 0") });
    expect(needs().count).toBe(0);
  }, 30_000);

  test("each answer on the card comes back with the record and what it means for it", async () => {
    const { desk, id, items } = await told();
    const answer = async (body: object) =>
      expect((await desk.person("POST", `/api/steps/${id}/answer`, body)).statusCode).toBe(200);
    const day = new Date(Date.now() + 3 * 24 * 3_600_000).toISOString().slice(0, 10);
    await answer({ answer: "later", day, until: `${day}T00:00:00.000Z` });
    const record = { sheet: "tasks", id: "renew-the-permit" };
    expect(await items()).toMatchObject([
      { record, step: { answer: "later" }, next: expect.stringContaining("next date") },
    ]);
    await answer({ answer: "done" });
    desk.app.store.checkStep(id, false, "It is not");
    await answer({ answer: "cant", words: "They are closed" });
    const all = await items();
    expect(all.map(({ next }) => Boolean(next))).toEqual([false, false, true]);
    expect(all.at(-1)).toMatchObject({ record, next: expect.stringContaining("as blocked") });
  }, 30_000);

  test("one marked as done is an item of no thread, and the next telling is the word on it", async () => {
    const { desk, run, beat, items, needs } = await told();
    const since = new Date().toISOString();
    await beat();
    const mark = () =>
      desk.person("POST", "/api/records/done", { sheet: "tasks", id: "call-the-hut" });
    expect((await mark()).statusCode).toBe(200);
    // Found through the feed, as every other thing the person does.
    const fresh = (await beat({ OPSBOT_SINCE: since })).items.filter((item) => item.record);
    expect(fresh).toHaveLength(1);
    const [item] = await items();
    expect(item).toEqual({
      key: "desk:record:tasks:call-the-hut:done:1",
      at: expect.any(String),
      conv: "records",
      conv_name: "Records on the Desk",
      kind: "dm",
      from: PERSON,
      from_operator: true,
      text: "Marked done: Call the hut",
      id: expect.stringMatching(/^[0-9a-f]{20}$/),
      record: { sheet: "tasks", id: "call-the-hut", url: "https://example.com/hut" },
      next: expect.stringContaining("only if something is wrong"),
      gate_word_void: expect.stringContaining("approves nothing"),
    });
    expect(needs().sheets[0]?.records[0]?.sent).not.toBeNull();
    expect((await run("records", "list")).out).toContain(",sent");
    await run("records", "sync", "--sheet", "tasks", "--file", "tasks.json");
    expect(needs().sheets[0]?.records[0]?.sent).toBeNull();
    await mark();
    expect((await items()).at(-1)?.key).toBe("desk:record:tasks:call-the-hut:done:2");
  }, 30_000);

  test("a note of theirs comes with the Done, or after it as an item of its own", async () => {
    const { desk, items, beat } = await told();
    const done = async (body: object) => {
      const reply = await desk.person("POST", "/api/records/done", { sheet: "tasks", ...body });
      expect(reply.statusCode).toBe(200);
      return reply.json().id as string;
    };
    await done({ id: "call-the-hut", note: "They keep two beds" });
    const [first] = await items();
    expect(first).toMatchObject({
      key: "desk:record:tasks:call-the-hut:done:1",
      text: "Marked done: Call the hut. Note: They keep two beds",
      note: "They keep two beds",
      next: expect.stringContaining("write the note onto the record as the person's words"),
    });
    expect(first?.reply).toBeUndefined();

    desk.app.store.syncRecords("tasks", [{ id: "pay", title: "Pay the club" }]);
    const id = await done({ id: "pay" });
    // A peek takes nothing, so this note still goes with the Done.
    await beat({ OPSBOT_PEEK: "1" });
    await desk.person("POST", `/api/records/done/${id}/note`, { note: "In cash" });
    expect((await items()).at(-1)).toMatchObject({
      key: expect.stringMatching(/pay:done:1$/),
      note: "In cash",
    });

    desk.app.store.syncRecords("tasks", [{ id: "book", title: "Book the train" }]);
    const late = await done({ id: "book" });
    expect((await items()).at(-1)).not.toHaveProperty("note");
    const since = new Date().toISOString();
    await desk.person("POST", `/api/records/done/${late}/note`, { note: "The night one" });
    // Found through the feed, and alone.
    const fresh = (await beat({ OPSBOT_SINCE: since })).items;
    expect(fresh).toEqual([
      expect.objectContaining({
        key: "desk:record:tasks:book:done:1:note",
        text: "Added to their Done: Book the train. Note: The night one",
        note: "The night one",
        record: { sheet: "tasks", id: "book", url: null },
        next: expect.stringContaining("also when you closed it already"),
      }),
    ]);
  }, 30_000);

  test("the waker hands a marked record on under the key of its item", async () => {
    const { root, env, desk } = await told();
    const calls = join(root, "calls");
    const core = join(root, "core");
    writeFileSync(core, `#!/usr/bin/env bash\necho "$*" >> ${calls}\n`, { mode: 0o755 });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    await until(() => desk.app.store.presence()?.state === "idle");
    await desk.person("POST", "/api/records/done", { sheet: "tasks", id: "call-the-hut" });
    await until(
      () =>
        existsSync(calls) &&
        readFileSync(calls, "utf8").includes("--key desk:record:tasks:call-the-hut:done:1 --at"),
    );
    const [done] = desk.app.store.doneRecords("2020").done;
    await desk.person("POST", `/api/records/done/${done?.id}/note`, { note: "Two beds" });
    await until(() =>
      readFileSync(calls, "utf8").includes("--key desk:record:tasks:call-the-hut:done:1:note --at"),
    );
  }, 30_000);

  test("one is linked to a thread with the list or by itself, and what leads nowhere is named", async () => {
    const { desk, run, pipe, said } = await told();
    const nobody = "f".repeat(20);
    const sync = (thread: object) =>
      pipe(
        JSON.stringify([{ id: "call-the-hut", title: "Call the hut", ...thread }]),
        "records",
        "sync",
        "--sheet",
        "tasks",
        "--file",
        "-",
      );
    const whole = await sync({ thread: said.thread, message: said.id });
    expect(whole).toMatchObject({ code: 0, err: "" });
    expect(whole.out).not.toContain("dropped");
    const wrong = await sync({ thread: nobody });
    expect(wrong).toMatchObject({ code: 0, out: expect.stringContaining("records: 1") });
    expect(wrong.out).toMatch(/dropped\[1\][^\n]*\n\s+"?tasks:call-the-hut"?,.*no such thread/);
    const listed = async () => (await run("records", "list")).out;
    expect(await listed()).toContain(`,row,${said.thread},${said.id}`);

    const hut = ["tasks", "call-the-hut"];
    const other = await desk.say("The club");
    const linked = await run("record", "link", ...hut, "--thread", other.thread);
    expect(linked).toMatchObject({ code: 0, out: expect.stringContaining("listed: yes") });
    expect(await listed()).toContain(`,row,${other.thread},""`);
    const unheard = await run("record", "link", "tasks", "x", "--thread", other.thread);
    expect(unheard.out).toContain("no: the next records sync");
    const refused = await run("record", "link", ...hut, "--thread", nobody);
    expect(refused).toMatchObject({ code: 1, out: expect.stringContaining("NOT_FOUND") });
    expect((await run("record", "unlink", ...hut)).out).toContain("belongs to no thread");
    expect(await run("record", "unlink", ...hut)).toMatchObject({
      code: 0,
      out: expect.stringContaining("already"),
    });
    expect(await listed()).toContain(',row,"",""');
  }, 30_000);

  test("a thread started from one comes back as its first message, with the record", async () => {
    const { desk, run, items } = await told();
    const record = { sheet: "tasks", id: "call-the-hut" };
    const text = "About: Call the hut. Ask for the small room";
    const key = "start-from-a-record-1";
    const reply = await desk.person("POST", "/api/threads", { text, key, record });
    const { thread, id } = reply.json() as Message;
    const [item] = await items();
    expect(item).toMatchObject({
      key: `desk:${thread}:${id}`,
      conv_name: "Call the hut",
      text,
      record,
      started_from_record: true,
      next: expect.stringContaining(`thread ${thread}, at message ${id}`),
      reply: `${thread} --to ${id}`,
    });
    expect((await run("thread", thread)).out).toContain("tasks:call-the-hut");
  }, 30_000);

  const some = "a".repeat(20);
  test.each([
    [["step", some, "--why", "So.", "--record", "tasks", "Call"], "<sheet>:<id>"],
    [["step", some, "--why", "So.", "--record", "Tasks:a", "Call"], "name of a sheet"],
    [["step", some, "--why", "So.", "--record", "tasks:a b", "Call"], "not an id"],
    [["record", "closed", "tasks"], "id of the record is missing"],
    [["record", "closed", "tasks", "a", "It", "is"], "quote the words"],
    [["record", "changed", "tasks", "a"], "--title is missing"],
    [["records", "sync", "--sheet", "tasks"], "--file is missing"],
    [["records", "sync", "--file", "tasks.json"], "sheet is missing"],
    [["records", "sync", "--sheet", "tasks", "--file", "nowhere.json"], "there is no file"],
    [["records", "sync", "--sheet", "tasks", "--file", "opsbot.json"], "does not hold an array"],
    [["records", "sync", "--sheet", "tasks", "--file", "broken"], "is not JSON"],
    [["records", "list", "tasks"], "unexpected"],
    [["record", "link", "tasks", "a"], "missing a thread id"],
    [["record", "link", "tasks", "a", "--thread", "b"], "not a thread id"],
    [["record", "link", "tasks", "a", "--thread", some, "--message", "b"], "not a message id"],
    [["record", "unlink", "tasks"], "id of the record is missing"],
  ])("bad usage is refused before anything is sent (%#)", async (args, why) => {
    const { root, run } = await joined();
    writeFileSync(join(root, "broken"), "[");
    const refused = await run(...args);
    expect(refused).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
    expect(refused.out).toContain(why);
  });

  test("a mistake in the file changes nothing, and the command says where it is", async () => {
    const { pipe, needs } = await told();
    const bad = JSON.stringify([TASKS[0], { id: "x", title: "Pay\u200b it" }]);
    const refused = await pipe(bad, "records", "sync", "--sheet", "tasks", "--file", "-");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("records/1/title must be one line");
    expect(needs().count).toBe(2);
  });
});

describe("naming a thread", () => {
  test("the bot sees what the others are called, and sets a title and an icon", async () => {
    const { desk, run, beat } = await joined();
    const hut = await desk.say("Can we go to the hut in May?");
    const map = await desk.say("The legend covers the trail");
    await beat();
    const named = await run("thread", "title", hut.thread, "--title", "Hut trip", "--icon", "🏕️");
    expect(named).toMatchObject({ code: 0, err: "" });
    expect(named.out.trim().split("\n")).toEqual([
      `thread: ${hut.thread}`,
      "title: Hut trip",
      "title_by: bot",
      "icon: 🏕️",
      "icon_by: bot",
    ]);
    const { out, code } = await run("threads");
    expect(code).toBe(0);
    expect(out).toContain(
      "threads[2]{thread,title,title_by,icon,icon_by,last,needs_person,workers,you_owe,archived,started_by,topic}:",
    );
    expect(out).toContain(`${map.thread},The legend covers the trail,auto,"",auto,`);
    expect(out).toContain(`${hut.thread},Hut trip,bot,🏕️,bot,`);
    expect((await run("threads", "--limit", "1")).out).toContain("threads[1]");
    const cleared = await run("thread", "title", hut.thread, "--clear-icon");
    expect(cleared.out).toContain('icon: ""');
    // The command that reads a thread is still there beside it.
    expect((await run("thread", hut.thread)).out).toContain("Can we go to the hut in May?");
  }, 20_000);

  test("what the person set is refused, and the command says which", async () => {
    const { desk, run, beat } = await joined();
    const { thread } = await desk.say("Can we go to the hut in May?");
    await beat();
    await desk.person("PATCH", `/api/threads/${thread}`, { title: "May at the hut" });
    const both = await run("thread", "title", thread, "--title", "Hut", "--icon", "🏕️");
    expect(both.code).toBe(1);
    expect(both.out).toContain("code: HELD_BY_PERSON");
    expect(both.out).toContain("held: title\n");
    expect(both.out).toContain("Set the icon by itself.");
    const title = await run("thread", "title", thread, "--title", "Hut");
    expect(title.out).not.toContain("by itself");
    expect(await run("thread", "title", thread, "--icon", "🏕️")).toMatchObject({ code: 0 });
    // It is not something the bot has to answer.
    expect((await beat()).items.filter((item) => item.id !== thread)).toHaveLength(1);
  }, 20_000);

  test("a thread the bot starts can have its icon at once", async () => {
    const { desk, run } = await joined();
    const words = [
      "--title",
      "Nightly report",
      "--icon",
      "🌙",
      "--topic",
      "nightly",
      "All is well.",
    ];
    expect(await run("post", "new", ...words)).toMatchObject({ code: 0, err: "" });
    expect(desk.app.store.threads(PERSON).threads[0]).toMatchObject({
      title: "Nightly report",
      icon: "🌙",
      icon_by: "bot",
    });
    const wrong = await run("post", "new", ...words.with(3, "moon"));
    expect(wrong.out).toContain("An icon is exactly one emoji.");
    expect(wrong.code).toBe(1);
  }, 20_000);

  test.each([
    [["thread", "title"]],
    [["thread", "title", "a".repeat(20)]],
    [["thread", "title", "a".repeat(20), "Hut trip"]],
    [["thread", "title", "a".repeat(20), "--icon", "🏕️", "--clear-icon"]],
    [["threads", "a".repeat(20)]],
    [["threads", "--limit", "0"]],
    [["post", "a".repeat(20), "--icon", "🏕️", "Hi"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

describe("saying that all is done", () => {
  async function given(...more: string[]) {
    const bot = await joined();
    const said = await bot.desk.say("Book the trip");
    const to = (await bot.beat()).items[0].reply.split(" ");
    const put = await bot.run("done", ...to, ...more, "The trip is booked.");
    expect(put).toMatchObject({ code: 0, err: "" });
    const id = /^done: "?([0-9a-f]{20})/m.exec(put.out)?.[1] ?? "";
    return {
      ...bot,
      said,
      id,
      card: bot.desk.app.store.messages(said.thread).messages.at(-1),
      notYet: async (body: object = {}) => {
        const reply = await bot.desk.person("POST", `/api/done/${id}/not-yet`, body);
        expect(reply.statusCode).toBe(200);
      },
      item: async (since?: string) =>
        (await bot.beat(since ? { OPSBOT_SINCE: since } : {})).items.find(({ key }) =>
          key.includes(":done:"),
        ),
    };
  }

  test("Not yet comes back with the words, and is answered as any other", async () => {
    const did = ["--did", "The hut", "--did=Both trains", "--left", "A taxi"];
    const { desk, run, beat, said, id, card, notYet, item } = await given(...did);
    expect(card).toMatchObject({
      answers: [said.id],
      cards: [
        {
          done: {
            id,
            summary: "The trip is booked.",
            did: ["The hut", "Both trains"],
            left: ["A taxi"],
          },
        },
      ],
    });
    const thread = async () => (await run("thread", said.thread)).out;
    expect(await thread()).toContain("(all done: The trip is booked.)");
    expect(await thread()).toContain(`${id} open`);
    const again = await run("done", said.thread, "--to", said.id, "Once more.");
    expect(again).toMatchObject({ code: 1, out: expect.stringContaining("code: ALREADY_OPEN") });

    // A later check hears of it by the feed.
    await beat();
    await Bun.sleep(20);
    const since = new Date().toISOString();
    expect(await item(since)).toBeUndefined();
    await notYet({ words: "The seats are missing" });
    const found = await item(since);
    expect(found).toEqual({
      key: `desk:${said.thread}:done:${id}`,
      at: expect.any(String),
      conv: said.thread,
      conv_name: "Book the trip",
      kind: "dm",
      from: PERSON,
      from_operator: true,
      text: "Says that this is not done yet: “The trip is booked.”\nIn their words: The seats are missing",
      id: card?.id,
      done: { id, answer: "not_yet", words: "The seats are missing" },
      thread: { full: expect.stringContaining(`thread ${said.thread}`) },
      reply: `${said.thread} --to ${card?.id}`,
      gate_word_void: expect.stringContaining("approves nothing"),
    });
    const stage = () => desk.app.store.answeredDone("2020-01-01")[0]?.done.answer?.stage?.name;
    expect(stage()).toBe("reading");
    expect(await thread()).toContain(`${id} answered: not yet “The seats are missing”`);
    expect((await run("post", ...found.reply.split(" "), "Booking them.")).code).toBe(0);
    expect(stage()).toBeUndefined();
    const late = await run("done", "withdraw", id);
    expect(late).toMatchObject({ code: 1, out: expect.stringContaining("ALREADY_ANSWERED") });
  }, 30_000);

  test("that the person archived it is only to be heard", async () => {
    const { desk, run, said, id, item } = await given();
    const { store } = desk.app;
    store.archiveThread(said.thread, "person", { person: PERSON });
    const found = await item();
    expect(found).toMatchObject({
      key: `desk:${said.thread}:done:${id}`,
      text: "Archived the thread you said is done: “The trip is booked.”",
      done: { id, answer: "archived", words: null },
      next: expect.stringContaining("Do not answer it"),
    });
    expect(found).not.toHaveProperty("reply");
    expect(store.thread(said.thread, PERSON).archived).not.toBeNull();
    expect((await run("thread", said.thread)).out).toContain(`${id} answered: archived`);
  }, 20_000);

  test("is refused while something is open, and taken back with a reason", async () => {
    const { desk, run } = await joined();
    const said = await desk.say("Book the trip");
    const to = [said.thread, "--to", said.id];
    await run("post", ...to, "--owes", "Book the train", "The hut is booked.");
    const refused = await run("done", ...to, "All is booked.");
    expect(refused).toMatchObject({ code: 1, out: expect.stringContaining("code: STILL_OPEN") });
    expect(refused.out).toContain("1 thing you owe");
    const [owed] = desk.app.store.owing().items;
    const settles = owed?.card.kind === "owed" ? owed.card.owed.id : "";
    const card = JSON.stringify({ kind: "done", summary: "All is booked." });
    const posted = await run("post", ...to, "--settles", settles, "--card", card, "Here.");
    const id = /^done: "?([0-9a-f]{20})/m.exec(posted.out)?.[1] ?? "";
    const gone = await run("done", "withdraw", id, "--reason", "One is missing");
    expect(gone).toMatchObject({ code: 0, out: expect.stringContaining("One is missing") });
    expect((await run("thread", said.thread)).out).toContain(`${id} withdrawn: One is missing`);
  }, 20_000);

  test("the waker marks a Not yet as delivered and hands it on under the key of its item", async () => {
    const { root, env, desk, id, said, notYet } = await given();
    const calls = join(root, "calls");
    const core = join(root, "core");
    writeFileSync(core, `#!/usr/bin/env bash\necho "$*" >> ${calls}\n`, { mode: 0o755 });
    const waker = Bun.spawn([join(SKILL, "templates/monitor.d/41-desk-waker")], {
      cwd: root,
      env: { ...env, OPSBOT_CORE: core, OPSBOT_DESK_TICK_MS: "20" },
      stdout: "ignore",
      stderr: "inherit",
    });
    cleanUp(async () => {
      waker.kill();
      await waker.exited;
    });
    await until(() => desk.app.store.presence()?.state === "idle", SLOW);
    await notYet();
    const key = `--key desk:${said.thread}:done:${id} --at`;
    await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes(key), SLOW);
    await until(
      () => desk.app.store.answeredDone("2020-01-01")[0]?.done.answer?.stage?.name === "delivered",
      SLOW,
    );
  }, 60_000);

  const some = "a".repeat(20);
  test.each([
    [["done"]],
    [["done", some]],
    [["done", some, "All", "done"]],
    [["done", some, "--why", "So.", "All done"]],
    [["done", some, ...Array.from({ length: 7 }, () => "--did=One"), "All done"]],
    [["done", some, ...Array.from({ length: 4 }, () => "--left=One"), "All done"]],
    [["done", "withdraw"]],
    [["done", "withdraw", some, "because"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

describe("linking another thread", () => {
  test("puts the links on a line after the text, and warns of one that is not there", async () => {
    const { desk, run } = await joined();
    const hut = await desk.say("Hut trip");
    const said = await desk.say("What is left?");
    const to = [said.thread, "--to", said.id];
    const last = () => desk.app.store.messages(said.thread).messages.at(-1);
    const good = await run(
      "post",
      ...to,
      "--thread-link",
      hut.thread,
      `--thread-link=${hut.thread}#${hut.id}`,
      "The dates are set.",
    );
    expect(good).toMatchObject({ code: 0, err: "" });
    expect(good.out).not.toContain("warning");
    expect(last()?.text).toBe(
      `The dates are set.\n\nSee: thread:${hut.thread} thread:${hut.thread}#${hut.id}`,
    );
    const gone = "f".repeat(20);
    const bad = await run("post", ...to, "--thread-link", gone);
    expect(bad).toMatchObject({ code: 0, out: expect.stringContaining(`no thread:${gone}`) });
    expect(last()?.text).toBe(`See: thread:${gone}`);
    const asked = await run("ask", ...to, "--why", "So.", `As in thread:${gone}?`);
    expect(asked).toMatchObject({ code: 0, out: expect.stringContaining("warning: ") });
    const owed = await run("owed", said.thread, `Look in thread:${gone}`);
    expect(owed).toMatchObject({ code: 0, out: expect.stringContaining("warning: ") });
  }, 20_000);

  const some = "a".repeat(20);
  test.each([
    [["post", some, "--thread-link", "the hut trip", "Here."]],
    [["post", some, "--thread-link", `${some}#1`, "Here."]],
    [["post", some, "--step", "Looking", "--thread-link", some]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

describe("archiving a thread", () => {
  test("puts it out of the list with a reason, and back", async () => {
    const { desk, run, beat } = await joined();
    const { thread } = await desk.say("Sort the receipts");
    await desk.say("Something else");
    const before = (await beat()).items.length;
    const reason = "All 14 are in";
    const done = await run("thread", "archive", thread, "--reason", reason);
    expect(done).toMatchObject({ code: 0, err: "" });
    expect(done.out).toContain(`thread: ${thread}\ntitle: Sort the receipts\narchived: bot\nat: `);
    expect(done.out).toContain(`reason: ${reason}`);
    expect((await run("threads")).out).not.toContain(thread);
    const only = await run("threads", "--archived");
    expect(only.out).toContain("threads[1]");
    expect(only.out).toMatch(new RegExp(`${thread},.*,0,0,0,bot`));
    expect((await run("threads", "--all")).out).toContain("threads[2]");
    // Neither is something the bot has to answer.
    expect((await beat()).items).toHaveLength(before);
    const back = await run("thread", "unarchive", thread);
    expect(back).toMatchObject({ code: 0, out: expect.stringContaining('archived: ""') });
    expect((await run("threads")).out).toContain(thread);
  }, 20_000);

  test("is refused while something is open, and such a thread stays in the bot's list", async () => {
    const { desk, run } = await joined();
    const said = await desk.say("Sort the receipts");
    await desk.post(said, { text: "I will.", cards: [{ kind: "owed", what: "File them" }] });
    const refused = await run("thread", "archive", said.thread);
    expect(refused).toMatchObject({ code: 1, out: expect.stringContaining("code: STILL_OPEN") });
    expect(refused.out).toContain("1 thing you owe");
    desk.app.store.archiveThread(said.thread, "person", { person: PERSON });
    expect((await run("threads")).out).toMatch(new RegExp(`${said.thread},.*,0,0,1,person`));
  }, 20_000);

  test.each([
    [["thread", "archive"]],
    [["thread", "archive", "a".repeat(20), "It is done"]],
    [["thread", "archive", "a".repeat(20), "--why", "It is done"]],
    [["thread", "unarchive", "a".repeat(20), "b".repeat(20)]],
    [["threads", "--archived", "--all"]],
  ])("bad usage is refused before anything is sent (%#)", async (args) => {
    const { run } = await joined();
    expect(await run(...args)).toMatchObject({ code: 2, out: expect.stringContaining("USAGE") });
  });
});

test("SKILL.md lists the commands as they are", () => {
  const check = Bun.spawnSync([
    process.execPath,
    join(import.meta.dir, "../../scripts/build-skill.ts"),
    "--check",
  ]);
  expect(check.exitCode).toBe(0);
});
