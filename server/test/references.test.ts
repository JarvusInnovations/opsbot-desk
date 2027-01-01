import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Card, Message, MessagePage, OpenCards, Reference } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { itemAt, nameOf } from "../src/references/address.ts";
import { PER_MINUTE, pace } from "../src/references/follow.ts";
import { checksOf, reviewOf, statusOf, together } from "../src/references/github.ts";
import { itemsIn } from "../src/references/mentions.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { TOKEN, testGitHub } from "./fake-github.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

const PR = "https://github.com/example/trail/pull/12";
const ISSUE = "https://github.com/example/trail/issues/7";
const MINUTE = 60_000;

const referencesOn = (message: Pick<Message, "cards">) =>
  message.cards.filter((card): card is Extract<Card, { kind: "reference" }> => {
    return card.kind === "reference";
  });

/** A Desk that reads a stand-in for GitHub, and whose time moves only when it is told to. */
async function following(env: Record<string, string> = {}) {
  let now = Date.parse("2026-01-05T12:00:00Z");
  const github = testGitHub();
  github.reset = now + 60 * MINUTE;
  const lines: string[] = [];
  const config = testConfig({
    DESK_GITHUB_TOKEN: TOKEN,
    DESK_REPO_TAGS: "example/trail=TRAIL",
    DESK_LOG_LEVEL: "trace",
    ...env,
  });
  const desk = await TestDesk.start(config, () => new Date(now), {
    githubApi: github.api,
    logTo: { write: (line) => void lines.push(line) },
  });
  const { store, references } = desk.app;
  return {
    desk,
    store,
    github,
    config,
    /** What the server logged. */
    lines,
    references,
    /** Waits until everything that is due was read. */
    look: () => references.look(),
    /** The same after some minutes. */
    async pass(minutes: number) {
      now += minutes * MINUTE;
      await references.look();
    },
    of: async (thread: string) => {
      const reply = await desk.person("GET", `/api/threads/${thread}/references`);
      return (reply.json() as { references: Reference[] }).references;
    },
    open: async (thread: string) =>
      (await desk.person("GET", `/api/threads/${thread}/open`)).json() as OpenCards,
    types: (from: number) => store.changesAfter(from)?.map((change) => change.type),
  };
}

describe("an address", () => {
  test.each([
    [PR, "example/trail PR#12"],
    [ISSUE, "example/trail#7"],
    ["http://www.github.com/example/trail/pull/12/", "example/trail PR#12"],
    [`${PR}#issuecomment-99`, "example/trail PR#12"],
    [`${PR}#discussion_r44`, "example/trail PR#12"],
    [`${PR}/files?w=1#diff-1`, "example/trail PR#12"],
    [`${ISSUE}#issuecomment-1`, "example/trail#7"],
    ["https://GitHub.com/example/a.b_c-d/issues/1", "example/a.b_c-d#1"],
  ])("names an item: %s", (address, name) => {
    const item = itemAt(address);
    expect(item && nameOf(item)).toBe(name);
  });

  test.each([
    "https://github.com/example/trail",
    "https://github.com/example/trail/pulls",
    "https://github.com/example/trail/pull/new",
    "https://github.com/example/trail/pull/012",
    "https://github.com/example/trail/pull/12x",
    "https://github.com/example/trail/tree/main/pull/12",
    "https://github.com.example.com/example/trail/pull/12",
    "https://example.com/example/trail/pull/12",
    "https://github.com@example.com/example/trail/pull/12",
    "https://someone@github.com/example/trail/pull/12",
    "https://github.com:8443/example/trail/pull/12",
    "https://api.github.com/example/trail/pull/12",
    "github.com/example/trail/pull/12",
  ])("names none: %s", (address) => {
    expect(itemAt(address)).toBeNull();
  });

  test("is found in words, in a link and in a list, once, and never in code", () => {
    const text = [
      `See ${PR}, and [the plan](${ISSUE}#issuecomment-3).`,
      `- again ${PR}#discussion_r1`,
      "- `https://github.com/example/trail/pull/1`",
      "```",
      "https://github.com/example/trail/pull/2",
      "```",
      "",
      "    https://github.com/example/trail/pull/3",
      "",
      "<https://github.com/example/site/pull/4>",
    ].join("\n");
    expect(itemsIn(text).map((item) => nameOf(item))).toEqual([
      "example/trail PR#12",
      "example/trail#7",
      "example/site PR#4",
    ]);
  });
});

describe("how an item stands", () => {
  test("its checks are passing only when all of them are known", () => {
    const run = (status: string, conclusion: string | null = null) => ({ status, conclusion });
    const runs = (...all: ReturnType<typeof run>[]) => ({
      total_count: all.length,
      check_runs: all,
    });
    expect(checksOf(runs())).toBe("none");
    expect(checksOf(runs(run("completed", "success"), run("completed", "skipped")))).toBe(
      "passing",
    );
    expect(checksOf(runs(run("in_progress"), run("completed", "timed_out")))).toBe("failing");
    expect(checksOf(runs(run("queued"), run("completed", "success")))).toBe("pending");
    expect(checksOf({ total_count: 101, check_runs: [run("completed", "success")] })).toBe(
      "unclear",
    );
    expect(statusOf({ total_count: 0, state: "pending" })).toBe("none");
    expect(statusOf({ total_count: 2, state: "error" })).toBe("failing");
    expect(together(["none", "none"])).toBeNull();
    expect(together(["passing", "none"])).toBe("passing");
    expect(together(["passing", "unclear"])).toBeNull();
    expect(together(["unclear", "failing"])).toBe("failing");
  });

  test("its review is the latest word of each reviewer", () => {
    const say = (id: number, state: string) => ({ user: { id }, state });
    expect(reviewOf([])).toBeNull();
    expect(reviewOf([say(1, "APPROVED"), say(1, "COMMENTED")])).toBe("approved");
    expect(reviewOf([say(1, "CHANGES_REQUESTED"), say(2, "APPROVED")])).toBe("changes_requested");
    expect(reviewOf([say(1, "CHANGES_REQUESTED"), say(1, "APPROVED")])).toBe("approved");
    expect(reviewOf([say(1, "APPROVED"), say(1, "DISMISSED")])).toBeNull();
  });

  test("every state GitHub has is one of the Desk's", async () => {
    const { desk, github, look, of } = await following();
    const { pulls, issues } = github;
    pulls.set("example/trail#1", {
      title: "Open",
      runs: [{ status: "completed", conclusion: "success" }],
      reviews: [{ user: { id: 1 }, state: "APPROVED" }],
    });
    pulls.set("example/trail#2", { title: "Draft", draft: true, statuses: "failure" });
    pulls.set("example/trail#3", { title: "Merged", state: "closed", merged: true });
    pulls.set("example/trail#4", { title: "Closed", state: "closed" });
    pulls.set("example/trail#5", { title: "Awaited", awaited: true, statuses: "pending" });
    issues.set("example/trail#6", { title: "Issue" });
    issues.set("example/trail#7", { title: "Done", state: "closed", state_reason: "completed" });
    issues.set("example/trail#8", { title: "No", state: "closed", state_reason: "not_planned" });
    issues.set("example/trail#9", { title: "Twice", state: "closed", state_reason: "duplicate" });
    const at = (kind: string, n: number) => `https://github.com/example/trail/${kind}/${n}`;
    const words = [
      ...[1, 2, 3, 4, 5].map((n) => at("pull", n)),
      // The last one is a pull request, whatever its address says, and the one before is not there.
      ...[6, 7, 8, 9, 10].map((n) => at("issues", n)),
    ];
    pulls.set("example/site#1", { title: "Behind an issue's address" });
    const said = await desk.say([...words, "https://github.com/example/site/issues/1"].join("\n"));
    await look();
    const found = await of(said.thread);
    expect(
      Object.fromEntries(
        found.map(({ repo, number, type, state, checks, review }) => [
          `${repo}#${number}`,
          [type, state, checks, review].filter(Boolean).join(" "),
        ]),
      ),
    ).toEqual({
      "example/trail#1": "pr open passing approved",
      "example/trail#2": "pr draft failing",
      "example/trail#3": "pr merged",
      "example/trail#4": "pr closed",
      "example/trail#5": "pr open pending waiting",
      "example/trail#6": "issue open",
      "example/trail#7": "issue done",
      "example/trail#8": "issue not_planned",
      "example/trail#9": "issue not_planned",
      "example/trail#10": "issue unknown",
      "example/site#1": "pr open",
    });
    expect(found.find(({ number }) => number === 3)).toMatchObject({
      title: "Merged",
      tag: "TRAIL",
      opened_at: "2026-01-02T08:00:00Z",
    });
  });

  test("checks that may not be read are not called passing", async () => {
    const { desk, github, look, of } = await following();
    github.closed = /check-runs$/;
    github.pulls.set("example/trail#12", { title: "Night colors", statuses: "success" });
    const said = await desk.say(PR);
    await look();
    expect(await of(said.thread)).toMatchObject([{ state: "open", checks: null }]);
  });
});

describe("a card", () => {
  test("stands under the first message that names the item, and nowhere else in the thread", async () => {
    const { desk, store } = await following();
    const first = await desk.say(`Look at ${PR}`);
    expect(referencesOn(first)).toHaveLength(1);
    expect(first.references).toMatchObject([{ repo: "example/trail", number: 12, tag: "TRAIL" }]);
    const second = (
      await desk.post(first, { text: `I read ${PR}#issuecomment-1 and ${ISSUE}` })
    ).json() as Message;
    expect(second.references.map(({ number }) => number)).toEqual([12, 7]);
    expect(referencesOn(second).map(({ reference }) => reference.number)).toEqual([7]);
    // Another thread has its own card, of the same item.
    const other = await desk.say(PR);
    expect(referencesOn(other)[0]?.reference.id).toBe(first.references[0]?.id ?? "");
    expect(store.message(first.thread, first.id).cards).toHaveLength(1);
  });

  test("waits for the answer, and a step makes none", async () => {
    const { desk } = await following();
    const asked = await desk.say("Is it ready?");
    const step = (await desk.post(asked, { step: `Reading ${PR}` })).json() as Message;
    expect(step.references).toEqual([]);
    const answer = (await desk.post(asked, { text: `Yes: ${PR}` })).json() as Message;
    expect(referencesOn(answer)).toHaveLength(1);
  });

  test("of a pull request the bot posts is the same one, with its words until more is known", async () => {
    const { desk, github } = await following({ DESK_GITHUB_TOKEN: "" });
    const asked = await desk.say("Show me");
    const card = { kind: "pr", title: "Night colors", url: PR, number: 12, line: "Ready" };
    const posted = (
      await desk.post(asked, { text: `Here: ${PR}`, cards: [card] })
    ).json() as Message;
    expect(posted.cards).toMatchObject([
      {
        kind: "reference",
        reference: { number: 12, state: "unknown", title: null },
        said: { title: "Night colors", line: "Ready" },
      },
    ]);
    const elsewhere = { ...card, url: "https://example.com/pr/12" };
    expect((await desk.post(asked, { cards: [elsewhere] })).json().cards).toMatchObject([
      { kind: "link", title: "Night colors #12", url: elsewhere.url, line: "Ready" },
    ]);
    expect(github.asked).toEqual([]);
  });

  test("is made for 20 items of one message at most", async () => {
    const { desk } = await following({ DESK_GITHUB_TOKEN: "" });
    const all = Array.from({ length: 30 }, (_, i) => PR.replace("12", String(i + 1)));
    const said = await desk.say(all.join(" "));
    expect(said.references).toHaveLength(20);
    expect(said.cards).toHaveLength(20);
  });

  test("is open while its item is, and a thread lists each item once", async () => {
    const { desk, github, look, pass, open } = await following();
    github.pulls.set("example/trail#12", { title: "Night colors" });
    const said = await desk.say(`${PR} ${ISSUE}`);
    await desk.post(said, { cards: [{ kind: "pr", title: "Night colors", url: PR }] });
    await look();
    // The issue is not there, so nobody knows whether it is open.
    expect(await open(said.thread)).toMatchObject({
      count: 1,
      open: { reference: [{ message: said.id, card: { reference: { number: 12 } } }] },
    });
    github.pulls.set("example/trail#12", { title: "Night colors", merged: true, state: "closed" });
    await pass(1);
    expect((await open(said.thread)).count).toBe(0);
  });
});

describe("without a token", () => {
  test("nothing is asked, references are kept, and a later start with one reads them", async () => {
    const github = testGitHub();
    github.pulls.set("example/trail#12", { title: "Night colors" });
    const config = testConfig();
    const before = await TestDesk.start(config, undefined, { githubApi: github.api });
    const said = await before.say(PR);
    await before.app.references.look();
    expect(said.references).toMatchObject([{ state: "unknown", title: null, tag: null }]);
    expect((await before.bot("GET", "/api/bot/health")).json().github).toEqual({
      reading: false,
      problem: null,
    });
    await before.app.close();
    expect(github.asked).toEqual([]);

    const withToken = { ...config, github: { ...config.github, token: TOKEN } };
    const after = await TestDesk.start(withToken, undefined, { githubApi: github.api });
    await after.app.references.look();
    expect(after.app.store.references.ofThread(said.thread)).toMatchObject([
      { state: "open", title: "Night colors" },
    ]);
  });
});

describe("asking again", () => {
  test("slows down when nothing comes of it, and costs nothing while nothing changed", async () => {
    expect([0, 14, 15, 23 * 60, 24 * 60, 99_999].map((m) => pace(m * MINUTE) / MINUTE)).toEqual([
      1, 1, 5, 5, 30, 30,
    ]);
    const { desk, github, look, pass } = await following();
    github.issues.set("example/trail#7", { title: "The legend" });
    await desk.say(ISSUE);
    await look();
    expect(github.lately()).toEqual(["200 /repos/example/trail/issues/7"]);
    const left = github.remaining;
    let asked = 0;
    for (let minute = 0; minute < 60; minute++) {
      await pass(1);
      const now = github.lately();
      asked += now.length;
      expect(now.every((line) => line.startsWith("304"))).toBe(true);
    }
    // Fifteen in the first quarter of an hour, then one every five minutes.
    expect(asked).toBe(24);
    expect(github.remaining).toBe(left);
    // A change makes it quick again.
    github.issues.set("example/trail#7", { title: "The legend covers the trail" });
    await pass(5);
    expect(github.lately()).toHaveLength(1);
    await pass(1);
    expect(github.lately()).toHaveLength(1);
  });

  test("is one question for an item, however many threads name it", async () => {
    const { desk, github, look, pass, store, types } = await following();
    github.pulls.set("example/trail#12", { title: "Night colors" });
    const [one, two] = [
      await desk.say(PR),
      await desk.say(
        `And ${PR.toUpperCase().replace("HTTPS://GITHUB.COM", "https://github.com").replace("PULL", "pull")}`,
      ),
    ];
    await look();
    expect(github.lately()).toHaveLength(4);
    const from = store.latestCursor();
    github.pulls.set("example/trail#12", { title: "Night colors", draft: true });
    await pass(1);
    expect(github.lately().filter((line) => line.startsWith("200"))).toHaveLength(1);
    expect(types(from)).toEqual(["reference.changed", "reference.changed"]);
    expect(
      store
        .changesAfter(from)
        ?.map(({ subjects }) => subjects.thread)
        .toSorted(),
    ).toEqual([one.thread, two.thread].toSorted());
  });

  test("a change is no news: nothing is unread, moved, pushed or given to the loop", async () => {
    const { desk, github, look, pass, store } = await following();
    github.pulls.set("example/trail#12", { title: "Night colors" });
    const said = await desk.say(PR);
    await desk.say("A later chat");
    await look();
    const wakes = await desk.wakeLines();
    github.pulls.set("example/trail#12", { title: "Night colors", merged: true, state: "closed" });
    await pass(1);
    const { threads, unread } = store.threads(PERSON);
    expect(unread).toBe(0);
    expect(threads[0]?.title).toBe("A later chat");
    expect(store.references.ofThread(said.thread)).toMatchObject([{ state: "merged" }]);
    expect(desk.pushed).toEqual([]);
    expect(await desk.wakeLines()).toEqual(wakes);
  });

  test("what ended is left alone until it is named again or its thread is opened", async () => {
    const { desk, github, look, pass, of } = await following();
    github.pulls.set("example/trail#12", { title: "Night colors", state: "closed" });
    github.pulls.set("example/trail#13", { title: "Merged", state: "closed", merged: true });
    const said = await desk.say(`${PR} ${PR.replace("12", "13")}`);
    await look();
    expect(github.lately()).toHaveLength(2);
    await pass(24 * 60);
    expect(github.lately()).toEqual([]);

    github.pulls.set("example/trail#12", { title: "Night colors" });
    const openIt = async () => {
      await desk.person("GET", `/api/threads/${said.thread}/messages`);
      await look();
    };
    // The bot reading the thread is not the person opening it.
    await desk.bot("GET", `/api/threads/${said.thread}/messages`);
    await look();
    expect(github.lately()).toEqual([]);
    await openIt();
    // What was merged stays merged.
    expect(github.lately().every((line) => !line.includes("13"))).toBe(true);
    expect((await of(said.thread)).map(({ state }) => state).toSorted()).toEqual([
      "merged",
      "open",
    ]);

    github.pulls.set("example/trail#12", { title: "Night colors", state: "closed" });
    await pass(1);
    github.lately();
    for (let i = 0; i < 5; i++) await openIt();
    expect(github.lately()).toEqual([]);
    await desk.say(`Is ${PR} open again?`, said.thread);
    await look();
    // Not twice in one minute.
    expect(github.lately()).toEqual([]);
    await pass(1);
    expect(github.lately()).toHaveLength(1);
  });

  test("an item that is gone loses its state and keeps its title", async () => {
    const { desk, github, look, pass, of } = await following();
    github.issues.set("example/trail#7", { title: "The legend" });
    const said = await desk.say(ISSUE);
    await look();
    github.issues.clear();
    await pass(1);
    expect(await of(said.thread)).toMatchObject([{ state: "unknown", title: "The legend" }]);
    github.lately();
    await pass(60);
    expect(github.lately()).toEqual([]);
  });

  test("follows a repository that was renamed, and never to another host", async () => {
    const { desk, github, look, pass, of } = await following();
    const elsewhere = testGitHub();
    github.moved.set("example/old", "example/trail");
    github.moved.set("example/trap", `${elsewhere.api}/repos/example/trail/issues/7`);
    for (const host of [github, elsewhere]) {
      host.issues.set("example/trail#7", { title: "The legend" });
    }
    const said = await desk.say(
      `${ISSUE.replace("trail", "old")} ${ISSUE.replace("trail", "trap")}`,
    );
    await look();
    expect((await of(said.thread)).map(({ repo, state }) => `${repo} ${state}`).toSorted()).toEqual(
      ["example/old open", "example/trap unknown"],
    );
    expect(elsewhere.asked).toEqual([]);
    github.lately();
    await pass(1);
    expect(github.lately()).toEqual(["304 /repos/example/trail/issues/7"]);
  });
});

describe("GitHub's limits", () => {
  const many = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ISSUE.replace("7", String(from + i)));

  test(`no more than ${PER_MINUTE} requests go out in a minute, and none is forgotten`, async () => {
    const { desk, github, look, pass, store } = await following();
    for (let n = 1; n <= 80; n++) github.issues.set(`example/trail#${n}`, { title: `No. ${n}` });
    const threads = [];
    for (let i = 0; i < 4; i++)
      threads.push((await desk.say(many(1 + 20 * i, 20).join(" "))).thread);
    await look();
    const first = github.lately().length;
    expect(first).toBeGreaterThan(40);
    expect(first).toBeLessThanOrEqual(PER_MINUTE);
    await pass(1.01);
    expect(github.lately().length).toBeLessThanOrEqual(PER_MINUTE);
    const states = threads.flatMap((thread) => store.references.ofThread(thread));
    expect(states).toHaveLength(80);
    expect(states.every(({ state }) => state === "open")).toBe(true);
  });

  test("stops until it starts over when little is left", async () => {
    const { desk, github, look, pass } = await following();
    github.issues.set("example/trail#7", { title: "The legend" });
    github.remaining = 500;
    await desk.say(ISSUE);
    await look();
    expect(github.lately()).toHaveLength(1);
    await pass(59);
    expect(github.lately()).toEqual([]);
    github.remaining = 5000;
    await pass(1);
    expect(github.lately()).toHaveLength(1);
  });

  test("waits as long as it is told to, and longer each time when it is not", async () => {
    const { desk, github, look, pass, of, references } = await following();
    github.issues.set("example/trail#7", { title: "The legend" });
    const slow = { "retry-after": "300" };
    github.refusals.push(
      new Response("{}", { status: 403, headers: slow }),
      new Response('{"message":"You have exceeded a secondary rate limit"}', { status: 403 }),
      new Response("", { status: 502 }),
    );
    const said = await desk.say(ISSUE);
    await look();
    expect(references.state().problem).toBe("GitHub said to wait.");
    await pass(4.9);
    expect(github.lately()).toHaveLength(1);
    await pass(0.2);
    expect(github.lately()).toHaveLength(1);
    // The second failure in a row: two minutes. The third: four.
    await pass(1.9);
    expect(github.lately()).toEqual([]);
    await pass(0.2);
    expect(github.lately()).toHaveLength(1);
    await pass(3.9);
    expect(github.lately()).toEqual([]);
    await pass(0.2);
    expect(github.lately()).toHaveLength(1);
    expect(references.state().problem).toBeNull();
    // None of it was taken for an answer about the item.
    expect(await of(said.thread)).toMatchObject([{ state: "open", rev: 2 }]);
  });
});

test("the token goes to GitHub and nowhere else", async () => {
  const it = await following();
  const { desk, github, look, pass, lines, references, config } = it;
  const answers: string[] = [];
  const ask = async (who: "person" | "bot", path: string) => {
    const reply = await desk[who]("GET", path);
    answers.push(reply.body + JSON.stringify(reply.headers));
  };
  github.pulls.set("example/trail#12", { title: "Night colors" });
  // GitHub itself could say it back, and a refusal is where an error would hold it.
  github.refusals.push(new Response(`{"message":"Bad credentials: ${TOKEN}"}`, { status: 401 }));
  const said = await desk.say(`${PR} ${ISSUE}`);
  await look();
  expect(references.state()).toEqual({ reading: true, problem: "GitHub does not take the token." });
  await ask("bot", "/api/bot/health");
  await pass(31);
  github.refusals.push(new Response(TOKEN, { status: 200 }), new Response(TOKEN, { status: 500 }));
  await pass(31);
  for (const path of [
    "/api/me",
    "/api/threads",
    `/api/threads/${said.thread}/messages`,
    `/api/threads/${said.thread}/references`,
    `/api/threads/${said.thread}/open`,
    "/api/threads/nonsense/references",
    "/api/live",
  ]) {
    await ask("person", path);
  }
  await ask("bot", "/api/bot/health");
  expect(github.asked.length).toBeGreaterThan(3);
  expect(github.asked.every(({ authorization }) => authorization === `Bearer ${TOKEN}`)).toBe(true);
  expect(lines.some((line) => line.includes("github: GitHub does not take the token."))).toBe(true);
  const db = new Database(join(config.dataDir, DB_FILE), { readonly: true });
  const kept = JSON.stringify(db.query("SELECT * FROM item_references").all());
  db.close();
  for (const text of [...answers, ...lines, kept]) expect(text).not.toContain(TOKEN);
});

test("the person alone reads how items stand", async () => {
  const { desk } = await following();
  const said = await desk.say(PR);
  const path = `/api/threads/${said.thread}/references`;
  expect((await desk.bot("GET", path)).statusCode).toBe(403);
});

test("a backup holds the references, and a restore brings them back", async () => {
  const { desk, github, look, config } = await following();
  github.pulls.set("example/trail#12", { title: "Night colors" });
  const said = await desk.say(PR);
  await look();
  const { path } = await makeBackup(config.dataDir, tempDir());
  const to = join(tempDir(), "data");
  await restoreBackup(path, to);
  const restored = new Store(to, { tags: config.github.tags });
  try {
    expect(restored.message(said.thread, said.id)).toEqual(
      desk.app.store.message(said.thread, said.id),
    );
    expect(restored.integrityProblems()).toEqual([]);
  } finally {
    restored.close();
  }
});

test("a store from before moves up: its messages, its pull request cards and its questions", () => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  const before = MIGRATIONS.slice(0, 7);
  for (const sql of before) old.run(sql);
  old.run(`PRAGMA user_version = ${before.length}`);
  const thread = "a".repeat(20);
  const at = (minute: number) => `2026-01-05T12:0${minute}:00.000Z`;
  old.run("INSERT INTO threads VALUES (?, 'Old', ?, ?, 1)", [thread, at(0), at(0)]);
  const ids = ["b", "c", "d", "e"].map((letter) => letter.repeat(20));
  const question = (text: string) => ({
    kind: "question",
    text,
    options: [{ label: "A", detail: "The first" }, { label: "B" }],
    recommended: 1,
  });
  const cards: object[][] = [
    [],
    [{ kind: "pr", title: "Night colors", url: PR, number: 12 }, question("Answered since?")],
    [],
    [question("Still open?")],
  ];
  ids.forEach((id, i) => {
    old.run(
      "INSERT INTO messages (id, thread_id, author, text, created_at, landed) VALUES (?, ?, ?, ?, ?, ?)",
      [id, thread, i % 2 ? "bot" : "person", `See ${ISSUE}`, at(i), i + 1],
    );
    cards[i]?.forEach((card, position) => {
      old.run("INSERT INTO cards VALUES (?, ?, ?, ?, ?)", [
        `${i}${position}`.padEnd(20, "0"),
        id,
        position,
        (card as { kind: string }).kind,
        JSON.stringify(card),
      ]);
    });
  });
  old.close();
  for (const _ of ["the first start", "the next one"]) {
    const store = new Store(dir);
    try {
      const { messages } = store.messages(thread) as MessagePage;
      expect(messages.map((message) => message.cards.map((card) => card.kind))).toEqual([
        ["reference"],
        ["reference", "ask"],
        [],
        ["ask"],
      ]);
      expect(messages[1]?.cards[1]).toMatchObject({
        ask: {
          text: "Answered since?",
          options: [{ label: "A", leads: "The first" }, { label: "B" }],
          recommended: 2,
          asked_at: at(1),
          answer: { at: at(2), chosen: [], in_message: ids[2] },
        },
      });
      expect(store.openCards(thread)).toMatchObject({ count: 1, open: { ask: [{}] } });
      // Answered in a message, which the bot has read, so it is not reported.
      expect(store.answeredAsks(at(0))).toEqual([]);
      expect(store.references.due(new Date())?.number).toBeNumber();
      expect(store.integrityProblems()).toEqual([]);
    } finally {
      store.close();
    }
  }
});
