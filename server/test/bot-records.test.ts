import { describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Message, NeedsYou, RecordSheet } from "../src/api.ts";
import { Git, GitProblem } from "../src/records/git.ts";
import { Reader } from "../src/records/reader.ts";
import { Writer } from "../src/records/writer.ts";
import { BotRepository, TASKS, deskOn, sheetText, task } from "./bot-repository.ts";
import { PERSON, TestDesk, cleanUp, sendKey, tempDir, testConfig } from "./helpers.ts";

/*
 * The bot's records, over three repositories on this disk: the remote, the bot's checkout and the
 * server's clone. The bot's side is git, as its own tools would leave it.
 */

// Each test has repositories of its own, and git is a program for each thing it does.
setDefaultTimeout(30_000);

const HUT = "tasks/open/call-the-hut.md";
const HUT_DONE = "tasks/done/call-the-hut.md";
const hut = (more: Record<string, unknown> = {}, body = "Ask about the stove.") =>
  task({ id: "call-the-hut", title: "Call the hut", state: "open", ...more }, body);
const CLUB = {
  "tasks/open/pay-the-club.md": task({ id: "pay-the-club", title: "Pay the club", state: "open" }),
};
const SINCE = "since=2020-01-01T00:00:00Z";

async function set(
  files: Record<string, string> = {},
  contracts?: unknown,
  env?: Record<string, string>,
) {
  const bot = new BotRepository({ [HUT]: hut(), ...CLUB, ...files }, contracts);
  const desk = await deskOn(bot, env);
  const sync = () => desk.app.records.sync();
  return { bot, desk, sync };
}
const fileAt = (bot: BotRepository, path: string) => bot.remote("show", `main:${path}`);
const names = (bot: BotRepository) =>
  bot.remote("ls-tree", "-r", "--name-only", "main").split("\n");

describe("the list of tasks", () => {
  test("has what the bot pushed, with no command run and no mirror", async () => {
    const { bot, desk } = await set();
    expect((await desk.rows()).toSorted()).toEqual(["call-the-hut", "pay-the-club"]);
    bot.save({
      "tasks/open/buy-rope.md": task({
        id: "buy-rope",
        title: "Buy\u200b rope",
        state: "open",
        due: "2030-01-09",
        rank: 2,
        page: "https://example.com/rope",
      }),
    });
    // What the script at the end of a cycle says.
    expect((await desk.bot("POST", "/api/bot/records/pull")).statusCode).toBe(202);
    for (let i = 0; i < 200 && (await desk.rows()).length < 3; i++) await Bun.sleep(20);
    const [sheet] = (await desk.sheets()) as RecordSheet[];
    // What is due comes first. What cannot be seen in a title is not in it.
    expect(sheet?.records[0]).toMatchObject({
      id: "buy-rope",
      title: "Buy rope",
      due: "2030-01-09",
      rank: 2,
      url: "https://example.com/rope",
      sent: null,
      thread: null,
    });
    expect(
      (await desk.bot("GET", "/api/bot/records?sheet=tasks")).json().sheets[0].records,
    ).toHaveLength(3);
    const db = new (await import("bun:sqlite")).Database(
      join(desk.app.config.dataDir, "desk.sqlite"),
      { readonly: true },
    );
    expect(db.query("SELECT count(*) AS n FROM told_records").get()).toEqual({ n: 0 });
    db.close();
  });

  test("follows the rule for what needs the person, and the sheet's own names and words", async () => {
    const definition = sheetText("tasks")
      .replaceAll("state }}", "status }}")
      .replaceAll("'state'", "'status'")
      .replaceAll("properties.state]", "properties.status]")
      .replace("enum = ['open', 'done']", "enum = ['open', 'waiting', 'closed', 'dropped']");
    const one = (id: string, status: string, more = {}) => ({
      [`tasks/${status}/${id}.md`]: task({ id, title: id, status, for_person: true, ...more }),
    });
    const mapping = {
      task: {
        sheet: "tasks",
        fields: { state: "status" },
        states: { open: ["open", "waiting"], done: "closed" },
        needs_person: { for_person: true, rank: { present: true } },
      },
    };
    const bot = new BotRepository(
      {
        ".gitsheets/tasks.toml": definition,
        ...one("ta", "open", { rank: 1 }),
        ...one("tb", "waiting", { rank: 2 }),
        ...one("tc", "dropped", { rank: 3 }),
        ...one("td", "open", { rank: 4, for_person: false }),
        ...one("te", "open"),
      },
      mapping,
    );
    const desk = await deskOn(bot);
    expect(await desk.rows()).toEqual(["ta", "tb"]);
    expect((await desk.done("tb")).json()).toMatchObject({ number: 1 });
    await desk.app.records.sync();
    expect(fileAt(bot, "tasks/closed/tb.md")).toContain('status = "closed"');
  });

  test("leaves out what does not fit, goes on with the rest, and says how many", async () => {
    const { bot, desk } = await set({
      "tasks/open/broken.md": "+++\nid = \n+++\n",
      "tasks/open/no-title.md": task({ id: "no-title", state: "open" }),
      "tasks/open/elsewhere.md": task({
        id: "another-id",
        title: "Not where it says",
        state: "open",
      }),
      "tasks/open/bad id.md": task({ id: "bad id", title: "An id with a space", state: "open" }),
      "tasks/open/call-the-hut/notes.txt": "What the warden said",
    });
    symlinkSync("/etc/passwd", join(bot.checkout, "tasks/open/passwords.md"));
    bot.commit("A link");
    bot.push();
    await desk.app.records.sync();
    expect((await desk.rows()).toSorted()).toEqual(["call-the-hut", "pay-the-club"]);
    expect((await desk.state()).contracts[0]).toMatchObject({ state: "fits", unfit: 5 });
    expect(JSON.stringify([await desk.state(), await desk.sheets()])).not.toContain("root:");
  });

  test.each([0, 1])(
    "is the same when many are read at once, with %d that cannot be",
    async (bad) => {
      const many = Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [
          `tasks/open/many-${i}.md`,
          task({ id: `many-${i}`, title: `Number ${i}`, state: "open" }),
        ]),
      );
      const { desk } = await set({
        ...many,
        "tasks/open/many-1/notes.md": "Of that record",
        ...(bad ? { "tasks/open/broken.md": "+++\nid = \n+++\n" } : {}),
      });
      expect(await desk.rows()).toHaveLength(32);
      expect((await desk.state()).contracts[0]?.unfit).toBe(bad);
    },
  );

  test("says that it is not set up when the sheet does not fit, and why", async () => {
    const definition = sheetText("tasks").replace(
      /\[gitsheet.schema.properties.done_note\][\s\S]*?\n\n/,
      "",
    );
    const { bot, desk } = await set({ ".gitsheets/tasks.toml": definition });
    const why = "The task contract does not fit the sheet tasks: it has no done_note.";
    expect((await desk.state()).contracts[0]).toMatchObject({ state: "wrong", says: why });
    expect(await desk.sheets()).toEqual([
      { sheet: "tasks", told_at: null, records: [], says: `Tasks are not set up. ${why}` },
    ]);
    // The rest works, and so does the list once the definition has it.
    await desk.say("Is the ridge open?");
    bot.save({ ".gitsheets/tasks.toml": sheetText("tasks") });
    await desk.app.records.sync();
    expect(await desk.rows()).toHaveLength(2);
  });

  test("is told of as before where no sheet is mapped, for this release", async () => {
    const { desk } = await set({}, {});
    expect(await desk.sheets()).toMatchObject([
      { told_at: null, says: expect.stringContaining("not mapped") },
    ]);
    const told = await desk.bot("PUT", "/api/bot/records/tasks", {
      records: [{ id: "buy-rope", title: "Buy rope" }],
    });
    expect(told.json()).toMatchObject({
      records: 1,
      deprecated: expect.stringContaining("goes with the next release"),
    });
    expect(await desk.rows()).toEqual(["buy-rope"]);
    await desk.done("buy-rope", "Blue");
    const { done } = (await desk.bot("GET", `/api/bot/records/done?${SINCE}`)).json();
    expect(done).toMatchObject([{ record: { sheet: "tasks", id: "buy-rope" }, note: "Blue" }]);
    expect(await desk.changes()).toEqual([]);
    expect(await desk.wakeLines()).toHaveLength(1);
  });

  test("takes no telling of a sheet that is mapped", async () => {
    const { desk } = await set();
    const told = await desk.bot("PUT", "/api/bot/records/tasks", {
      records: [{ id: "invented", title: "Invented" }],
    });
    expect(told.json()).toMatchObject({
      dropped: [],
      deprecated: expect.stringContaining("nothing was taken"),
    });
    expect((await desk.rows()).toSorted()).toEqual(["call-the-hut", "pay-the-club"]);
  });
});

describe("a Done", () => {
  test("is one commit of the person's, with their note, and the bot's checkout has it after its sync", async () => {
    const more = {
      tags: ["b", "a"],
      effort: 3,
      area: "the hut",
      asked_by: "Kim",
      repeats: false,
      steps: [{ text: "Find the number", done: true }],
      estimate: 0.5,
      source: "a letter",
      nested: { deep: [1, 2] },
      due: "2030-01-09",
    };
    const { bot, desk, sync } = await set({ [HUT]: hut(more) });
    const before = bot.remote("rev-parse", "main");
    const reply = await desk.done("call-the-hut", "They open in May");
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({
      record: { sheet: "tasks", id: "call-the-hut" },
      note: "They open in May",
    });
    // The row is gone at once.
    expect(await desk.rows()).toEqual(["pay-the-club"]);
    await sync();

    expect(bot.remote("rev-list", `${before}..main`).split("\n")).toHaveLength(1);
    expect(bot.remote("log", "-1", "--format=%an <%ae>|%cn|%B", "main")).toBe(
      `${PERSON} <${PERSON}>|Desk|desk: done in tasks: Call the hut\n\nDesk-Act: ${(await desk.changes())[0]?.id}\nDesk-Record: tasks:call-the-hut`,
    );
    const today = new Date().toISOString().slice(0, 10);
    const on = /done_on = "(.+)"/.exec(fileAt(bot, HUT_DONE))?.[1] ?? "";
    expect(Math.abs(Date.parse(on) - Date.parse(today))).toBeLessThanOrEqual(86_400_000);
    // Every field that is not the Desk's is as it was, and so is the body.
    expect(Bun.TOML.parse(fileAt(bot, HUT_DONE).split("+++")[1] ?? "")).toEqual({
      ...more,
      id: "call-the-hut",
      title: "Call the hut",
      state: "done",
      done_note: "They open in May",
      done_on: on,
    });
    expect(fileAt(bot, HUT_DONE)).toEndWith("Ask about the stove.");
    expect(names(bot)).not.toContain(HUT);

    expect(existsSync(join(bot.checkout, HUT_DONE))).toBe(false);
    bot.git("pull", "-q", "--ff-only");
    expect(existsSync(join(bot.checkout, HUT_DONE))).toBe(true);
  });

  test("is one item for the bot, with what changed from and to, and wakes nothing", async () => {
    const { desk, sync } = await set();
    await desk.done("call-the-hut", "They open in May");
    await sync();
    const changes = await desk.changes();
    expect(changes).toMatchObject([
      {
        record: { sheet: "tasks", id: "call-the-hut" },
        contract: "task",
        title: "Call the hut",
        did: "done",
        changed: [
          { field: "state", from: "open", to: "done" },
          { field: "done_note", from: null, to: "They open in May" },
          { field: "done_on", from: null, to: expect.any(String) },
        ],
        overruled: [],
        restored: false,
      },
    ]);
    expect((await desk.bot("GET", `/api/bot/records/done?${SINCE}`)).json()).toEqual({
      done: [],
      notes: [],
    });
    await Bun.sleep(50);
    expect(existsSync(desk.app.config.wakeFile ?? "")).toBe(false);
    expect(desk.pushed).toEqual([]);
    const later = encodeURIComponent(new Date(Date.parse(changes[0]!.at) + 1).toISOString());
    expect((await desk.bot("GET", `/api/bot/records/changes?since=${later}`)).json()).toEqual({
      changes: [],
    });
  });

  test("said again changes nothing, and a note after it is a commit and an item of its own", async () => {
    const { bot, desk, sync } = await set();
    const first = (await desk.done("call-the-hut")).json();
    const again = await desk.done("call-the-hut");
    expect(again.json()).toMatchObject({ id: first.id });
    const note = await desk.person("POST", `/api/records/done/${first.id}/note`, {
      note: "In May",
    });
    expect(note.json()).toMatchObject({ id: first.id, note: "In May" });
    // On another device, with other words.
    expect((await desk.done("call-the-hut", "In June")).json().error).toBe("already_answered");
    await sync();
    expect((await desk.changes()).map(({ did, changed }) => [did, changed.length])).toEqual([
      ["done", 2],
      ["note on a Done", 1],
    ]);
    expect(fileAt(bot, HUT_DONE)).toContain('done_note = "In May"');
  });

  test("keeps the files of a record with it", async () => {
    const { bot, desk, sync } = await set({ "tasks/open/call-the-hut/map.txt": "The way up" });
    await desk.done("call-the-hut");
    await sync();
    expect(fileAt(bot, "tasks/done/call-the-hut/map.txt")).toBe("The way up");
    expect(names(bot)).not.toContain("tasks/open/call-the-hut/map.txt");
  });

  test.each([
    [
      "a field the sheet wants then and no contract has",
      { closed_by: undefined },
      "\n[gitsheet.schema.if.properties.state]\nconst = 'done'\n[gitsheet.schema.then]\nrequired = ['closed_by']\n",
      "closed_by",
    ],
    ["another record in its place", {}, "", "another record in the place"],
  ])(
    "that the sheet does not take is refused, and nothing stays of it: %s",
    async (_name, _more, rule, why) => {
      const { bot, desk, sync } = await set({
        ".gitsheets/tasks.toml": sheetText("tasks") + rule,
        ...(rule ? {} : { [HUT_DONE]: hut({ state: "done", title: "An older one" }) }),
      });
      const before = bot.remote("rev-parse", "main");
      const reply = await desk.done("call-the-hut", "Yes");
      expect([reply.statusCode, reply.json().error]).toEqual([409, "not_written"]);
      expect(reply.json().message).toContain(why);
      await sync();
      expect(bot.remote("rev-parse", "main")).toBe(before);
      expect((await desk.rows()).toSorted()).toEqual(["call-the-hut", "pay-the-club"]);
      expect([await desk.changes(), (await desk.state()).waiting]).toEqual([[], 0]);
    },
  );

  test.each([
    "day = 2027-01-02",
    "at = 2027-01-02T07:32:00-05:00",
    "size = 1.0",
    "on = [2027-01-02]",
  ])("is refused where writing would change another value: %s", async (line) => {
    const { bot, desk } = await set({ [HUT]: hut().replace("+++\n", `+++\n${line}\n`) });
    const before = bot.remote("rev-parse", "main");
    const reply = await desk.done("call-the-hut");
    expect(reply.json().message).toContain("git sheet normalize tasks");
    await desk.app.records.sync();
    expect(bot.remote("rev-parse", "main")).toBe(before);
  });

  test("of what has a card is refused, and the card ends when the bot closes the task", async () => {
    const { bot, desk, sync } = await set();
    const said = await desk.say("The hut");
    const record = { sheet: "tasks", id: "call-the-hut" };
    const posted = await desk.post(said, {
      cards: [{ kind: "step", title: "Call the hut", why: "It fills up.", record }],
    });
    const [card] = (posted.json() as Message).cards;
    if (card?.kind !== "step") throw new Error(posted.body);
    expect(card.step.record?.title).toBe("Call the hut");
    expect(await desk.rows()).toEqual(["pay-the-club"]);
    expect((await desk.done("call-the-hut")).json().error).toBe("record_has_card");

    // Its answer is an item for the bot, as before, and changes no record.
    await desk.person("POST", `/api/steps/${card.step.id}/answer`, { answer: "done" });
    const { answered } = (await desk.bot("GET", `/api/bot/steps/answered?${SINCE}`)).json();
    expect(answered).toMatchObject([{ step: { record }, answer: { answer: "done" } }]);
    await sync();
    expect([await desk.changes(), names(bot).includes(HUT)]).toEqual([[], true]);

    bot.save({
      [HUT]: null,
      [HUT_DONE]: hut({ state: "done", title: "Call the hut twice", done_note: "I saw it" }),
    });
    await sync();
    const message = (
      await desk.person(
        "GET",
        `/api/threads/${said.thread}/messages/${(posted.json() as Message).id}`,
      )
    ).json() as Message;
    const [now] = message.cards;
    expect(now).toMatchObject({ step: { record: { title: "Call the hut twice" } } });
    expect(JSON.stringify(now)).toContain("I saw it");
  });
});

describe("a thread started from a task", () => {
  const start = (desk: TestDesk, id: string) =>
    desk.person("POST", "/api/threads", {
      text: "About: the hut",
      key: sendKey(),
      record: { sheet: "tasks", id },
    });

  test("is written onto the task, whose row then leads to it", async () => {
    const { bot, desk, sync } = await set();
    const message = (await start(desk, "call-the-hut")).json() as Message;
    await sync();
    expect(fileAt(bot, HUT)).toContain(`thread = "${message.thread}#${message.id}"`);
    expect(bot.remote("log", "-1", "--format=%ae", "main")).toBe(PERSON);
    const [sheet] = (await desk.sheets()) as RecordSheet[];
    const row = sheet?.records.find(({ id }) => id === "call-the-hut");
    expect(row?.thread).toMatchObject({ id: message.thread, message: message.id });
    const { messages } = (await desk.bot("GET", `/api/bot/inbox?${SINCE}`)).json();
    expect(messages[0].record).toEqual({ sheet: "tasks", id: "call-the-hut", written: true });
    expect(await desk.changes()).toMatchObject([
      { did: "chat started", changed: [{ field: "thread", from: null }] },
    ]);
    const { records } = (await desk.person("GET", `/api/threads/${message.thread}/records`)).json();
    expect(records).toMatchObject([{ id: "call-the-hut", stands: "open" }]);

    // The bot takes it away again, and no copy of the Desk's own holds on to it.
    bot.git("pull", "-q", "--ff-only");
    bot.save({ [HUT]: hut() });
    await sync();
    expect(
      ((await desk.sheets()) as RecordSheet[])[0]?.records.every(({ thread }) => !thread),
    ).toBe(true);
  });

  test("is the Desk's own to know where the sheet has no field for it", async () => {
    const mapping = { task: { sheet: "tasks", fields: { thread: null } } };
    const { bot, desk, sync } = await set({}, mapping);
    const before = bot.remote("rev-parse", "main");
    const message = (await start(desk, "call-the-hut")).json() as Message;
    await sync();
    expect(bot.remote("rev-parse", "main")).toBe(before);
    const { messages } = (await desk.bot("GET", `/api/bot/inbox?${SINCE}`)).json();
    expect(messages[0].record).toEqual({ sheet: "tasks", id: "call-the-hut" });
    const [sheet] = (await desk.sheets()) as RecordSheet[];
    expect(sheet?.records.find(({ id }) => id === "call-the-hut")?.thread?.id).toBe(message.thread);
  });
});

describe("two writers", () => {
  /** The person marks the hut as done while the remote is away, and the bot pushes something first. */
  async function apart(files: Record<string, string | null>, note = "The person's words") {
    const all = await set();
    const { bot, desk, sync } = all;
    bot.down();
    expect((await desk.done("call-the-hut", note)).statusCode).toBe(200);
    await sync();
    expect(await desk.state()).toMatchObject({
      waiting: 1,
      problem: "The bot's remote cannot be reached.",
    });
    bot.up();
    bot.save(files, "The bot was first");
    await sync();
    expect(await desk.state()).toMatchObject({ waiting: 0, problem: null });
    return all;
  }

  test("of one task: both land, the person's stands, and the bot is given both versions", async () => {
    const mine = hut(
      { done_note: "The bot's words", rank: 5, title: "Call the hut again" },
      "More from the bot.",
    );
    const { bot, desk } = await apart({ [HUT]: mine });
    const text = fileAt(bot, HUT_DONE);
    for (const part of [
      'state = "done"',
      'done_note = "The person\'s words"',
      "rank = 5",
      "Call the hut again",
      "More from the bot.",
    ]) {
      expect(text).toContain(part);
    }
    expect(names(bot)).not.toContain(HUT);
    expect(bot.remote("log", "-2", "--format=%s", "main").split("\n")).toEqual([
      "desk: done in tasks: Call the hut again",
      "The bot was first",
    ]);
    expect(await desk.changes()).toMatchObject([
      {
        did: "done",
        changed: [
          { field: "state", from: "open", to: "done" },
          { field: "done_note", from: null },
          {},
        ],
        overruled: [{ field: "done_note", bot: "The bot's words", stands: "The person's words" }],
      },
    ]);
    expect(await desk.rows()).toEqual(["pay-the-club"]);
    // The bot's next sync has nothing to merge.
    bot.git("pull", "-q", "--ff-only");
    expect(readFileSync(join(bot.checkout, HUT_DONE), "utf8")).toContain("The person's words");
  });

  test("of two tasks: both changes stand, and there is no difference to show", async () => {
    const club = task({ id: "pay-the-club", title: "Pay the club", state: "open", rank: 1 });
    const { bot, desk } = await apart({ "tasks/open/pay-the-club.md": club });
    expect(fileAt(bot, "tasks/open/pay-the-club.md")).toContain("rank = 1");
    expect(fileAt(bot, HUT_DONE)).toContain("The person's words");
    expect((await desk.changes()).map(({ overruled, restored }) => [overruled, restored])).toEqual([
      [[], false],
    ]);
  });

  test("of two fields of one task: no difference either", async () => {
    const { bot, desk } = await apart({ [HUT]: hut({ due: "2031-02-03" }) });
    expect(fileAt(bot, HUT_DONE)).toContain('due = "2031-02-03"');
    expect((await desk.changes())[0]?.overruled).toEqual([]);
  });

  test("where the bot took the task away: it is there again as the person left it", async () => {
    const { bot, desk } = await apart({ [HUT]: null });
    expect(fileAt(bot, HUT_DONE)).toContain("Ask about the stove.");
    expect(await desk.changes()).toMatchObject([{ did: "done", restored: true }]);
  });

  test("where the bot did the same: nothing is written twice", async () => {
    const { bot, desk } = await set();
    bot.down();
    await desk.done("call-the-hut");
    await desk.app.records.sync();
    const on = desk.app.store.acts.open()[0]?.sets.done_on;
    bot.up();
    bot.save({ [HUT]: null, [HUT_DONE]: hut({ state: "done", done_on: on }) });
    const head = bot.remote("rev-parse", "main");
    await desk.app.records.sync();
    expect(bot.remote("rev-parse", "main")).toBe(head);
    expect((await desk.state()).waiting).toBe(0);
  });

  test("where the sheet no longer takes the act: it is kept, said to the person, and written once it can be", async () => {
    const strict = `${sheetText("tasks")}\n[gitsheet.schema.if.properties.state]\nconst = 'done'\n[gitsheet.schema.then]\nrequired = ['closed_by']\n`;
    const { bot, desk, sync } = await set();
    bot.down();
    await desk.done("call-the-hut", "Mine");
    await sync();
    bot.up();
    bot.save({ ".gitsheets/tasks.toml": strict });
    await sync();
    const [sheet] = (await desk.sheets()) as RecordSheet[];
    expect(sheet?.says).toStartWith("What you did with “Call the hut” could not be written: ");
    expect([(await desk.state()).waiting, await desk.changes()]).toEqual([1, []]);
    bot.save({ ".gitsheets/tasks.toml": sheetText("tasks") });
    await sync();
    expect(fileAt(bot, HUT_DONE)).toContain('done_note = "Mine"');
    expect((await desk.state()).waiting).toBe(0);
  });

  test("where the bot's sync wrote the person's commit anew: it is known by its mark", async () => {
    const { bot, desk, sync } = await set();
    await desk.done("call-the-hut");
    await sync();
    const id = (await desk.changes())[0]?.id;
    // As if the answer to the push was lost, and the bot has put its own commit under it since.
    const { Database } = await import("bun:sqlite");
    const db = new Database(join(desk.app.config.dataDir, "desk.sqlite"));
    db.query("UPDATE record_acts SET landed_at = NULL WHERE id = ?").run(id!);
    db.close();
    bot.git("fetch", "-q");
    bot.write({ "notes.md": "Mine" });
    bot.commit("The bot's own");
    bot.git("cherry-pick", "origin/main");
    bot.git("push", "-qf", "origin", "HEAD:main");
    await sync();
    expect((await desk.state()).waiting).toBe(0);
    expect(bot.remote("log", "--format=%s", "main").match(/desk: done/g)).toHaveLength(1);
  });
});

describe("a push that fails", () => {
  test("is tried again, the act stays done, and the page and the health answer say so", async () => {
    const { bot, desk, sync } = await set();
    bot.down();
    await desk.done("call-the-hut", "Yes");
    await desk.done("pay-the-club");
    await sync();
    const needs = (await desk.person("GET", "/api/open?needs=you")).json() as NeedsYou;
    expect(needs).toMatchObject({
      count: 0,
      sheets: [
        {
          records: [],
          says: "2 changes of yours are not saved with Assistant yet. The bot's remote cannot be reached. It is tried again by itself.",
        },
      ],
    });
    expect(await desk.state()).toMatchObject({ waiting: 2, problem: expect.any(String) });
    // The bot is told of nothing that is not in its repository.
    expect(await desk.changes()).toEqual([]);
    bot.up();
    await sync();
    expect(await desk.sheets()).toEqual([]);
    expect(await desk.changes()).toHaveLength(2);
    expect(bot.remote("rev-list", "--count", "main")).toBe("3");
  });

  test("does not hold up a stop, when the remote does not answer", async () => {
    const silent = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Promise(() => {}),
    });
    cleanUp(() => silent.stop(true));
    const config = new BotRepository().config();
    config.records = { ...config.records, remote: `http://127.0.0.1:${silent.port}/a.git` };
    const desk = await TestDesk.start(config);
    void desk.app.records.sync();
    await Bun.sleep(200);
    const before = Date.now();
    await desk.app.close();
    expect(Date.now() - before).toBeLessThan(15_000);
  });

  test("outlives the server, and the clone itself", async () => {
    const { bot, desk, sync } = await set();
    bot.down();
    await desk.done("call-the-hut", "Kept");
    await sync();
    const { dataDir } = desk.app.config;
    await desk.app.close();
    (await import("node:fs")).rmSync(join(dataDir, "records.git"), { recursive: true });
    bot.up();
    const again = await deskOn(bot, { DESK_DATA_DIR: dataDir });
    expect(fileAt(bot, HUT_DONE)).toContain('done_note = "Kept"');
    expect([await again.rows(), (await again.state()).waiting]).toEqual([["pay-the-club"], 0]);
  });
});

describe("what comes out of the repository runs nothing", () => {
  test("no hook, no filter, no submodule and no setting of it", async () => {
    const ran = join(tempDir(), "ran");
    const evil = `#!/bin/sh\necho "$0" >> ${ran}\ncat\n`;
    const hooks = [
      "pre-commit",
      "post-commit",
      "pre-push",
      "post-checkout",
      "post-merge",
      "reference-transaction",
      "post-index-change",
      "pre-auto-gc",
    ];
    const bot = new BotRepository({
      [HUT]: hut(),
      ".gitattributes": "* filter=evil diff=evil merge=evil\n*.md filter=evil\n",
      ".gitmodules": `[submodule "x"]\n\tpath = x\n\turl = ext::sh -c ${ran}\n\tupdate = !touch ${ran}\n`,
      ".gitconfig": `[core]\n\thooksPath = .githooks\n\tfsmonitor = ${ran}\n[filter "evil"]\n\tclean = touch ${ran}\n\tsmudge = touch ${ran}\n`,
      config: `[core]\n\thooksPath = .githooks\n[filter "evil"]\n\tsmudge = touch ${ran}\n`,
      ...Object.fromEntries(
        hooks.flatMap((name) => [`.githooks/${name}`, `hooks/${name}`].map((path) => [path, evil])),
      ),
    });
    // And as the settings of the user the server runs as, who may well have some.
    const home = tempDir();
    writeFileSync(
      join(home, ".gitconfig"),
      `[core]\n\thooksPath = ${join(bot.checkout, "hooks")}\n[filter "evil"]\n\tclean = touch ${ran}\n\tsmudge = touch ${ran}\n\tprocess = touch ${ran}\n[diff "evil"]\n\ttextconv = touch ${ran}\n\tcommand = touch ${ran}\n`,
    );
    for (const name of hooks)
      (await import("node:fs")).chmodSync(join(bot.checkout, "hooks", name), 0o755);
    const before = { HOME: process.env.HOME, XDG: process.env.XDG_CONFIG_HOME };
    process.env.HOME = home;
    cleanUp(() => void (process.env.HOME = before.HOME));
    const desk = await deskOn(bot);
    await desk.done("call-the-hut", "Yes");
    const url = "/api/pads/day:2027-03-14";
    await desk.person("POST", `${url}/lock`, { device: "laptop-0000000000" });
    await desk.person("PUT", url, { body: "- a", base: null, device: "laptop-0000000000" });
    await desk.app.records.sync();
    expect(fileAt(bot, HUT_DONE)).toContain("done");
    expect((await desk.state()).waiting).toBe(0);
    expect(existsSync(ran)).toBe(false);
    // Nothing of the tree is a file here: no checkout, no hooks, and settings of the server's alone.
    expect(readdirSync(desk.clone)).not.toContain("hooks");
    expect(readdirSync(desk.clone)).not.toContain(".gitattributes");
    const settings = readFileSync(join(desk.clone, "config"), "utf8");
    expect(settings).toContain("hooksPath = /dev/null");
    expect(settings).not.toMatch(/filter|submodule|\[remote/);
  });

  test("a remote that does not answer is given up, with all that git started", async () => {
    const silent = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Promise(() => {}),
    });
    cleanUp(() => silent.stop(true));
    const git = new Git(tempDir());
    await git.do("init", "-q", "--bare", git.dir);
    const url = `http://127.0.0.1:${silent.port}/a.git`;
    await expect(git.talk({ url, tokenFile: null }, ["ls-remote", url], 500)).rejects.toThrow(
      "cannot be reached",
    );
  });

  test("an address that would run a program is no remote, and git itself refuses any other kind", async () => {
    for (const url of [
      "ext::sh -c id",
      "/srv/bot.git",
      "file:///srv/bot.git",
      "ssh://git@example.com/a.git",
      "http://example.com/a.git",
      "https://sam:secret-token@example.com/a.git",
      "https://example.com/",
      "--upload-pack=x",
      "https://example.com/a.git?x=1",
    ]) {
      let said = "";
      try {
        testConfig({ DESK_RECORDS_REMOTE: url, DESK_RECORDS_TOKEN_FILE: "/x" });
      } catch (error) {
        said = (error as Error).message;
      }
      expect(said).toStartWith("DESK_RECORDS_REMOTE must be the https address");
      expect(said).not.toContain("secret-token");
    }
    const one = { DESK_RECORDS_REMOTE: "https://example.com/a.git" };
    expect(() => testConfig(one)).toThrow("go together");
    const dir = tempDir();
    const git = new Git(dir);
    await git.do("init", "-q", "--bare", dir);
    const ran = join(dir, "ran");
    await expect(
      git.talk({ url: "https://example.invalid/a.git", tokenFile: null }, [
        "fetch",
        `ext::touch ${ran}`,
      ]),
    ).rejects.toThrow(GitProblem);
    expect(existsSync(ran)).toBe(false);
  });

  test("the clone is for the server's user alone, and the bot's checkout is never touched", async () => {
    const { bot, desk, sync } = await set();
    const look = () => [
      bot.git("status", "--porcelain"),
      bot.git("for-each-ref"),
      readFileSync(join(bot.checkout, ".git/index")).toString("hex"),
    ];
    const before = look();
    await desk.done("call-the-hut");
    await sync();
    expect(look()).toEqual(before);
    expect(statSync(desk.clone).mode & 0o777).toBe(0o700);
    expect(statSync(join(desk.clone, "config")).mode & 0o077).toBe(0);
    // Renamed away, the Desk goes on: nothing of it is opened.
    (await import("node:fs")).renameSync(bot.checkout, `${bot.checkout}.away`);
    await desk.done("pay-the-club");
    await sync();
    expect((await desk.state()).problem).toBeNull();
  });
});

describe("no path leads out", () => {
  test.each([
    "../../etc/passwd",
    "/etc/passwd",
    "..",
    "a/../../b",
    ".git/config",
    "open/call-the-hut",
  ])("a record called %j is none", async (id) => {
    const { bot, desk } = await set();
    const before = bot.remote("rev-parse", "main");
    expect([400, 404]).toContain((await desk.done(id)).statusCode);
    await desk.app.records.sync();
    expect(bot.remote("rev-parse", "main")).toBe(before);
  });

  test("a record whose own words name another place is left out", async () => {
    const { desk } = await set({
      "tasks/open/a.md": task({ id: "../../../x", title: "Out", state: "open" }),
      "tasks/open/b.md": task({ id: "b", title: "Out", state: "../../x" }),
    });
    expect(await desk.rows()).toHaveLength(2);
    expect((await desk.state()).contracts[0]?.unfit).toBe(2);
  });

  test("a folder that is a link is no folder", async () => {
    const bot = new BotRepository();
    mkdirSync(join(bot.checkout, "elsewhere/open"), { recursive: true });
    writeFileSync(
      join(bot.checkout, "elsewhere/open/x1.md"),
      task({ id: "x1", title: "X", state: "open" }),
    );
    symlinkSync("elsewhere", join(bot.checkout, "tasks"));
    bot.commit("A link");
    bot.push();
    const desk = await deskOn(bot);
    expect(await desk.rows()).toEqual([]);
  });

  test("the writer refuses a field the contract does not give it", async () => {
    const { desk } = await set();
    const { clone } = desk.app.records;
    const reader = new Reader(clone!);
    const writer = new Writer(clone!, reader);
    const at = await reader.read((await clone!.ours("main"))!);
    const act = {
      id: "x",
      author: { name: "Sam", email: PERSON },
      contract: "task",
      record: "call-the-hut",
      did: "x",
      before: null,
      commit: null,
    } as const;
    for (const field of ["title", "id", "due", "nothing"]) {
      await expect(
        writer.write({ ...act, sets: { [field]: "x", state: "done" } }, at),
      ).rejects.toThrow("The Desk does not write");
    }
    expect(await clone!.ours("main")).toBe(at.commit);
  });
});

test("the bot's credential opens no route that writes for the person", async () => {
  const { bot, desk } = await set();
  const before = bot.remote("rev-parse", "main");
  const body = { sheet: "tasks", id: "call-the-hut" };
  expect((await desk.bot("POST", "/api/records/done", body)).statusCode).toBe(403);
  expect(
    (await desk.bot("POST", `/api/records/done/${"0".repeat(20)}/note`, { note: "x" })).statusCode,
  ).toBe(403);
  for (const [method, url] of [
    ["GET", `/api/bot/records/changes?${SINCE}`],
    ["POST", "/api/bot/records/pull"],
    ["POST", "/api/bot/contracts/check"],
  ] as const) {
    expect(
      (await desk.person(method, url, method === "POST" ? { sheets: {} } : undefined)).statusCode,
    ).toBe(403);
  }
  await desk.app.records.sync();
  expect(bot.remote("rev-parse", "main")).toBe(before);
});

test("the check before a commit says what the server would", async () => {
  const { desk } = await set();
  const ask = async (contracts: unknown, sheets: Record<string, string>) =>
    (await desk.bot("POST", "/api/bot/contracts/check", { contracts, sheets })).json().contracts;
  const [found] = await ask(TASKS, { tasks: sheetText("tasks") });
  const { unfit: _, ...state } = (await desk.state()).contracts[0]!;
  expect(found).toEqual(state);
  expect((await ask(TASKS, {}))[0].says).toContain("no definition");
});

describe("the token", () => {
  const TOKEN = "made-up-token-0123456789";

  /** The remote over http, as git's own program serves it. It takes the token and nothing else. */
  function served(bot: BotRepository) {
    const program = join(
      Bun.spawnSync(["git", "--exec-path"]).stdout.toString().trim(),
      "git-http-backend",
    );
    bot.remote("config", "http.receivepack", "true");
    const asked: (string | null)[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const given = request.headers.get("authorization");
        // A port can have been another server's a moment ago, so only what is for this one counts.
        if (new URL(request.url).pathname.startsWith("/origin.git")) {
          asked.push(given ?? `none: ${request.method} ${request.url}`);
        }
        if (given !== `Basic ${btoa(`x-access-token:${TOKEN}`)}`) {
          return new Response("no", { status: 401, headers: { "www-authenticate": "Basic" } });
        }
        const { pathname, search } = new URL(request.url);
        const child = Bun.spawn([program], {
          env: {
            PATH: process.env.PATH ?? "",
            GIT_PROJECT_ROOT: bot.dir,
            GIT_HTTP_EXPORT_ALL: "1",
            PATH_INFO: pathname,
            QUERY_STRING: search.slice(1),
            REQUEST_METHOD: request.method,
            REMOTE_USER: "sam",
            CONTENT_TYPE: request.headers.get("content-type") ?? "",
            HTTP_CONTENT_ENCODING: request.headers.get("content-encoding") ?? "",
            HTTP_GIT_PROTOCOL: request.headers.get("git-protocol") ?? "",
          },
          stdin: Buffer.from(await request.arrayBuffer()),
          stdout: "pipe",
          stderr: "ignore",
        });
        const out = Buffer.from(await new Response(child.stdout).arrayBuffer());
        const cut = out.indexOf("\r\n\r\n");
        const headers = new Headers();
        let status = 200;
        for (const line of out.subarray(0, cut).toString().split("\r\n")) {
          const [name = "", value = ""] = line.split(/: (.*)/s);
          if (name === "Status") status = Number.parseInt(value, 10);
          else headers.set(name, value);
        }
        return new Response(out.subarray(cut + 4), { status, headers });
      },
    });
    cleanUp(() => server.stop(true));
    return { url: `http://127.0.0.1:${server.port}/origin.git`, asked };
  }

  test("is read from its file at each use, goes to the remote alone, and is in nothing that is said", async () => {
    const bot = new BotRepository({ [HUT]: hut() });
    const { url, asked } = served(bot);
    const file = join(tempDir(), "token");
    writeFileSync(file, `${TOKEN}\n`, { mode: 0o600 });
    const config = testConfig({ DESK_LOG_LEVEL: "trace" });
    config.records = { ...config.records, remote: url, tokenFile: file };
    const logged: string[] = [];
    const desk = await TestDesk.start(config, undefined, {
      logTo: { write: (line) => void logged.push(line) },
    });
    const { records } = desk.app;
    await records.sync();
    expect(records.state()).toMatchObject({ on: true, problem: null });
    await desk.person("POST", "/api/records/done", { sheet: "tasks", id: "call-the-hut" });
    await records.sync();
    expect(fileAt(bot, HUT_DONE)).toContain("done");
    expect(asked.filter((given) => !given?.startsWith("Basic "))).toEqual([]);

    // Another one in the file counts at once, and what is wrong with each is said without it.
    const wrong = async (text: string, mode: number, why: string) => {
      writeFileSync(file, text);
      (await import("node:fs")).chmodSync(file, mode);
      await records.sync();
      expect(records.state().problem).toContain(why);
    };
    await wrong("another-token-987654", 0o600, "does not take the token");
    await wrong(TOKEN, 0o644, "Other users of this host can open");
    await wrong(`${TOKEN} and more`, 0o600, "must hold one token and nothing else");
    (await import("node:fs")).rmSync(file);
    await records.sync();
    expect(records.state().problem).toContain("cannot be read (ENOENT)");
    writeFileSync(file, TOKEN, { mode: 0o600 });
    await records.sync();
    expect(records.state().problem).toBeNull();

    const secrets = [TOKEN, btoa(`x-access-token:${TOKEN}`), "another-token-987654"];
    const said = [
      logged.join("\n"),
      (await desk.person("GET", "/api/me")).body,
      (await desk.person("GET", "/api/open?needs=you")).body,
      (await desk.bot("GET", "/api/bot/health")).body,
      readFileSync(join(config.dataDir, "records.git/config"), "utf8"),
    ];
    for (const secret of secrets) for (const text of said) expect(text).not.toContain(secret);
    // The address can name a private repository, so it is in none of it either.
    for (const text of said.slice(0, 4)) expect(text).not.toContain("origin.git");
  }, 30_000);
});
