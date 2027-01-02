import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { OpenedPad, PadHit, PadTodo, SearchHit } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { countLines, readOutline } from "../src/outline.ts";
import { LOCK_MS, PadLocks, deviceName } from "../src/pad-lock.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { apartEnv } from "./apart.ts";
import { BotRepository, deskOn } from "./bot-repository.ts";
import {
  PERSON,
  TestDesk,
  startedByBot,
  tempDir,
  testConfig,
  withoutBotStarts,
  withoutDoneNotes,
  withoutOwedWorkers,
  withoutCalendar,
  withoutLooks,
  withoutOwedWakes,
  withoutSentLines,
  withoutWorkReports,
  withoutPads,
  withoutActs,
  withoutWorkReferences,
} from "./helpers.ts";
import {
  IS_OLD,
  cloneTest,
  BODY,
  CHROME,
  DAY,
  EVENT,
  LAPTOP,
  MEETING,
  PHONE,
  padDesk,
} from "./pad-desk.ts";

/* Pads, against a repository that is made for each test. */

describe("a save", () => {
  test("makes the branch and the record, and nothing else of the repository changes", async () => {
    const { desk, bot, git, lock, put, read, commits } = await padDesk();
    const all = () => [
      bot.git(
        "for-each-ref",
        "--format=%(refname) %(objectname)",
        ...(IS_OLD ? ["refs/heads/main"] : []),
      ),
      bot.git("status", "--porcelain"),
      bot.git("ls-files", "-s"),
    ];
    const before = all();
    const index = readFileSync(join(bot.checkout, ".git/index"));
    expect(await read()).toEqual({
      pad: {
        key: DAY,
        kind: "day",
        day: "2027-03-14",
        date: "2027-03-14",
        body: "",
        version: null,
        lines: 0,
        open_todos: 0,
        saved_at: null,
      },
      lock: null,
    });
    // To look makes nothing.
    expect(git("branch", "--list", "desk/*")).toBe("");

    await lock();
    const saved = (await put(DAY, { body: BODY })).json();
    expect(saved).toEqual({
      version: git("rev-parse", "desk/pads:pads/days/2027/03/2027-03-14.md"),
      lines: 4,
      open_todos: 1,
      saved_at: expect.any(String),
    });
    expect(Math.abs(Date.parse(saved.saved_at) - Date.now())).toBeLessThan(60_000);
    expect(git("show", "desk/pads:pads/days/2027/03/2027-03-14.md")).toBe(
      `+++\ndate = "2027-03-14"\nlines = 4\nopen_todos = 1\n+++\n\n${BODY}`,
    );
    expect(git("ls-tree", "-r", "--name-only", "desk/pads").split("\n")).toEqual([
      ".gitsheets/pad-days.toml",
      ".gitsheets/pad-events.toml",
      "pads/days/2027/03/2027-03-14.md",
    ]);
    expect(() => git("merge-base", "main", "desk/pads")).toThrow();
    expect(commits()).toEqual(["pads: 2027-03-14 (4 lines)", "feat(desk): define the pad sheets"]);
    expect(git("log", "-1", "--format=%an <%ae> %cn", "desk/pads")).toBe(
      `${PERSON} <${PERSON}> Desk`,
    );

    // The server pushes it by itself from its clone, and the bot's side is as it was.
    await desk.app.records.sync();
    if (!IS_OLD) expect(bot.remote("rev-parse", "desk/pads")).toBe(git("rev-parse", "desk/pads"));
    expect(all()).toEqual(before);
    expect(readFileSync(join(bot.checkout, ".git/index")).equals(index)).toBe(true);
    bot.save({ "README.md": "The bot again\n" });
    await desk.app.records.sync();
    expect((await read()).pad).toMatchObject({ body: BODY, version: saved.version });
    await desk.app.close();
  });

  test.each([
    "- a  \n- \n  - [ ] ",
    "- Ünï 🏕️\u2028 \u0007\ttab",
    "- +++\n+++\n- after",
    "no list\n\n\n# at all",
    "- a\r\n- b",
  ])("keeps the body byte for byte: %j", async (body) => {
    const { write, read, git } = await padDesk();
    await write(DAY, body);
    expect((await read()).pad.body).toBe(body);
    expect(git("show", "desk/pads:pads/days/2027/03/2027-03-14.md")).toEndWith(
      `+++\n\n${body}`.trimEnd(),
    );
  });

  test("takes line breaks off the two ends, and keeps the version right", async () => {
    const { write, read } = await padDesk();
    const first = await write(DAY, "\n\n- a\n\n");
    expect((await read()).pad).toMatchObject({ body: "- a", version: first.version });
    expect(await write(DAY, "- a\n")).toEqual(first);
  });

  test("is one commit each, and none when nothing changed", async () => {
    const { write, commits, git } = await padDesk();
    const first = await write(DAY, "- a");
    expect(await write(DAY, "- a")).toEqual(first);
    const second = await write(DAY, "- a\n- b");
    expect(second.version).not.toBe(first.version);
    await write("day:2027-03-15", "- c");
    expect(commits()).toHaveLength(4);
    expect(git("log", "-1", "--format=%P", "desk/pads").split(" ")).toHaveLength(1);
  });

  test("of a pad nobody typed in makes no record", async () => {
    const { lock, put, git } = await padDesk();
    await lock();
    expect((await put(DAY, { body: "" })).json()).toEqual({
      version: null,
      lines: 0,
      open_todos: 0,
      saved_at: null,
    });
    expect(git("branch", "--list", "desk/*")).toBe("");
  });

  test("of an older version is refused, and changes nothing", async () => {
    const { lock, put, write, read, git } = await padDesk();
    const first = await write(DAY, "- a");
    const second = await write(DAY, "- b");
    const at = git("rev-parse", "desk/pads");
    await lock();
    for (const base of [null, first.version]) {
      const reply = await put(DAY, { body: "- c", base });
      expect(reply.statusCode).toBe(409);
      expect(reply.json()).toMatchObject({ error: "stale_version", version: second.version });
    }
    expect(git("rev-parse", "desk/pads")).toBe(at);
    expect((await read()).pad.body).toBe("- b");
  });

  test("without the lock is refused, and changes nothing", async () => {
    const { lock, put, git } = await padDesk();
    const none = await put(DAY, { body: "- a" });
    expect(none.statusCode).toBe(423);
    expect(none.json()).toMatchObject({ error: "lock_lost", lock: null });
    await lock(DAY, PHONE);
    const other = await put(DAY, { body: "- a" });
    expect(other.statusCode).toBe(423);
    expect(other.json()).toMatchObject({
      error: "lock_lost",
      lock: { device: PHONE, name: "Chrome on Mac", mine: false },
    });
    expect(git("branch", "--list", "desk/*")).toBe("");
  });

  test("at the same time for two pads writes both", async () => {
    const { lock, put, git } = await padDesk();
    const keys = ["day:2027-03-14", "day:2027-03-15", "day:2027-03-16"];
    for (const key of keys) await lock(key);
    const replies = await Promise.all(keys.map((key) => put(key, { body: `- ${key}` })));
    expect(replies.map((reply) => reply.statusCode)).toEqual([200, 200, 200]);
    expect(git("ls-tree", "-r", "--name-only", "desk/pads", "pads/").split("\n")).toHaveLength(3);
  });

  test("refuses what is no pad, no text, or too much", async () => {
    const { desk, lock, put } = await padDesk();
    await lock();
    for (const key of ["day:2027-02-30", "day:today", "event:a b", "event:../x", "week:1", "x"]) {
      expect([key, (await put(key, { body: "- a" })).statusCode]).toEqual([key, 400]);
    }
    expect((await put(DAY, { body: "- \ud83c" })).statusCode).toBe(400);
    expect((await put(DAY, { body: "x".repeat(100_001) })).statusCode).toBe(400);
    expect((await put(DAY, { body: "é".repeat(100_000) })).statusCode).toBe(200);
    expect((await desk.bot("PUT", `/api/pads/${DAY}`, {})).statusCode).toBe(403);
  });
});

describe("an event pad", () => {
  test("is a record with the event's fields, in the folder of its first start", async () => {
    const { lock, put, write, read, git } = await padDesk();
    await lock(MEETING);
    expect((await read(MEETING)).pad).toMatchObject({ kind: "event", day: null, version: null });
    const bare = await put(MEETING, { body: "- a" });
    expect([bare.statusCode, bare.json().error]).toEqual([400, "event_required"]);
    await write(MEETING, "- The sign\n- [ ] Paint it", EVENT);
    const path = "pads/events/2027/03/work--evt7f3a--2027-03-15.md";
    expect(git("show", `desk/pads:${path}`)).toBe(
      [
        "+++",
        'calendar = "work"',
        'event = "evt7f3a"',
        'first_start = "2027-03-15T09:00:00+01:00"',
        'id = "work--evt7f3a--2027-03-15"',
        "lines = 2",
        "open_todos = 1",
        'start = "2027-03-15T09:00:00+01:00"',
        'title = "Trail committee"',
        "+++",
        "",
        "- The sign",
        "- [ ] Paint it",
      ].join("\n"),
    );
    expect(git("log", "-1", "--format=%s", "desk/pads")).toBe("pads: Trail committee (2 lines)");
    // A later save keeps what the first one said of it.
    await write(MEETING, "- The sign", { ...EVENT, title: "Another" });
    expect((await read(MEETING)).pad).toMatchObject({
      key: MEETING,
      day: "2027-03-15",
      event: { ...EVENT, first_start: EVENT.start },
      body: "- The sign",
      version: expect.any(String),
      saved_at: expect.any(String),
    });
  });

  test("is on the day its start has in the Desk's time zone", async () => {
    const { write, read } = await padDesk();
    const late = { ...EVENT, event: "late", start: "2027-03-31T23:30Z", title: "Over\nmidnight" };
    await write("event:work--late", "- a", late);
    expect((await read("event:work--late")).pad).toMatchObject({
      day: "2027-04-01",
      version: expect.any(String),
    });
    await write("event:work--all-day", "- a", {
      ...EVENT,
      event: "all-day",
      start: "2027-04-02",
      title: "",
    });
    expect((await read("event:work--all-day")).pad.day).toBe("2027-04-02");
  });
});

describe("the lock", () => {
  test("ends 2 minutes after it was last renewed", async () => {
    let at = Date.parse("2027-03-14T10:00:00Z");
    const { desk, lock, put, read, release, notices, cursor } = await padDesk({
      now: () => new Date(at),
    });
    const from = await cursor();
    const taken = (await lock()).json();
    expect(taken).toEqual({
      lock: {
        device: LAPTOP,
        name: "Chrome on Mac",
        mine: true,
        until: "2027-03-14T10:02:00.000Z",
      },
    });
    at += LOCK_MS - 1;
    expect((await lock()).json().lock.until).toBe("2027-03-14T10:03:59.999Z");
    // A save does not renew it.
    expect((await put(DAY, { body: "- a" })).statusCode).toBe(200);
    expect((await read(DAY, PHONE)).lock).toMatchObject({ mine: false, device: LAPTOP });
    // Who does not say who they are holds none.
    const opened = (await desk.person("GET", `/api/pads/${DAY}`)).json() as OpenedPad;
    expect(opened.lock?.mine).toBe(false);
    at += LOCK_MS;
    expect((await read()).lock).toBeNull();
    expect((await put(DAY, { body: "- b" })).statusCode).toBe(423);

    await lock();
    expect((await release(DAY, PHONE)).statusCode).toBe(204);
    expect((await read()).lock?.mine).toBe(true);
    await release();
    expect((await read()).lock).toBeNull();
    // Taken, saved, ended, taken, given up. Nothing for what was renewed.
    const said = await notices(from);
    expect(said.map(({ type }) => type)).toEqual([
      "pad.lock",
      "pad.saved",
      "pad.lock",
      "pad.lock",
      "pad.lock",
    ]);
    for (const notice of said) expect(notice.subjects).toEqual({ pad: DAY });
  });

  test("is taken over when another device asks to, and only then", async () => {
    const { lock, put, read, notices, cursor } = await padDesk();
    await lock();
    const from = await cursor();
    const refused = await lock(DAY, PHONE);
    expect(refused.statusCode).toBe(423);
    expect(refused.json()).toMatchObject({
      error: "locked",
      message: "This pad is being edited in Chrome on Mac.",
      lock: { device: LAPTOP, mine: false },
    });
    expect((await lock("day:2027-03-15", PHONE)).statusCode).toBe(200);
    expect((await lock(DAY, PHONE, true)).json().lock).toMatchObject({ device: PHONE, mine: true });
    expect((await read()).lock).toMatchObject({ device: PHONE, mine: false });
    expect((await put(DAY, { body: "- a" })).json().error).toBe("lock_lost");
    expect((await put(DAY, { body: "- a", device: PHONE })).statusCode).toBe(200);
    expect((await notices(from)).map(({ type, subjects }) => [type, subjects.pad])).toEqual([
      ["pad.lock", "day:2027-03-15"],
      ["pad.lock", DAY],
      ["pad.saved", DAY],
    ]);
  });

  test("tells when it ends by itself", async () => {
    const changed: string[] = [];
    const locks = new PadLocks((key) => void changed.push(key), { ms: 60 });
    locks.take("a", LAPTOP, "Here");
    await Bun.sleep(30);
    locks.take("a", LAPTOP, "Here");
    await Bun.sleep(40);
    expect(changed).toEqual(["a"]);
    for (let i = 0; i < 100 && changed.length < 2; i++) await Bun.sleep(10);
    expect(changed).toEqual(["a", "a"]);
    expect(locks.of("a")).toBeNull();
    locks.close();
  });

  test("names a device by its browser and its platform", () => {
    const names: [string, string][] = [
      [CHROME, "Chrome on Mac"],
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
        "Safari on iPhone",
      ],
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1",
        "Chrome on iPhone",
      ],
      [
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
        "Chrome on Android",
      ],
      [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0",
        "Edge on Windows",
      ],
      [
        "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
        "Firefox on Linux",
      ],
      ["curl/8", "A browser"],
      ["", "A browser"],
    ];
    for (const [agent, name] of names) expect(deviceName(agent)).toBe(name);
  });
});

describe("what is listed", () => {
  test("the days that have notes, and not one that was emptied again", async () => {
    const { desk, write, read } = await padDesk();
    await write("day:2027-03-01", "- a");
    await write(DAY, "- b");
    await write("day:2027-03-20", "- \n  - [ ] ");
    await write("day:2027-04-01", "- c");
    await write(MEETING, "- d", EVENT);
    const days = async (from: string, to: string) =>
      (await desk.person("GET", `/api/pads/days?from=${from}&to=${to}`)).json().days;
    expect(await days("2027-03-01", "2027-03-31")).toEqual(["2027-03-01", "2027-03-14"]);
    await write(DAY, "");
    expect((await read()).pad).toMatchObject({ body: "", version: expect.any(String), lines: 0 });
    expect(await days("2027-03-01", "2027-04-30")).toEqual(["2027-03-01", "2027-04-01"]);
    for (const query of [
      "from=2027-03-02&to=2027-03-01",
      "from=2027-01-01&to=2028-02-05",
      "from=2027-02-30&to=2027-03-01",
      "from=2027-03-01",
    ]) {
      expect((await desk.person("GET", `/api/pads/days?${query}`)).statusCode).toBe(400);
    }
    expect(
      (await desk.person("GET", "/api/pads/days?from=2027-01-01&to=2028-02-04")).json(),
    ).toEqual({ days: ["2027-03-01", "2027-04-01"] });
  });

  test("open todos of day and event pads, the newest day first", async () => {
    const { desk, write } = await padDesk();
    await write(DAY, BODY);
    await write("day:2027-03-15", "- [ ] Later\n- [x] Done\n- [ ] ");
    await write(MEETING, "- The sign\n  - [ ] Paint it", EVENT);
    await write("event:work--early", "- [ ] Coffee", {
      ...EVENT,
      event: "early",
      start: "2027-03-15T07:30:00Z",
      title: "Before it",
    });
    const { todos } = (await desk.person("GET", "/api/pads/todos")).json() as { todos: PadTodo[] };
    expect(todos).toEqual([
      { key: "day:2027-03-15", kind: "day", day: "2027-03-15", line: 1, depth: 0, text: "Later" },
      {
        key: "event:work--early",
        kind: "event",
        day: "2027-03-15",
        title: "Before it",
        line: 1,
        depth: 0,
        text: "Coffee",
      },
      {
        key: MEETING,
        kind: "event",
        day: "2027-03-15",
        title: "Trail committee",
        line: 2,
        depth: 1,
        text: "Paint it",
      },
      { key: DAY, kind: "day", day: "2027-03-14", line: 2, depth: 1, text: "Ask the warden" },
    ]);
    expect((await desk.bot("GET", "/api/bot/pads/todos")).json()).toEqual({ todos });
  });

  test("what search finds says which pad, after the messages", async () => {
    const { desk, write } = await padDesk();
    await desk.say("Is the café on the ridge open?");
    await write(DAY, "- Cafe by the lake\n- The ridge");
    await write(MEETING, "- Meet at the CAFÉ", EVENT);
    const search = async (q: string): Promise<(SearchHit | PadHit)[]> =>
      (await desk.person("GET", `/api/search?q=${encodeURIComponent(q)}`)).json().hits;
    expect(await search("café")).toMatchObject([
      { kind: "message", title: expect.stringContaining("café") },
      {
        kind: "pad",
        key: MEETING,
        day: "2027-03-15",
        title: "Trail committee",
        line: 1,
        text: "Meet at the CAFÉ",
      },
      { kind: "pad", key: DAY, day: "2027-03-14", line: 1, text: "Cafe by the lake" },
    ]);
    // Only the last word can be a beginning.
    expect(await search("lake caf")).toMatchObject([{ key: DAY }]);
    expect(await search("lak cafe")).toEqual([]);
    expect(await search("committee")).toEqual([
      {
        kind: "pad",
        key: MEETING,
        day: "2027-03-15",
        title: "Trail committee",
        line: null,
        text: "",
      },
    ]);
  });

  test("the bot reads one pad and those of some days, whole and without a lock", async () => {
    const { desk, bot, lock, write } = await padDesk();
    await write(MEETING, "- d", EVENT);
    await write("day:2027-03-15", "- c");
    await write(DAY, BODY);
    await write("day:2027-04-01", "- e");
    await lock();
    const { pad } = (await desk.bot("GET", `/api/bot/pads/${DAY}`)).json();
    expect(pad).toMatchObject({ key: DAY, body: BODY, open_todos: 1 });
    const range = await desk.bot("GET", "/api/bot/pads?from=2027-03-14&to=2027-03-31");
    expect(Object.keys(range.json())).toEqual(["pads"]);
    const { pads } = range.json();
    expect(pads.map(({ key }: { key: string }) => key)).toEqual([DAY, "day:2027-03-15", MEETING]);
    expect(pads[0]).toEqual(pad);
    expect((await desk.person("GET", `/api/bot/pads/${DAY}`)).statusCode).toBe(403);

    // A change made to the branch with git shows too.
    await desk.app.records.sync();
    if (IS_OLD) bot.git("push", "-q", "origin", "desk/pads");
    bot.git("fetch", "-q", "origin", "desk/pads");
    bot.git("checkout", "-q", "--detach", "FETCH_HEAD");
    const file = join(bot.checkout, "pads/days/2027/03/2027-03-14.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(BODY, "- By hand\n- [ ] Twice"));
    bot.git("commit", "-qam", "By hand");
    bot.git("push", "-q", "origin", "HEAD:desk/pads");
    if (IS_OLD) bot.git("update-ref", "refs/heads/desk/pads", "HEAD");
    await desk.app.records.sync();
    expect((await desk.bot("GET", `/api/bot/pads/${DAY}`)).json().pad).toMatchObject({
      body: "- By hand\n- [ ] Twice",
      lines: 2,
      open_todos: 1,
      version: bot.git("rev-parse", "HEAD:pads/days/2027/03/2027-03-14.md"),
    });
  });
});

test("typing in a pad writes no wake line, pushes nothing and moves no thread", async () => {
  const { desk, lock, write, release } = await padDesk();
  const asked = await desk.say("Which train?");
  const before = await desk.wakeLines();
  const threads = (await desk.person("GET", "/api/threads")).json();
  await desk.person("PUT", "/api/push", {
    endpoint: "https://fcm.googleapis.com/fcm/send/x",
    keys: { p256dh: "p".repeat(20), auth: "a".repeat(20) },
  });
  await lock();
  await write(DAY, BODY);
  await write(MEETING, "- [ ] Paint it", EVENT);
  await lock(DAY, PHONE, true);
  await release(DAY, PHONE);
  expect(await desk.wakeLines()).toEqual(before);
  expect(desk.pushed).toEqual([]);
  const after = (await desk.person("GET", "/api/threads")).json();
  expect(after.threads).toEqual(threads.threads);
  expect(after.unread).toBe(threads.unread);
  const since = encodeURIComponent("2020-01-01T00:00:00Z");
  const inbox = (await desk.bot("GET", `/api/bot/inbox?since=${since}`)).json();
  expect(inbox.messages.map(({ id }: { id: string }) => id)).toEqual([asked.id]);
});

describe("where pads are off", () => {
  const isOff = async (desk: TestDesk, why: string | RegExp, wanted: boolean) => {
    const pads = {
      on: false,
      wanted,
      why: expect.stringMatching(why),
      branch: expect.any(String),
      time_zone: expect.any(String),
    };
    expect((await desk.person("GET", "/api/me")).json().pads).toEqual(pads);
    expect((await desk.bot("GET", "/api/bot/health")).json().pads).toEqual(pads);
    const device = { device: LAPTOP };
    for (const reply of [
      await desk.person("GET", `/api/pads/${DAY}`),
      await desk.person("PUT", `/api/pads/${DAY}`, { ...device, body: "- a", base: null }),
      await desk.person("POST", `/api/pads/${DAY}/lock`, device),
      await desk.person("DELETE", `/api/pads/${DAY}/lock`, device),
      await desk.person("GET", "/api/pads/todos"),
      await desk.person("GET", "/api/pads/days?from=2027-03-01&to=2027-03-02"),
      await desk.bot("GET", `/api/bot/pads/${DAY}`),
      await desk.bot("GET", "/api/bot/pads/todos"),
      await desk.bot("GET", "/api/bot/pads?from=2027-03-01&to=2027-03-02"),
    ]) {
      expect(reply.statusCode).toBe(409);
      expect(reply.json()).toEqual({ error: "pads_off", message: expect.stringMatching(why) });
    }
    await desk.say("Is the ridge open?");
    expect((await desk.person("GET", "/api/search?q=ridge")).json().hits).toHaveLength(1);
  };

  cloneTest("without the setting, every answer says so", async () => {
    await isOff(await TestDesk.start(), "^DESK_RECORDS_REMOTE is not set", false);
  });

  cloneTest(
    "with a remote or a branch that cannot be used, and on again once it can",
    async () => {
      const bot = new BotRepository();
      bot.down();
      const gone = await deskOn(bot);
      await isOff(gone, "^The bot's remote cannot be reached", true);
      bot.up();
      await gone.app.records.sync();
      expect((await gone.person("GET", "/api/me")).json().pads).toMatchObject({
        on: true,
        why: null,
      });

      bot.git("push", "-q", "origin", "HEAD:notes");
      await isOff(
        await deskOn(bot, { DESK_PADS_BRANCH: "notes" }),
        "^The branch notes holds",
        true,
      );
      for (const branch of ["a b", "-x", "a..b", "x.lock", "a//b", "a/", "@{u}"]) {
        expect(() => testConfig({ DESK_PADS_BRANCH: branch })).toThrow("DESK_PADS_BRANCH must be");
      }
      for (const branch of ["main", "main/pads"]) {
        const env = {
          DESK_RECORDS_REMOTE: "https://example.com/a.git",
          DESK_RECORDS_TOKEN_FILE: "/x",
        };
        expect(() => testConfig({ ...env, DESK_PADS_BRANCH: branch })).toThrow("side by side");
      }
      expect(() => testConfig({ DESK_TIME_ZONE: "Mars/Base" })).toThrow("DESK_TIME_ZONE must be");
    },
    20_000,
  );

  cloneTest(
    "when what defines them has something in it to run",
    async () => {
      const { desk, bot, write, git } = await padDesk();
      await write(DAY, BODY);
      await desk.app.records.sync();
      bot.git("fetch", "-q", "origin", "desk/pads");
      bot.git("checkout", "-q", "--detach", "FETCH_HEAD");
      const file = join(bot.checkout, ".gitsheets/pad-days.toml");
      const text = readFileSync(file, "utf8");
      writeFileSync(file, text.replace("${{ date }}'", "${{ (() => date)() }}'"));
      bot.git("commit", "-qam", "An expression");
      bot.git("push", "-q", "origin", "HEAD:desk/pads");
      await desk.app.records.sync();
      expect(git("show", "desk/pads:.gitsheets/pad-days.toml")).toContain("=>");
      await isOff(desk, "^Something other than the Desk changed what defines the pads", true);
    },
    20_000,
  );
});

cloneTest("a server that is set apart keeps pads in its clone as any other", async () => {
  const bot = new BotRepository();
  const desk = await deskOn(bot, apartEnv(tempDir()));
  expect((await desk.person("GET", "/api/me")).json().pads).toMatchObject({ on: true });
});

cloneTest("a save while the remote is away is kept, said, and pushed once it is back", async () => {
  const { desk, bot, write, read } = await padDesk();
  bot.down();
  await write(DAY, BODY);
  await desk.app.records.sync();
  expect((await read()).pad.body).toBe(BODY);
  expect(await desk.state()).toMatchObject({
    // The save, and the definitions before it.
    waiting: 2,
    problem: expect.stringContaining("cannot be reached"),
  });
  bot.up();
  await desk.app.records.sync();
  expect(await desk.state()).toMatchObject({ waiting: 0, problem: null });
  expect(bot.remote("log", "--format=%s", "desk/pads").split("\n")).toHaveLength(2);
  expect(await desk.changes()).toEqual([]);
});

cloneTest(
  "two Desks on one branch lose nothing, and each keeps its own text of a day",
  async () => {
    const one = await padDesk();
    await one.write(DAY, "- a");
    await one.desk.app.records.sync();
    const two = await deskOn(one.bot);
    one.bot.down();
    await one.write(DAY, "- one");
    // Until it has given up, or it could be the first to push.
    await one.desk.app.records.sync();
    one.bot.up();
    const url = `/api/pads/${encodeURIComponent(DAY)}`;
    const save = async (key: string, body: string) => {
      const at = `/api/pads/${encodeURIComponent(key)}`;
      await two.person("POST", `${at}/lock`, { device: PHONE });
      const base = (await two.person("GET", at)).json().pad.version;
      await two.person("PUT", at, { body, base, device: PHONE });
    };
    await save(DAY, "- two");
    await save("day:2027-03-20", "- other");
    await two.app.records.sync();
    await one.desk.app.records.sync();
    expect((await one.read()).pad.body).toBe("- one");
    expect((await one.read("day:2027-03-20")).pad.body).toBe("- other");
    expect(one.bot.remote("log", "-p", "desk/pads")).toContain("+- two");
    await two.app.records.sync();
    expect((await two.person("GET", url)).json().pad.body).toBe("- one");
  },
  20_000,
);

cloneTest("another branch can be named, and one that the remote has goes on", async () => {
  const first = await padDesk({ env: { DESK_PADS_BRANCH: "notes" } });
  const saved = await first.write(DAY, BODY);
  await first.desk.app.records.sync();
  expect(first.bot.remote("branch", "--format=%(refname:short)").split("\n")).toEqual([
    "main",
    "notes",
  ]);
  const desk = await deskOn(first.bot, { DESK_PADS_BRANCH: "notes" });
  expect((await desk.person("GET", `/api/pads/${DAY}`)).json().pad.version).toBe(saved.version);
});

cloneTest("a restored Desk reads the pads the remote has, and holds no lock", async () => {
  const { desk, bot, lock, write } = await padDesk();
  await write(DAY, BODY);
  await desk.app.records.sync();
  await lock();
  const { path } = await makeBackup(desk.app.config.dataDir, tempDir());
  const target = join(tempDir(), "restored");
  await restoreBackup(path, target);
  const restored = await deskOn(bot, { DESK_DATA_DIR: target });
  const opened = (await restored.person("GET", `/api/pads/${DAY}?device=${LAPTOP}`)).json();
  expect(opened).toMatchObject({ pad: { body: BODY }, lock: null });
});

test("a store from before pads opens in place, and its feed goes on", async () => {
  const dataDir = join(tempDir(), "data");
  const store = new Store(dataDir);
  startedByBot(store, "Hut trip", { text: "Booked." });
  const before = store.changesAfter(0);
  store.close();
  const old = new Database(join(dataDir, DB_FILE));
  withoutWorkReferences(old);
  withoutActs(old);
  withoutDoneNotes(old);
  withoutBotStarts(old);
  withoutOwedWorkers(old);
  withoutWorkReports(old);
  withoutSentLines(old);
  withoutOwedWakes(old);
  withoutLooks(old);
  withoutCalendar(old);
  withoutPads(old);
  old.run(
    `PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes("ADD COLUMN pad "))}`,
  );
  old.close();
  const now = new Store(dataDir);
  try {
    expect(now.changesAfter(0)).toEqual(before);
    now.notePad("pad.saved", DAY);
    expect(now.changesAfter(now.latestCursor() - 1)).toMatchObject([
      { type: "pad.saved", subjects: { pad: DAY } },
    ]);
  } finally {
    now.close();
  }
});

test("an outline is read line by line", () => {
  expect(readOutline("- a\n    - [X] b\n-\n- [ ]\n- [ ]c\n  by hand")).toEqual([
    { line: 1, depth: 0, kind: "bullet", text: "a" },
    { line: 2, depth: 2, kind: "done", text: "b" },
    { line: 3, depth: 0, kind: "bullet", text: "" },
    { line: 4, depth: 0, kind: "open", text: "" },
    { line: 5, depth: 0, kind: "bullet", text: "[ ]c" },
    { line: 6, depth: 1, kind: "bullet", text: "by hand" },
  ]);
  expect(countLines("- [ ] a\n- [ ] \n- b")).toEqual({ lines: 2, open_todos: 1 });
});
