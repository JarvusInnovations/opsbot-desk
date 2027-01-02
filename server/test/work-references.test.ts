import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type BotWork, LIMITS, type OpenCards, type Reference } from "../src/api.ts";
import { AFTER_MS } from "../src/references/branches.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { type FakePull, TOKEN, testGitHub } from "./fake-github.ts";
import { TestDesk, tempDir, testConfig } from "./helpers.ts";

/*
 * The pull requests and issues of a worker: from its report, from its branch, and by hand. None of
 * them needs a message, and none does more than make a card.
 */

const REPO = "example/trail";
const at = (number: number, kind = "pull", repo = REPO) =>
  `https://github.com/${repo}/${kind}/${number}`;
const MINUTE = 60_000;
const ON = { repo: REPO, branch: "feat/night-colors" };

/** A Desk with a token for one owner, a thread, and a time that moves only when it is told to. */
async function working({ token = true } = {}) {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const github = testGitHub();
  github.reset = now + 24 * 60 * MINUTE;
  const dir = tempDir();
  await Bun.write(join(dir, "token"), TOKEN);
  const config = testConfig(
    token ? { DESK_GITHUB_TOKEN_FILES: `example=${join(dir, "token")}` } : {},
  );
  const desk = await TestDesk.start(config, () => new Date(now), { githubApi: github.api });
  const { store, references, branches } = desk.app;
  const asked = await desk.say("Show the trail at night");
  const post = async (path: string, body: object) => {
    const reply = await desk.bot("POST", `/api/bot${path}`, body);
    return { status: reply.statusCode, ...(reply.json() as { work: BotWork | null }) };
  };
  const look = async () => {
    await branches.look();
    await references.look();
  };
  /** What the card of the worker shows, each in a few words. */
  const shown = () =>
    store
      .messages(asked.thread)
      .messages.flatMap(({ cards }) => cards)
      .flatMap((card) => (card.kind === "work" ? card.work.references : []))
      .map(({ repo, number, type, state }) => `${repo}#${number} ${type} ${state}`);
  return {
    desk,
    store,
    github,
    asked,
    post,
    look,
    shown,
    start: (body: object = {}) =>
      post(`/threads/${asked.thread}/work`, { label: "Builder", ref: "agent-1", ...body }),
    event: (body: object, ref = "agent-1") =>
      post("/work/event", { ref, at: new Date(now).toISOString(), ...body }),
    end: () => post("/work/end", { ref: "agent-1", state: "finished" }),
    pull: (number: number, pull: Partial<FakePull> = {}) =>
      github.pulls.set(`${REPO}#${number}`, { title: `Pull ${number}`, ...pull }),
    pass: async (minutes: number) => {
      now += minutes * MINUTE;
      await look();
    },
    ofThread: async () =>
      (
        (await desk.person("GET", `/api/threads/${asked.thread}/references`)).json() as {
          references: Reference[];
        }
      ).references,
    open: async () =>
      (await desk.person("GET", `/api/threads/${asked.thread}/open`)).json() as OpenCards,
    /** How often GitHub was asked for a branch since the last time. */
    lists: () => github.lately().filter((line) => line.endsWith("/pulls")).length,
  };
}

describe("from a report", () => {
  test("they are on the worker's card, followed, and of the thread, without any message", async () => {
    const { store, asked, start, event, pull, look, shown, ofThread, open, pass } = await working();
    pull(12);
    await start();
    const before = store.messages(asked.thread).messages.length;
    const from = store.latestCursor();
    await event({ seen: "reported", references: [at(12), at(7, "issues")] });
    expect(store.changesAfter(from)?.map(({ type }) => type)).toContain("work.changed");
    expect(shown()).toEqual([`${REPO}#12 pr unknown`, `${REPO}#7 issue unknown`]);
    await look();
    expect(shown()).toEqual([`${REPO}#12 pr open`, `${REPO}#7 issue unknown`]);
    expect((await ofThread()).map(({ number }) => number).toSorted()).toEqual([12, 7]);
    const { reference: rows = [], work } = (await open()).open;
    expect(work).toBeUndefined();
    expect(rows).toMatchObject([{ message: asked.id, card: { reference: { number: 12 } } }]);
    // How it stands changes for the thread, as for one that a message names.
    const then = store.latestCursor();
    pull(12, { state: "closed", merged: true });
    await pass(1);
    expect(shown()[0]).toBe(`${REPO}#12 pr merged`);
    expect(store.changesAfter(then)).toMatchObject([
      { type: "reference.changed", subjects: { thread: asked.thread } },
    ]);
    expect((await open()).count).toBe(0);
    expect(store.messages(asked.thread).messages).toHaveLength(before);
  });

  test("a report that comes twice, or after the end, adds each once", async () => {
    const { start, event, end, shown, store } = await working();
    await start();
    await event({ seen: "reported", references: [at(12)] });
    await end();
    const from = store.latestCursor();
    const again = await event({ seen: "ended", references: [at(12)] });
    expect(again).toMatchObject({ status: 200, work: null });
    expect(store.changesAfter(from)).toEqual([]);
    await event({ seen: "ended", references: [at(12), at(13)] });
    expect(shown()).toEqual([`${REPO}#12 pr unknown`, `${REPO}#13 pr unknown`]);
  });

  test("what came before the bot announced the worker is there when it does", async () => {
    const { start, event, pass, look, shown, pull } = await working();
    pull(14, { head: ON.branch });
    await event({ seen: "paused", references: [at(12)] });
    await pass(1);
    await event({ references: [at(13)], ...ON });
    await pass(1);
    await event({ seen: "reported", references: [at(12)] });
    const { work } = await start();
    expect(work).toMatchObject({ state: "finished", ...ON });
    expect(shown()).toEqual([`${REPO}#12 pr unknown`, `${REPO}#13 pr unknown`]);
    await look();
    expect(shown()).toHaveLength(3);
  });

  test("words of a worker that say nothing of how it stands leave that as it was", async () => {
    const { start, event, pass } = await working();
    await event({ seen: "paused", on: "Full test run", waits: ["b1"] });
    await pass(1);
    await event({ references: [at(13)] });
    expect((await start()).work).toMatchObject({ state: "waiting", waits_on: "Full test run" });
  });

  test.each([
    "http://github.com/example/trail/pull/1",
    "https://www.github.com/example/trail/pull/1",
    "https://github.com.example.com/example/trail/pull/1",
    "https://github.com@example.com/example/trail/pull/1",
    "https://example.com/example/trail/pull/1",
    "https://github.com/example/trail/pull/1/files",
    "https://github.com/example/trail/pull/1#issuecomment-1",
    "https://github.com/example/trail/pull/1?a=b",
    "https://github.com/example/trail/pull/0",
    "https://github.com/example/trail/pulls/1",
    "https://github.com/example/../pull/1",
    "https://github.com/example/trail/commit/1",
    "javascript:alert(1)",
    "example/trail#1",
  ])("the server refuses what is not a plain address: %s", async (address) => {
    const { start, event, shown } = await working();
    await start();
    expect((await event({ seen: "reported", references: [address] })).status).toBe(400);
    expect(shown()).toEqual([]);
  });

  test("a worker has ten at most, and the rest of a report is left out", async () => {
    const { start, event, post, shown } = await working();
    await start();
    const all = Array.from({ length: LIMITS.workReferences }, (_, i) => at(i + 1));
    expect((await event({ references: [...all, at(99)] })).status).toBe(400);
    await event({ references: all.slice(0, 8) });
    await event({ references: [at(50), at(51), at(52)] });
    expect(shown()).toHaveLength(LIMITS.workReferences);
    expect(shown().at(-1)).toBe(`${REPO}#51 pr unknown`);
    // By hand it is refused and said.
    const refused = await post("/work/link", { ref: "agent-1", references: [at(53)] });
    expect(refused).toMatchObject({ status: 400, error: "invalid" });
    await post("/work/unlink", { ref: "agent-1", references: [at(1)] });
    expect((await post("/work/link", { ref: "agent-1", references: [at(53)] })).status).toBe(200);
    expect(shown().at(-1)).toBe(`${REPO}#53 pr unknown`);
  });

  test("one of an owner without a token is kept and shown, and never asked for", async () => {
    const { start, event, look, shown, github } = await working();
    github.pulls.set("elsewhere/site#4", { title: "Theirs", head: "feat/x" });
    await start({ repo: "elsewhere/site", branch: "feat/x" });
    await event({ seen: "reported", references: [at(4, "pull", "elsewhere/site")] });
    await look();
    expect(shown()).toEqual(["elsewhere/site#4 pr unknown"]);
    expect(github.asked).toEqual([]);
  });
});

describe("with a message that names the same", () => {
  test("the thread has it once, and both cards stay", async () => {
    const { desk, asked, start, event, pull, look, ofThread, open, shown, store } = await working();
    pull(12);
    await start();
    await event({ seen: "reported", references: [at(12)] });
    const said = (await desk.post(asked, { text: `It is up: ${at(12)}` })).json();
    await look();
    expect(await ofThread()).toHaveLength(1);
    const { reference: rows = [] } = (await open()).open;
    // The row leads to the card of the message.
    expect(rows).toMatchObject([{ message: said.id, card: { id: said.cards[0].id } }]);
    expect(shown()).toEqual([`${REPO}#12 pr open`]);
    expect(store.message(asked.thread, said.id).cards).toMatchObject([{ kind: "reference" }]);
  });
});

describe("from a branch", () => {
  test("its pull request is found once, and then it is not looked for again", async () => {
    const { start, pull, look, pass, shown, lists } = await working();
    await start(ON);
    await look();
    expect(lists()).toBe(1);
    // Not before its time.
    await look();
    expect(lists()).toBe(0);
    pull(20, { head: ON.branch, fork: "someone/trail" });
    pull(21, { head: "feat/other" });
    await pass(1);
    expect(shown()).toEqual([]);
    pull(22, { head: ON.branch });
    await pass(1);
    expect(shown()).toEqual([`${REPO}#22 pr open`]);
    lists();
    pull(23, { head: ON.branch });
    await pass(5);
    await pass(60);
    expect(lists()).toBe(0);
    expect(shown()).toHaveLength(1);
  });

  test("it is looked at again when the worker ends, and for a short while after that", async () => {
    const { start, end, pull, look, pass, shown, lists } = await working();
    await start(ON);
    await look();
    await pass(200);
    lists();
    // By now it is asked for every five minutes.
    await pass(1);
    expect(lists()).toBe(0);
    await end();
    await look();
    expect(lists()).toBe(1);
    await pass(1);
    expect(lists()).toBe(1);
    await pass(AFTER_MS / MINUTE);
    pull(22, { head: ON.branch });
    await pass(5);
    expect(lists()).toBe(0);
    expect(shown()).toEqual([]);
  });

  test("one that was merged while the worker ran counts, and one from before or closed does not", async () => {
    const { start, pull, look, pass, shown } = await working();
    const over = { head: ON.branch, state: "closed" } as const;
    pull(30, { ...over, merged: true, merged_at: "2026-01-04T10:00:00Z" });
    pull(32, over);
    await start(ON);
    await look();
    expect(shown()).toEqual([]);
    pull(31, { ...over, merged: true, merged_at: "2026-01-05T12:00:30Z" });
    await pass(1);
    expect(shown()).toEqual([`${REPO}#31 pr merged`]);
  });

  test("the bot's word goes before the harness's, and the harness's later word before its first", async () => {
    const { start, event, post, store } = await working();
    const branch = () => store.openWork()[0]?.branch;
    await start();
    await event({ step: "Edit a.ts", repo: REPO, branch: "worktree-agent-1" });
    expect(branch()).toBe("worktree-agent-1");
    await event({ step: "Edit a.ts", ...ON });
    expect(branch()).toBe(ON.branch);
    await post("/work/link", { ref: "agent-1", repo: REPO, branch: "feat/said" });
    await event({ step: "Edit a.ts", ...ON });
    expect(branch()).toBe("feat/said");
  });

  test.each([
    { repo: REPO },
    { branch: "feat/x" },
    { repo: "example/..", branch: "feat/x" },
    { repo: "example/trail/pulls", branch: "feat/x" },
    { repo: REPO, branch: "feat x" },
    { repo: REPO, branch: "a..b" },
    { repo: REPO, branch: "--upload-pack=x" },
  ])("is refused when it is none: %j", async (on) => {
    const { start } = await working();
    expect((await start(on)).status).toBe(400);
  });

  test("a repository that cannot be read, or a limit, stops nothing else", async () => {
    const { start, github, look, pass, pull, shown, desk } = await working();
    await start(ON);
    github.refusals.push(
      new Response("{}", { status: 404 }),
      new Response("{}", { status: 403, headers: { "retry-after": "120" } }),
    );
    await look();
    expect(desk.app.references.state().problem).toBeNull();
    pull(22, { head: ON.branch });
    await pass(1);
    expect(desk.app.references.state().problem).toContain("GitHub said to wait.");
    await pass(1);
    expect(shown()).toEqual([]);
    await pass(2);
    expect(shown()).toEqual([`${REPO}#22 pr open`]);
  });
});

describe("by hand", () => {
  test("one is linked with the start or later, and one taken off stays off until it is linked", async () => {
    const { start, event, post, shown } = await working();
    const link = (what: string, number: number) =>
      post(`/work/${what}`, { ref: "agent-1", references: [at(number)] });
    await start({ references: [at(1)] });
    await link("link", 2);
    expect(shown()).toEqual([`${REPO}#1 pr unknown`, `${REPO}#2 pr unknown`]);
    const { work } = await link("unlink", 1);
    expect(work?.references).toMatchObject([{ number: 2 }]);
    await event({ seen: "reported", references: [at(1)] });
    expect(shown()).toEqual([`${REPO}#2 pr unknown`]);
    await link("link", 1);
    expect(shown()).toEqual([`${REPO}#2 pr unknown`, `${REPO}#1 pr unknown`]);
    expect((await post("/work/link", { ref: "agent-1" })).status).toBe(400);
    expect((await post("/work/link", { ref: "nobody", references: [at(1)] })).status).toBe(404);
  });

  test("all of it is linked or none", async () => {
    const { post, start, shown } = await working();
    await start();
    const refused = await post("/work/link", {
      ref: "agent-1",
      owed: ["a".repeat(20)],
      references: [at(1)],
    });
    expect(refused.status).toBe(404);
    expect(shown()).toEqual([]);
  });
});

test("without a token they are kept and shown, and nothing is asked", async () => {
  const { start, event, look, shown, github } = await working({ token: false });
  await start(ON);
  await event({ seen: "reported", references: [at(12)] });
  await look();
  expect(shown()).toEqual([`${REPO}#12 pr unknown`]);
  expect(github.asked).toEqual([]);
});

test("a store from the version before moves up in place", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.findIndex((sql) => sql.includes("CREATE TABLE work_references"));
  old.run("BEGIN");
  for (const sql of MIGRATIONS.slice(0, before)) old.run(sql);
  old.run(`PRAGMA user_version = ${before}`);
  const [thread, message] = ["a".repeat(20), "b".repeat(20)];
  const time = "2026-01-05T12:00:00.000Z";
  old.run(
    `INSERT INTO threads (id, title, created_at, updated_at, cursor) VALUES ('${thread}', 'Old', '${time}', '${time}', 1)`,
  );
  old.run(
    `INSERT INTO messages (id, thread_id, author, text, created_at) VALUES ('${message}', '${thread}', 'person', 'Kept', '${time}')`,
  );
  old.run(
    `INSERT INTO work (id, thread_id, message_id, label, ref, state, started_at, last_at)
     VALUES ('${"c".repeat(20)}', '${thread}', '${message}', 'Builder', 'agent-1', 'running', '${time}', '${time}')`,
  );
  old.run("COMMIT");
  old.close();
  const store = new Store(dir);
  try {
    expect(store.openWork()).toMatchObject([{ ref: "agent-1", references: [], branch: null }]);
    store.linkWork("agent-1", { references: [{ repo: REPO, number: 1, type: "pr" }] });
    expect(store.openWork()).toMatchObject([{ references: [{ number: 1 }] }]);
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
