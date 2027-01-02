import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card, Message, MessagePage, OpenCards, Reference } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import type { GitHubToken } from "../src/config.ts";
import { itemAt, nameOf } from "../src/references/address.ts";
import { PER_MINUTE, pace } from "../src/references/follow.ts";
import { checksOf, reviewOf, statusOf, together, workflowsOf } from "../src/references/github.ts";
import { itemsIn } from "../src/references/mentions.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { type FakePull, SHA, TOKEN, testGitHub } from "./fake-github.ts";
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
    const run = (status: string, conclusion: string | null = null) => ({
      name: "Build",
      status,
      conclusion,
    });
    const word = (...all: ReturnType<typeof run>[]) =>
      checksOf({ total_count: all.length, check_runs: all }).part;
    expect(word()).toBe("none");
    expect(word(run("completed", "success"), run("completed", "skipped"))).toBe("passing");
    expect(word(run("in_progress"), run("completed", "timed_out"))).toBe("failing");
    expect(word(run("queued"), run("completed", "success"))).toBe("pending");
    expect(checksOf({ total_count: 101, check_runs: [run("completed", "success")] }).part).toBe(
      "unclear",
    );
    expect(statusOf({ total_count: 0, state: "pending", statuses: [] }).part).toBe("none");
    expect(statusOf({ total_count: 2, state: "error", statuses: [] }).part).toBe("failing");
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
    github.closed = /(check-runs|actions\/runs)$/;
    github.pulls.set("example/trail#12", { title: "Night colors", statuses: "success" });
    const said = await desk.say(PR);
    await look();
    expect(await of(said.thread)).toMatchObject([{ state: "open", checks: null }]);
  });
});

/** One workflow run of a commit, as GitHub gives it. */
const flow = (change: object = {}) => ({
  name: "Tests",
  workflow_id: 1,
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  created_at: "2026-01-05T11:00:00Z",
  html_url: "https://github.com/example/trail/actions/runs/1",
  ...change,
});
const flows = (...all: object[]) =>
  workflowsOf({ total_count: all.length, workflow_runs: all.map(flow) });

describe("workflow runs in the place of check runs", () => {
  test.each([
    ["completed", "success", "passing", "passed"],
    ["completed", "neutral", "none", "skipped"],
    ["completed", "skipped", "none", "skipped"],
    ["completed", "failure", "failing", "failed"],
    ["completed", "timed_out", "failing", "failed"],
    ["completed", "startup_failure", "failing", "failed"],
    ["completed", "stale", "failing", "failed"],
    ["completed", "something new", "failing", "failed"],
    ["completed", null, "failing", "failed"],
    ["completed", "cancelled", "failing", "cancelled"],
    ["completed", "action_required", "pending", "queued"],
    ["in_progress", null, "pending", "running"],
    ["queued", null, "pending", "queued"],
    ["requested", null, "pending", "queued"],
    ["waiting", null, "pending", "queued"],
    ["pending", null, "pending", "queued"],
    [null, null, "pending", "queued"],
  ])("%s %s is %s", (status, conclusion, part, state) => {
    expect(flows({ status, conclusion })).toMatchObject({ part, list: [{ state }] });
  });

  test("count once for each workflow: the latest run, by its latest attempt", () => {
    const failed = { conclusion: "failure" };
    const later = { created_at: "2026-01-05T11:30:00Z" };
    expect(flows(later, failed).part).toBe("passing");
    expect(flows(failed, later).part).toBe("passing");
    expect(flows({ ...failed, ...later }, {}).part).toBe("failing");
    // The same start, and more attempts.
    expect(flows(failed, { run_attempt: 2 }).part).toBe("passing");
    // The older run was started again after the newer one.
    const again = { ...failed, run_attempt: 2, run_started_at: "2026-01-05T11:45:00Z" };
    expect(flows(later, again)).toMatchObject({ part: "failing", count: 1 });
    // Skipped runs take nothing from one that passed.
    expect(flows({}, { workflow_id: 2, conclusion: "skipped" }).part).toBe("passing");
    expect(flows().part).toBe("none");
  });

  test("count for each event, as their check runs do, and are then told apart", () => {
    const both = flows({ event: "push", conclusion: "failure" }, {}, { workflow_id: 2, name: "B" });
    expect(both.part).toBe("failing");
    expect(both.list.map(({ name }) => name)).toEqual([
      "Tests (push)",
      "Tests (pull_request)",
      "B",
    ]);
  });

  test("are not called passing when there are more of them than were read", () => {
    expect(workflowsOf({ total_count: 101, workflow_runs: [flow()] }).part).toBe("unclear");
  });

  /** A Desk whose token may not read check runs, with one pull request. */
  async function refused(pull: Partial<FakePull> = {}) {
    const it = await following();
    it.github.forbidden = /check-runs$/;
    const set = (change: Partial<FakePull>) =>
      it.github.pulls.set("example/trail#12", { title: "Night colors", ...change });
    set(pull);
    const said = await it.desk.say(PR);
    await it.look();
    return { ...it, set, said, checks: async () => (await it.of(said.thread))[0]?.checks };
  }
  const commit = `/repos/example/trail/commits/${SHA.slice(0, -4)}0012`;
  const done = (conclusion: string) => ({ status: "completed", conclusion });

  test.each([
    ["passing", [done("success")], undefined],
    ["failing", [done("success"), done("failure")], undefined],
    ["pending", [done("success"), { status: "in_progress", conclusion: null }], undefined],
    ["passing", [done("success")], "success"],
    ["failing", [done("success")], "failure"],
    ["pending", [done("success")], "pending"],
    ["failing", [done("failure")], "pending"],
    ["passing", [done("skipped")], "success"],
    [null, [done("skipped")], undefined],
    [null, [], undefined],
  ] as const)("are %s: %j with the status %s", async (word, workflows, statuses) => {
    const { checks, references } = await refused({ workflows: [...workflows], statuses });
    expect(await checks()).toBe(word);
    expect(references.state()).toMatchObject({
      problem: null,
      checks: "Where the token cannot read check runs, checks come from workflow runs.",
    });
  });

  test("are remembered for the repository, cost nothing unchanged, and give way after a day", async () => {
    const { github, pass, set, checks, desk, look, references } = await refused({
      workflows: [done("success")],
    });
    const first = [
      "200 /repos/example/trail/pulls/12",
      `403 ${commit}/check-runs`,
      "200 /repos/example/trail/actions/runs",
      `200 ${commit}/status`,
      "200 /repos/example/trail/pulls/12/reviews",
    ];
    expect(github.lately()).toEqual(first);
    const left = github.remaining;
    await pass(1);
    expect(github.lately()).toEqual(
      first.flatMap((line) => (line.startsWith("403") ? [] : [line.replace("200", "304")])),
    );
    expect(github.remaining).toBe(left);

    // Another pull request of the repository knows it, and another repository does not.
    github.pulls.set("example/trail#13", { title: "Legend" });
    github.pulls.set("example/site#1", { title: "Site", runs: [done("success")] });
    github.forbidden = /trail.*check-runs$/;
    await desk.say(`${PR.replace("12", "13")} https://github.com/example/site/pull/1`);
    await look();
    const lately = github.lately();
    expect(lately.filter((line) => line.includes("trail") && line.includes("check-runs"))).toEqual(
      [],
    );
    expect(lately.filter((line) => line.includes("site") && line.includes("runs"))).toEqual([
      expect.stringMatching(/^200 .*check-runs$/),
    ]);

    // A day later it is refused once more, and only once.
    await pass(24 * 60);
    const refusals = () => github.lately().filter((line) => line.startsWith("403"));
    expect(refusals()).toHaveLength(1);
    await pass(60);
    expect(refusals()).toEqual([]);
    // Then the token may read them.
    github.forbidden = /^$/;
    set({ runs: [done("failure")], workflows: [done("success")] });
    await pass(24 * 60);
    expect(await checks()).toBe("failing");
    expect(references.state().checks).toBeNull();
    github.lately();
    await pass(1);
    expect(github.lately().some((line) => line.includes("/actions/"))).toBe(false);
  });

  test("that are refused too leave the checks unknown, and both are tried again in an hour", async () => {
    const it = await following();
    const { github, pass, look, of, desk, references } = it;
    github.forbidden = /(check-runs|actions\/runs)$/;
    const workflows = [done("success")];
    github.pulls.set("example/trail#12", { title: "Night colors", workflows, statuses: "success" });
    const { thread } = await desk.say(PR);
    await look();
    expect(await of(thread)).toMatchObject([{ state: "open", checks: null }]);
    const { checks, problem } = references.state();
    expect(problem).toBeNull();
    expect(checks).toContain("neither check runs nor workflow runs");
    expect(checks).not.toContain("trail");
    const refusals = () => github.lately().filter((line) => line.startsWith("403"));
    expect(refusals()).toHaveLength(2);
    await pass(30);
    expect(refusals()).toEqual([]);
    github.forbidden = /check-runs$/;
    await pass(31);
    expect(refusals()).toHaveLength(1);
    expect(await of(thread)).toMatchObject([{ checks: "passing" }]);
  });

  test("a limit is waited out, and is not taken for a refusal", async () => {
    const it = await following();
    const { github, pass, look, of, desk, references } = it;
    github.pulls.set("example/trail#12", { title: "Night colors", workflows: [done("success")] });
    github.forbidden = /check-runs$/;
    const { thread } = await desk.say(ISSUE);
    await look();
    await desk.say(PR, thread);
    await look();
    expect(references.state().checks).toContain("workflow runs");
    github.pulls.set("example/trail#12", { title: "Night colors", workflows: [done("failure")] });
    const pull = { title: "Night colors", state: "open", created_at: "2026-01-02T08:00:00Z" };
    github.refusals.push(
      Response.json({ ...pull, head: { sha: `${SHA.slice(0, -4)}0012` } }),
      new Response("{}", { status: 403, headers: { "retry-after": "300" } }),
    );
    github.lately();
    await pass(1);
    // Nothing was asked after it, and what was known stays.
    expect(github.lately()).toEqual([
      "200 /repos/example/trail/pulls/12",
      "403 /repos/example/trail/actions/runs",
    ]);
    expect(references.state()).toMatchObject({
      problem: "GitHub said to wait.",
      checks: "Where the token cannot read check runs, checks come from workflow runs.",
    });
    expect((await of(thread)).find(({ number }) => number === 12)).toMatchObject({
      checks: "passing",
    });
    await pass(5.1);
    expect(references.state().problem).toBeNull();
    expect((await of(thread)).find(({ number }) => number === 12)).toMatchObject({
      checks: "failing",
    });
  });
});

describe("the list of checks", () => {
  const ok = { status: "completed", conclusion: "success" };
  const going = { status: "in_progress", conclusion: null };
  async function listed(pull: Partial<FakePull>, forbidden = /^$/) {
    const it = await following();
    it.github.forbidden = forbidden;
    const set = (change: Partial<FakePull>) =>
      it.github.pulls.set("example/trail#12", { title: "Night colors", ...change });
    set(pull);
    const { thread } = await it.desk.say(PR);
    await it.look();
    return { ...it, set, thread, item: async () => (await it.of(thread))[0] as Reference };
  }

  test("has each check run and each status, the most pressing first", async () => {
    const { item } = await listed({
      runs: [
        { ...ok, name: "Lint", html_url: "https://github.com/example/trail/runs/1" },
        { ...going, name: "Build" },
        { status: "queued", conclusion: null, name: "Deploy" },
        { status: "completed", conclusion: "skipped", name: "Docs" },
        { status: "completed", conclusion: "cancelled", name: "Old" },
      ],
      contexts: [
        { context: "ci/map", state: "error", target_url: "https://example.com/map" },
        { context: "ci/site", state: "pending", target_url: "javascript:alert(1)" },
      ],
    });
    const { check_list: list, check_count: count } = await item();
    expect(list.map(({ name, state, url }) => [name, state, url])).toEqual([
      ["ci/map", "failed", "https://example.com/map"],
      ["Old", "cancelled", null],
      ["Build", "running", null],
      ["ci/site", "running", null],
      ["Deploy", "queued", null],
      ["Lint", "passed", "https://github.com/example/trail/runs/1"],
      ["Docs", "skipped", null],
    ]);
    expect(count).toBe(7);
  });

  test("has the workflows where check runs are refused, and no request more for them", async () => {
    const { item, github } = await listed(
      { workflows: [{ ...going, name: "Tests" }] },
      /check-runs$/,
    );
    expect((await item()).check_list).toEqual([
      { name: "Tests", state: "running", url: "https://github.com/example/trail/actions/runs/1" },
    ]);
    expect(github.lately()).toHaveLength(5);
  });

  test("holds 30 and says how many there are, in plain words", async () => {
    const hidden = { ...going, name: "  Build\u202Ethe\n map\u200B " };
    const runs = [...Array.from({ length: 40 }, () => ok), hidden, { ...going, name: "\u2800" }];
    const { item } = await listed({
      runs: [...runs, { ...going, name: "x".repeat(500) }],
      statuses: "failure",
    });
    const { check_list: list, check_count: count } = await item();
    expect(list).toHaveLength(30);
    expect(count).toBe(44);
    expect(list.slice(0, 4).map(({ name }) => name)).toEqual([
      "ci/trail",
      "Build the map",
      "Without a name",
      "x".repeat(100),
    ]);
  });

  test.each([{ merged: true }, {}])("goes when the pull request ends: %j", async (how) => {
    const { item, set, pass, config } = await listed({ runs: [going] });
    expect((await item()).check_list).toHaveLength(1);
    set({ runs: [going], state: "closed", ...how });
    await pass(1);
    expect(await item()).toMatchObject({ check_list: [], check_count: 0 });
    const db = new Database(join(config.dataDir, DB_FILE), { readonly: true });
    expect(JSON.stringify(db.query("SELECT seen FROM item_references").all())).not.toContain(
      "Check 1",
    );
    db.close();
  });

  test("a change of one check alone is told, and is no news", async () => {
    const { item, set, pass, store, types, desk, thread } = await listed({ runs: [going, going] });
    const from = store.latestCursor();
    const { rev } = await item();
    set({ runs: [going, ok] });
    await pass(1);
    expect(types(from)).toEqual(["reference.changed"]);
    expect(await item()).toMatchObject({ rev: rev + 1, checks: "pending" });
    await pass(1);
    expect(types(from)).toHaveLength(1);
    expect(store.thread(thread, PERSON).unread).toBe(0);
    expect(desk.pushed).toEqual([]);
  });

  test("is asked for each minute while a check runs, however long that takes", async () => {
    const { set, pass, github } = await listed({ runs: [going] });
    for (let minute = 0; minute < 40; minute++) await pass(1);
    github.lately();
    await pass(1);
    expect(github.lately()).toHaveLength(4);
    set({ runs: [ok] });
    await pass(1);
    for (let minute = 0; minute < 20; minute++) await pass(1);
    github.lately();
    await pass(1);
    await pass(1);
    expect(github.lately().length).toBeLessThanOrEqual(4);
  });

  test("what a version before kept has no list, and is asked for in full once", async () => {
    const { item, pass, config, github } = await listed({ runs: [going] });
    const db = new Database(join(config.dataDir, DB_FILE));
    const { seen } = db.query("SELECT seen FROM item_references").get() as { seen: string };
    const before = Object.entries(
      JSON.parse(seen) as Record<string, { by?: string; value: unknown }>,
    ).map(([path, answer]) => {
      const { by: _, ...rest } = answer;
      const isChecks = JSON.stringify(answer.value).includes('"list"');
      return [path, isChecks ? { ...rest, value: "pending" } : rest];
    });
    db.run("UPDATE item_references SET seen = ?", [JSON.stringify(Object.fromEntries(before))]);
    db.close();
    expect(await item()).toMatchObject({ checks: "pending", check_list: [] });
    github.lately();
    await pass(1);
    expect((await item()).check_list).toHaveLength(1);
    expect(github.lately().filter((line) => line.startsWith("200"))).toHaveLength(4);
  });
});

describe("a token for each owner", () => {
  const ONE = "made-up-token-of-the-org-1";
  const TWO = "made-up-token-of-the-user-2";
  const issueOf = (repo: string) => `https://github.com/${repo}/issues/1`;

  /** A Desk with a file for each of these, whose names say nothing, and a stand-in for GitHub. */
  async function owners(tokens: Record<string, string>, may: Record<string, RegExp>) {
    const dir = tempDir();
    const pairs = Object.entries(tokens).map(([whose, token], i) => {
      const file = join(dir, `label-${i}`);
      if (token) writeFileSync(file, token);
      return `${whose}=${file}`;
    });
    const it = await following({
      DESK_GITHUB_TOKEN: "",
      DESK_GITHUB_TOKEN_FILES: pairs.join(","),
    });
    it.github.tokens = new Map(Object.entries(may));
    for (const repo of ["exampleorg/trail", "exampleuser/notes", "third/site"]) {
      it.github.issues.set(`${repo}#1`, { title: `Of ${repo}` });
    }
    const name = async (...repos: string[]) => {
      const { thread } = await it.desk.say(repos.map(issueOf).join(" "));
      await it.look();
      return Object.fromEntries((await it.of(thread)).map(({ repo, state }) => [repo, state]));
    };
    /** Which token each request had, by its repository. */
    const used = () =>
      it.github.asked
        .splice(0)
        .map(({ path, authorization }) => [
          path.split("/").slice(2, 4).join("/"),
          authorization?.replace("Bearer ", ""),
        ]);
    return { ...it, name, used };
  }
  const MAY = { [ONE]: /\/exampleorg\//, [TWO]: /\/exampleuser\// };

  test("each goes to its own owner's repositories, and an owner without one is not asked for", async () => {
    const it = await owners({ ExampleOrg: ONE, exampleuser: TWO }, MAY);
    expect(it.references.state().tokens).toEqual([
      { of: "exampleorg", state: "unused" },
      { of: "exampleuser", state: "unused" },
    ]);
    expect(await it.name("exampleorg/trail", "exampleuser/notes", "third/site")).toEqual({
      "exampleorg/trail": "open",
      "exampleuser/notes": "open",
      "third/site": "unknown",
    });
    expect(it.used().toSorted()).toEqual([
      ["exampleorg/trail", ONE],
      ["exampleuser/notes", TWO],
    ]);
    expect((await it.desk.bot("GET", "/api/bot/health")).json().github).toEqual({
      reading: true,
      problem: null,
      checks: null,
      tokens: [
        { of: "exampleorg", state: "accepted" },
        { of: "exampleuser", state: "accepted" },
      ],
    });
  });

  test("the default is for the others, and one for a repository goes before its owner's", async () => {
    const three = "made-up-token-of-one-repository-3";
    const it = await owners(
      { exampleuser: TWO, "ExampleUser/Notes": three, "*": ONE },
      { [ONE]: /./, [TWO]: /./, [three]: /./ },
    );
    it.github.issues.set("exampleuser/other#1", { title: "Other" });
    await it.name("exampleuser/notes", "exampleuser/other", "third/site");
    expect(Object.fromEntries(it.used())).toEqual({
      "exampleuser/notes": three,
      "exampleuser/other": TWO,
      "third/site": ONE,
    });
    const { tokens } = it.references.state();
    expect(tokens.map(({ of }) => of)).toEqual([
      "exampleuser",
      "a repository of exampleuser",
      "the default",
    ]);
  });

  test("a file that is no use stops nobody else, and the default does not stand in", async () => {
    const it = await owners({ exampleorg: ONE, exampleuser: "", "*": ONE }, { [ONE]: /./ });
    expect(await it.name("exampleorg/trail", "exampleuser/notes", "third/site")).toEqual({
      "exampleorg/trail": "open",
      "exampleuser/notes": "unknown",
      "third/site": "open",
    });
    expect(it.references.state()).toMatchObject({
      reading: true,
      problem: "exampleuser: The file cannot be read (ENOENT).",
      tokens: [{ state: "accepted" }, { of: "exampleuser", state: "unreadable" }, {}],
    });
  });

  test("one that is refused or has to wait holds up no other", async () => {
    const it = await owners({ exampleorg: ONE, exampleuser: TWO }, { [ONE]: /./ });
    expect(await it.name("exampleorg/trail", "exampleuser/notes")).toEqual({
      "exampleorg/trail": "open",
      "exampleuser/notes": "unknown",
    });
    expect(it.references.state()).toMatchObject({
      problem: "exampleuser: GitHub does not take the token.",
      tokens: [{ state: "accepted" }, { state: "refused" }],
    });
    it.used();
    it.github.tokens = new Map([ONE, TWO].map((token) => [token, /./]));
    await it.pass(1);
    expect(it.used()).toEqual([["exampleorg/trail", ONE]]);
    await it.pass(30);
    expect(it.references.state().problem).toBeNull();
    // Now the first is told to wait, and the second goes on.
    it.used();
    it.github.issues.set("exampleorg/new#1", { title: "New" });
    it.github.refusals.push(new Response("{}", { status: 429, headers: { "retry-after": "600" } }));
    await it.name("exampleorg/new");
    await it.pass(5);
    const used = it.used();
    expect(used[0]).toEqual(["exampleorg/new", ONE]);
    expect(used.slice(1).length).toBeGreaterThan(0);
    expect(used.slice(1).every(([, token]) => token === TWO)).toBe(true);
  });

  test("each has a minute's requests of its own, and the same token twice has one share", async () => {
    const many = (repo: string, from: number) =>
      Array.from({ length: 20 }, (_, i) => `https://github.com/${repo}/issues/${from + i}`);
    const count = async (two: string) => {
      const it = await owners({ exampleorg: ONE, exampleuser: two }, { [ONE]: /./, [TWO]: /./ });
      for (const repo of ["exampleorg/trail", "exampleuser/notes"]) {
        for (let n = 1; n <= 80; n++) it.github.issues.set(`${repo}#${n}`, { title: "One" });
        for (let n = 1; n <= 80; n += 20) await it.desk.say(many(repo, n).join(" "));
      }
      await it.look();
      return it.used().length;
    };
    expect(await count(ONE)).toBeLessThanOrEqual(PER_MINUTE);
    const both = await count(TWO);
    expect(both).toBeGreaterThan(PER_MINUTE);
    expect(both).toBeLessThanOrEqual(2 * PER_MINUTE);
  });

  test("what one was told is not used with another, and is gone when an owner has none", async () => {
    const it = await owners({ "*": ONE }, { [ONE]: /./, [TWO]: /./ });
    it.github.pulls.set("exampleorg/trail#2", { title: "Pull", state: "open" });
    const said = await it.desk.say("https://github.com/exampleorg/trail/pull/2");
    await it.look();
    await it.pass(1);
    expect(
      it.github
        .lately()
        .slice(-4)
        .every((line) => line.startsWith("304")),
    ).toBe(true);
    await it.desk.app.close();
    const again = async (tokens: GitHubToken[]) => {
      const config = { ...it.config, github: { ...it.config.github, tokens } };
      const now = () => new Date("2026-01-06T12:00:00Z");
      const desk = await TestDesk.start(config, now, { githubApi: it.github.api });
      await desk.app.references.look();
      const [item] = desk.app.store.references.ofThread(said.thread);
      await desk.app.close();
      return item;
    };
    const token = (whose: string, value: string) => ({ for: whose, token: value, problem: null });
    expect(await again([token("exampleorg", TWO), token("*", ONE)])).toMatchObject({
      state: "open",
    });
    expect(it.github.asked.every((asked) => asked.authorization === `Bearer ${TWO}`)).toBe(true);
    const lines = it.github.lately();
    expect(lines).toHaveLength(4);
    expect(lines.every((line) => line.startsWith("200"))).toBe(true);
    expect(await again([token("exampleuser", TWO)])).toMatchObject({
      state: "unknown",
      title: "Pull",
    });
    expect(it.github.lately()).toEqual([]);
  });

  test("none follows a repository to an owner it is not for", async () => {
    const it = await owners({ exampleorg: ONE, exampleuser: TWO }, { [ONE]: /./, [TWO]: /./ });
    it.github.moved.set("exampleorg/given", "exampleuser/notes");
    it.github.moved.set("exampleorg/old", "exampleorg/trail");
    // GitHub can also name the new place by a number, which does not say whose it is.
    it.github.moved.set("exampleorg/numbered", `${it.github.api}/repositories/7/issues/1`);
    expect(await it.name("exampleorg/given", "exampleorg/old", "exampleorg/numbered")).toEqual({
      "exampleorg/given": "unknown",
      "exampleorg/old": "open",
      "exampleorg/numbered": "unknown",
    });
    expect(
      it
        .used()
        .map(([repo]) => repo)
        .toSorted(),
    ).toEqual(["exampleorg/given", "exampleorg/numbered", "exampleorg/old", "exampleorg/trail"]);
  });

  test("none is in an answer, a log line or the store, whatever goes wrong with it", async () => {
    const it = await owners(
      { exampleorg: ONE, exampleuser: TWO, third: `${ONE} ${TWO}` },
      { [ONE]: /\/exampleorg\// },
    );
    const { desk, github, config, lines } = it;
    github.forbidden = /check-runs$/;
    github.pulls.set("exampleorg/trail#2", { title: "Pull", statuses: "success" });
    const said = await desk.say("https://github.com/exampleorg/trail/pull/2");
    await it.name("exampleorg/trail", "exampleorg/gone", "exampleuser/notes", "third/site");
    github.refusals.push(new Response(ONE, { status: 500 }));
    await it.pass(31);
    await it.pass(31);
    const answers = [];
    for (const path of ["messages", "references", "open"]) {
      answers.push((await desk.person("GET", `/api/threads/${said.thread}/${path}`)).body);
    }
    answers.push((await desk.bot("GET", "/api/bot/health")).body);
    expect(answers.at(-1)).toContain("exampleuser: GitHub does not take the token.");
    expect(answers.at(-1)).toContain("third: The file must hold one token");
    expect(answers.at(-1)).not.toContain("trail");
    const db = new Database(join(config.dataDir, DB_FILE), { readonly: true });
    const kept = JSON.stringify(db.query("SELECT * FROM item_references").all());
    db.close();
    expect(kept).toContain('\\"by\\"');
    for (const text of [...answers, ...lines, kept]) {
      expect(text).not.toContain("made-up-token");
    }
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

describe("a step for the person", () => {
  const ok = { status: "completed", conclusion: "success" };
  const at = (n: number) => `https://github.com/example/trail/pull/${n}`;
  const STEP = { kind: "step", title: "Merge it", why: "I may not." };

  async function posted(card: object, text = "One thing first.", pull: FakePull | null = null) {
    const it = await following();
    if (pull) it.github.pulls.set("example/trail#12", pull);
    const asked = await it.desk.say("Is it ready?");
    const message = (await it.desk.post(asked, { text, cards: [card] })).json() as Message;
    return { ...it, asked, message, thread: asked.thread };
  }

  test.each<[string, FakePull | null, Partial<Reference>]>([
    ["open and green", { title: "A", runs: [ok] }, { state: "open", checks: "passing" }],
    [
      "open and failing",
      { title: "A", runs: [{ status: "completed", conclusion: "failure" }] },
      { state: "open", checks: "failing", check_count: 1 },
    ],
    [
      "pending",
      { title: "A", runs: [{ status: "in_progress", conclusion: null }] },
      { state: "open", checks: "pending" },
    ],
    ["a draft", { title: "A", draft: true }, { state: "draft", conflicts: false }],
    [
      "in conflict",
      { title: "A", mergeable: false, runs: [ok] },
      { state: "open", conflicts: true, checks: "passing" },
    ],
    [
      "merged",
      { title: "A", state: "closed", merged: true, mergeable: null },
      { state: "merged", conflicts: false },
    ],
    [
      "closed",
      { title: "A", state: "closed", mergeable: false },
      { state: "closed", conflicts: false },
    ],
    ["unreadable", null, { state: "unknown", title: null, conflicts: false }],
  ])("has the pull request of its link: %s", async (_, pull, stands) => {
    const { look, of, thread, message } = await posted({ ...STEP, link: PR }, "So:", pull);
    expect(message.cards.map(({ kind }) => kind)).toEqual(["step"]);
    expect(message.references).toMatchObject([{ number: 12, type: "pr", tag: "TRAIL" }]);
    await look();
    expect(await of(thread)).toMatchObject([stands]);
  });

  test("has those of its lines, each once, and no issue or other address", async () => {
    const { message } = await posted({
      ...STEP,
      how: [`Merge ${at(3)}, then [the map](${at(4)}/files).`, `Then ${at(3)} and ${ISSUE}.`],
      link: at(5),
    });
    expect(message.references.map(({ number }) => number)).toEqual([5, 3, 4]);
    const other = await posted({ ...STEP, link: "https://example.com/pull/12" });
    expect(other.message.references).toEqual([]);
  });

  test("follows 20 with those of the text, which come first", async () => {
    const line = (from: number) => [0, 1, 2].map((n) => at(from + n)).join(" ");
    const how = [10, 20, 30, 40, 50, 60, 70].map(line);
    const { message } = await posted({ ...STEP, how }, `After ${at(1)}`);
    expect(message.references).toHaveLength(20);
    expect(message.references.map(({ number }) => number)).toContain(1);
  });

  test("makes no card of it, and takes none from a text that names it", async () => {
    const { desk, asked, message } = await posted({ ...STEP, link: PR });
    expect(referencesOn(message)).toEqual([]);
    const next = (await desk.post(asked, { text: `Look at ${PR}` })).json() as Message;
    expect(referencesOn(next)).toHaveLength(1);
    const last = (await desk.post(asked, { text: `Again ${PR}` })).json() as Message;
    expect(referencesOn(last)).toEqual([]);
  });

  test("hears of a merge, and still waits for the person", async () => {
    const it = await following();
    const { desk, github, look, pass, store, types, of, open } = it;
    github.pulls.set("example/trail#12", { title: "A" });
    const asked = await desk.say("Is it ready?");
    await desk.post(asked, { cards: [{ ...STEP, link: PR }] });
    await look();
    const from = store.latestCursor();
    github.pulls.set("example/trail#12", { title: "A", state: "closed", merged: true });
    await pass(1);
    expect(types(from)).toEqual(["reference.changed"]);
    expect(await of(asked.thread)).toMatchObject([{ state: "merged" }]);
    expect(await open(asked.thread)).toMatchObject({
      count: 1,
      open: { step: [{ card: { step: { answers: [], withdrawn: null } } }] },
    });
  });

  test("from before they were followed is looked through once", async () => {
    const dir = tempDir();
    const first = new Store(dir);
    const { thread, message } = first.sendFromPerson({
      person: PERSON,
      thread: null,
      text: "Is it ready?",
      files: [],
      sendKey: crypto.randomUUID(),
    });
    first.postFromBot(thread, {
      text: "So:",
      answers: message.id,
      cards: [{ kind: "step", title: "Merge it", why: "I may not.", link: PR }],
    });
    first.close();
    const db = new Database(join(dir, DB_FILE));
    db.run("DELETE FROM mentions");
    db.run("DELETE FROM item_references");
    db.run("DELETE FROM meta WHERE key = 'steps_looked_in'");
    db.close();
    for (const _ of ["the first start", "the next one"]) {
      const store = new Store(dir);
      expect(store.references.ofThread(thread)).toMatchObject([{ number: 12 }]);
      store.close();
    }
  });
});

describe("conflicts", () => {
  test("are a change, and are asked for again in a minute, once, while GitHub works them out", async () => {
    const { desk, github, look, pass, of } = await following();
    const set = (mergeable: boolean | null) =>
      github.pulls.set("example/trail#12", { title: "A", mergeable });
    set(true);
    const { thread } = await desk.say(PR);
    await look();
    // Long enough for half an hour between two looks.
    for (let day = 0; day < 2; day++) await pass(24 * 60);
    const [before] = await of(thread);
    expect(before?.conflicts).toBe(false);
    set(null);
    await pass(30);
    expect(await of(thread)).toMatchObject([{ conflicts: false, rev: before?.rev }]);
    set(false);
    await pass(1);
    expect(await of(thread)).toMatchObject([{ conflicts: true, rev: (before?.rev ?? 0) + 1 }]);
    // One that GitHub never says anything of is not asked for each minute.
    set(null);
    for (let day = 0; day < 2; day++) await pass(24 * 60);
    github.lately();
    await pass(1);
    expect(github.lately()).toEqual([]);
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
      checks: null,
      tokens: [],
    });
    await before.app.close();
    expect(github.asked).toEqual([]);

    const withToken = {
      ...config,
      github: { ...config.github, tokens: [{ for: "*", token: TOKEN, problem: null }] },
    };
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
    await desk.say("A later thread");
    await look();
    const wakes = await desk.wakeLines();
    github.pulls.set("example/trail#12", { title: "Night colors", merged: true, state: "closed" });
    await pass(1);
    const { threads, unread } = store.threads(PERSON);
    expect(unread).toBe(0);
    expect(threads[0]?.title).toBe("A later thread");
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
  expect(references.state()).toMatchObject({ problem: "GitHub does not take the token." });
  await ask("bot", "/api/bot/health");
  await pass(31);
  github.refusals.push(new Response(TOKEN, { status: 200 }), new Response(TOKEN, { status: 500 }));
  await pass(31);
  // The same where check runs are refused and workflow runs are read, and where those are refused.
  const echo = () => new Response(`{"message":"Not for ${TOKEN}"}`, { status: 403 });
  github.forbidden = /check-runs$/;
  const workflows = [{ status: "completed", conclusion: "failure" }];
  github.pulls.set("example/trail#12", { title: "Night colors", workflows });
  await desk.say(PR);
  // The first time it meets the refusal that is left from above.
  await pass(31);
  await pass(31);
  expect(references.state().checks).toContain("come from workflow runs");
  await ask("bot", "/api/bot/health");
  github.pulls.set("example/site#1", { title: "Another" });
  const pull = { title: "Another", state: "open", created_at: "", head: { sha: SHA } };
  github.refusals.push(Response.json(pull), echo(), echo());
  await desk.say("https://github.com/example/site/pull/1");
  await look();
  expect(references.state().checks).toContain("in other repositories none can be read");
  expect(github.asked.some((asked) => asked.path.endsWith("/actions/runs"))).toBe(true);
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
      expect(store.references.due(new Date(), () => true)?.number).toBeNumber();
      expect(store.integrityProblems()).toEqual([]);
    } finally {
      store.close();
    }
  }
});
