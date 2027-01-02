import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message, Reference, YourStep } from "../src/api.ts";
import { MERGES_PER_MINUTE } from "../src/merges.ts";
import { inTheWay } from "../src/references/in-the-way.ts";
import { BASE_SHA, type FakePull, MERGE_SHA, TOKEN, headOf, testGitHub } from "./fake-github.ts";
import { ME, TestDesk, tempDir, testConfig } from "./helpers.ts";

/*
 * The one thing the Desk changes at GitHub: it merges the pull request of a step, when the person
 * taps the button for it. GitHub is a stand-in.
 */

const MERGE = "made-up-merge-token-9876543210";
const REPO = "example/trail";
/** What looks like a token and is none. In parts, so that no scanner takes it for one. */
const SECRET = ["ghp", "0000example0000example0000"].join("_");
const at = (n: number, repo = REPO) => `https://github.com/${repo}/pull/${n}`;
const run = (name: string, conclusion: string | null) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const GREEN = [run("Lint", "success")];

interface Given {
  pull?: Partial<FakePull> | null;
  card?: object;
  env?: Record<string, string>;
  /** What the file holds, and its mode. Null: there is none. */
  file?: string | null;
  mode?: number;
  github?: ReturnType<typeof testGitHub>;
}

/** A Desk with a step that leads to a pull request, which was read. */
async function given({
  pull,
  card,
  env,
  file = MERGE,
  mode = 0o600,
  github = testGitHub(),
}: Given = {}) {
  let now = Date.parse("2026-01-05T17:00:00Z");
  github.mergeToken = MERGE;
  if (pull !== null) {
    github.pulls.set(`${REPO}#12`, { title: "Night colors", runs: GREEN, ...pull });
  }
  const dir = tempDir();
  const path = join(dir, "merge");
  if (file !== null) writeFileSync(path, `${file}\n`, { mode });
  const lines: string[] = [];
  const config = testConfig({
    DESK_GITHUB_TOKEN: TOKEN,
    DESK_GITHUB_MERGE_TOKEN_FILES: `example=${path}`,
    DESK_LOG_LEVEL: "trace",
    ...env,
  });
  const desk = await TestDesk.start(config, () => new Date(now), {
    githubApi: github.api,
    logTo: { write: (line) => void lines.push(line) },
  });
  const said = await desk.say("Is the map ready?");
  const reply = await desk.post(said, {
    cards: [{ kind: "step", title: "Merge it", why: "I may not.", link: at(12), ...card }],
  });
  const [put] = (reply.json() as Message).cards;
  if (put?.kind !== "step") throw new Error(reply.body);
  await desk.app.references.look();
  const { id } = put.step;
  const url = `/api/steps/${id}/merge`;
  return {
    desk,
    github,
    lines,
    id,
    url,
    path,
    wait: (ms: number) => void (now += ms),
    pull: () => github.pulls.get(`${REPO}#12`) as FakePull,
    step: (): YourStep => desk.app.store.step(id),
    shown: () => desk.app.store.references.find({ repo: REPO, number: 12 }) as Reference,
    /** What the page sends when it shows the card, and with `again` when the person says they looked. */
    look: (sha: string, base: string, again = false) =>
      desk.person("PUT", `/api/steps/${id}/look`, { sha, base, again }),
    /** The tap, by someone who said that they looked at what it is for. */
    async tap(body: { sha?: string; base?: string; [more: string]: unknown } = {}) {
      const { sha = headOf(12), base = "develop" } = body;
      await desk.person("PUT", `/api/steps/${id}/look`, { sha, base, again: true });
      const answer = await desk.person("POST", url, { ...body, sha, base });
      return { status: answer.statusCode, body: answer.json() as YourStep & Refusal };
    },
  };
}
interface Refusal {
  error: string;
  message: string;
}
const refused = (error: string, status: number, message: string) => ({
  status,
  body: { error, message: expect.stringContaining(message) },
});
const LINE = `Merged ${REPO} pull request 12 as ${MERGE_SHA.slice(0, 7)}`;

describe("the button", () => {
  const READY = {
    repo: REPO,
    number: 12,
    head: headOf(12),
    base: "develop",
    state: "ready",
    unseen: false,
    reviews_unseen: false,
    unchecked: false,
  };
  test("is for an open pull request in a repository that a token to merge with is for", async () => {
    expect((await given()).shown().merge).toEqual(READY as Reference["merge"]);
  });
  test.each<[string, Given]>([
    ["no token to merge with", { env: { DESK_GITHUB_MERGE_TOKEN_FILES: "" } }],
    ["one for another owner", { env: { DESK_GITHUB_MERGE_TOKEN_FILES: "other=/x" } }],
    ["one for another repository", { env: { DESK_GITHUB_MERGE_TOKEN_FILES: "example/x=/x" } }],
    ["a merged pull request", { pull: { state: "closed", merged: true } }],
    ["a closed one", { pull: { state: "closed" } }],
    ["one that cannot be read", { pull: null }],
  ])("is not there with %s", async (_, how) => {
    expect((await given(how)).shown().merge).toBeNull();
  });
  test.each<[string, Partial<FakePull>, string]>([
    ["a draft", { draft: true, mergeable_state: "draft" }, "draft"],
    ["conflicts", { mergeable: false, mergeable_state: "dirty" }, "conflicts"],
    ["the rules of the branch", { mergeable_state: "blocked" }, "blocked"],
    ["a branch that is behind", { mergeable_state: "behind" }, "behind"],
    ["what GitHub has not worked out", { mergeable: null }, "working_out"],
    ["a check that failed", { mergeable_state: "unstable", runs: [run("A", "failure")] }, "ready"],
    ["hooks that run", { mergeable_state: "has_hooks" }, "ready"],
  ])("knows %s", async (_, pull, state) => {
    expect((await given({ pull })).shown().merge?.state).toBe(state as "ready");
  });
  test("counts a new commit as a change", async () => {
    const it = await given();
    const { rev } = it.shown();
    it.pull().pushed = 1;
    it.wait(60_000);
    await it.desk.app.references.look();
    expect(it.shown()).toMatchObject({ rev: rev + 1, merge: { head: headOf(12, 1) } });
  });
});

describe("what is in the way", () => {
  const of = (change: Partial<Reference>) =>
    inTheWay({
      checks: null,
      check_list: [],
      check_count: 0,
      review: null,
      merge: null,
      ...change,
    });
  const check = (name: string, state: "failed" | "passed" | "queued" | "running") => ({
    name,
    state,
    url: null,
  });
  test("is each check that failed or goes on, and nothing that passed", () => {
    const check_list = [check("A", "failed"), check("B", "queued"), check("C", "passed")];
    expect(of({ checks: "failing", check_list, check_count: 9 })).toEqual([
      "A failed",
      "B has not finished",
    ]);
  });
  test("says so when more were left out", () => {
    const check_list = [check("A", "failed"), check("B", "failed")];
    expect(of({ checks: "failing", check_list, check_count: 3 })).toHaveLength(3);
  });
  test("is there without a list as well", () => {
    expect(of({ checks: "failing" })).toEqual(["A check failed"]);
  });
});

describe("a merge", () => {
  test("is a merge commit of what was shown, and the step is done with it", async () => {
    const it = await given();
    const { status, body } = await it.tap();
    expect(status).toBe(200);
    expect(it.github.merges).toEqual([
      {
        path: `/repos/${REPO}/pulls/12/merge`,
        body: { sha: headOf(12), merge_method: "merge" },
        token: MERGE,
      },
    ]);
    expect(body.answers).toMatchObject([
      { answer: "done", words: LINE, by: ME["tailscale-user-login"] },
    ]);
    expect(it.shown()).toMatchObject({ state: "merged", merge: null, title: "Night colors" });
    // The bot is woken, and gets the item it gets for every Done.
    const [answer] = body.answers;
    expect((await it.desk.wakeLines()).map((line) => JSON.parse(line)).at(-1)).toMatchObject({
      step: { id: it.id, answer: answer?.id, number: 1 },
    });
    const items = await it.desk.bot("GET", "/api/bot/steps/answered?since=2020-01-01T00:00:00Z");
    expect(items.json().answered).toMatchObject([{ answer: { answer: "done", words: LINE } }]);
  });

  test("uses each token for its own work alone, and writes neither anywhere", async () => {
    const it = await given();
    await it.tap();
    const sent = it.github.asked.map(({ path, authorization }) => [
      path.endsWith("/merge"),
      authorization,
    ]);
    expect(new Set(sent.map(String))).toEqual(
      new Set([`false,Bearer ${TOKEN}`, `true,Bearer ${MERGE}`]),
    );
    const all = it.lines.join("");
    expect(all).toContain("github: merged");
    for (const secret of [MERGE, TOKEN]) expect(all).not.toContain(secret);
  });

  test("reads the token only when it merges, so a new one needs no restart", async () => {
    const it = await given({ file: null });
    expect(await it.tap()).toMatchObject(refused("merge_off", 409, "cannot be found (ENOENT)"));
    writeFileSync(it.path, MERGE, { mode: 0o600 });
    expect((await it.tap()).status).toBe(200);
  });

  test("keeps the person's words and the text the bot asked for", async () => {
    const it = await given({ card: { returns: "The version" } });
    expect(await it.tap()).toMatchObject(
      refused("invalid", 400, "The bot needs this: The version"),
    );
    expect(it.github.merges).toEqual([]);
    const { body } = await it.tap({ value: "1.2", words: "At last" });
    expect(body.answers).toMatchObject([{ value: "1.2", words: `${LINE}\nAt last` }]);
  });

  test("takes the token of the repository before that of its owner", async () => {
    const dir = tempDir();
    const [own, org] = [join(dir, "own"), join(dir, "org")];
    writeFileSync(own, MERGE, { mode: 0o600 });
    writeFileSync(org, "another-token-000", { mode: 0o600 });
    const env = { DESK_GITHUB_MERGE_TOKEN_FILES: `example=${org},example/Trail=${own}` };
    expect((await (await given({ env })).tap()).status).toBe(200);
  });
});

describe("only the person", () => {
  test("can merge: the bot's credential is refused, whatever it sends along", async () => {
    const it = await given();
    const body = { sha: headOf(12), base: "develop" };
    await it.look(body.sha, body.base);
    const plain = await it.desk.bot("POST", it.url, body);
    expect([plain.statusCode, plain.json().error]).toEqual([403, "forbidden"]);
    // With the person's identity beside it, it is still the bot's.
    const both = await it.desk.app.inject({
      method: "POST",
      url: it.url,
      headers: { ...ME, "x-desk": "1", authorization: `Bearer ${it.desk.token}` },
      payload: body,
    });
    expect(both.statusCode).toBe(401);
    expect(it.github.merges).toEqual([]);
    expect(it.step().answers).toEqual([]);
  });

  test("can merge: nobody without an identity, no other site, and no page without the header", async () => {
    const it = await given();
    const send = (headers: Record<string, string>) =>
      it.desk.app.inject({
        method: "POST",
        url: it.url,
        headers,
        payload: { sha: headOf(12), base: "develop" },
      });
    const codes = [
      await send({ host: ME.host, "x-desk": "1" }),
      await send({ ...ME, "tailscale-user-login": "kim@example.com", "x-desk": "1" }),
      await send({ ...ME, "x-desk": "1", origin: "https://example.org" }),
      await send({ ...ME, "x-desk": "1", "sec-fetch-site": "cross-site" }),
      await send(ME),
    ].map(({ statusCode }) => statusCode);
    expect(codes).toEqual([401, 403, 403, 403, 403]);
    expect(it.github.merges).toEqual([]);
  });

  test("can merge: no command of the bot's leads there", () => {
    const scripts = join(import.meta.dir, "../../skills/opsbot-desk/scripts");
    const texts = readdirSync(scripts).map((name) => readFileSync(join(scripts, name), "utf8"));
    expect(texts.length).toBeGreaterThan(5);
    for (const text of texts) expect(text).not.toMatch(/\/merge\b/);
  });

  test("can merge: not in development mode, where nobody is identified", async () => {
    const dir = tempDir();
    const config = testConfig({
      DESK_ALLOWED_IDENTITY: "",
      DESK_DEV: "1",
      DESK_GITHUB_MERGE_TOKEN_FILES: `example=${dir}/x`,
    });
    const desk = await TestDesk.start(config);
    expect(desk.app.merges.state().on).toBe(false);
    const said = await desk.app.inject({
      method: "POST",
      url: "/api/threads",
      headers: { host: "localhost", "x-desk": "1" },
      payload: { text: "Hello", key: "test-key-merges-dev" },
    });
    const posted = await desk.post(said.json(), {
      cards: [{ kind: "step", title: "Merge it", why: "I may not.", link: at(12) }],
    });
    const [card] = (posted.json() as Message).cards;
    const reply = await desk.app.inject({
      method: "POST",
      url: `/api/steps/${card?.kind === "step" && card.step.id}/merge`,
      headers: { host: "localhost", "x-desk": "1" },
      payload: { sha: headOf(12), base: "develop" },
    });
    expect([reply.statusCode, reply.json().error]).toEqual([409, "merge_off"]);
  });

  test("can merge: not while a server that is to be set apart from the bot is not", async () => {
    const it = await given({ env: { DESK_APPROVALS: "separate" } });
    expect(await it.tap()).toMatchObject(refused("merge_off", 409, "Approvals are off"));
    expect(it.github.merges).toEqual([]);
  });
});

describe("nothing is merged", () => {
  test.each<[string, Given, ReturnType<typeof refused>]>([
    ["with conflicts", { pull: { mergeable: false } }, refused("not_mergeable", 409, "conflicts")],
    [
      "against the rules of the branch",
      { pull: { mergeable_state: "blocked" } },
      refused("not_mergeable", 409, "rules of the branch"),
    ],
    [
      "from a branch that is behind",
      { pull: { mergeable_state: "behind" } },
      refused("not_mergeable", 409, "brought up to date"),
    ],
    ["that is a draft", { pull: { draft: true } }, refused("not_mergeable", 409, "draft")],
    [
      "that is closed",
      { pull: { state: "closed" } },
      refused("not_mergeable", 409, "closed without merging"),
    ],
    ["that is not there", { pull: null }, refused("not_read", 502, "could not be read")],
    [
      "without a token for its owner",
      { env: { DESK_GITHUB_MERGE_TOKEN_FILES: "" } },
      refused("merge_off", 409, "no token to merge this with"),
    ],
    ["with a file others can open", { mode: 0o644 }, refused("merge_off", 409, "Give it mode 600")],
    [
      "with a file of two tokens",
      { file: `${MERGE}\n${MERGE}` },
      refused("merge_off", 409, "one token and nothing else"),
    ],
    [
      "with the token that reads",
      { file: TOKEN },
      refused("merge_off", 409, "the token that the Desk reads with"),
    ],
    [
      "for a step that leads to an issue",
      { card: { link: "https://github.com/example/trail/issues/7" } },
      refused("no_pull_request", 409, "does not lead to a pull request"),
    ],
    [
      "for a step with no link",
      { card: { link: undefined, how: [`Merge ${at(12)}`] } },
      refused("no_pull_request", 409, "does not lead to a pull request"),
    ],
  ])("%s", async (_, how, answer) => {
    const it = await given(how);
    expect(await it.tap()).toMatchObject(answer);
    expect(it.github.merges).toEqual([]);
    expect(it.step().answers).toEqual([]);
  });

  test("while GitHub works it out, and is once it has", async () => {
    const it = await given({ pull: { mergeable: null } });
    setTimeout(() => void (it.pull().mergeable = true), 500);
    expect((await it.tap()).status).toBe(200);
  });

  test("when GitHub does not say in a few seconds", async () => {
    const it = await given({ pull: { mergeable: null } });
    expect(await it.tap()).toMatchObject(refused("not_mergeable", 409, "still working out"));
  });

  test("over a check that failed or goes on, unless each was named", async () => {
    const it = await given({ pull: { runs: [run("Lint", "failure"), run("Browser", null)] } });
    const both = refused("checks_in_the_way", 409, "Lint failed; Browser has not finished");
    expect(await it.tap()).toMatchObject(both);
    expect(await it.tap({ over: ["Browser has not finished"] })).toMatchObject(
      refused("checks_in_the_way", 409, "into develop: Lint failed."),
    );
    // What the person said yes to has changed for the worse.
    const over = inTheWay(it.shown());
    it.pull().runs = [run("Lint", "failure"), run("Browser", "failure")];
    expect(await it.tap({ over })).toMatchObject(
      refused("checks_in_the_way", 409, "into develop: Browser failed."),
    );
    expect(it.github.merges).toEqual([]);
    expect((await it.tap({ over: inTheWay(it.shown()) })).status).toBe(200);
  });

  test("over checks that cannot be read, unless that was said", async () => {
    const it = await given();
    it.github.forbidden = /check-runs|actions/;
    expect(await it.tap()).toMatchObject(refused("checks_in_the_way", 409, "cannot read"));
    expect((await it.tap({ over: inTheWay(it.shown()) })).status).toBe(200);
  });

  test("when the head moved before the tap, and the new one is shown", async () => {
    const it = await given();
    it.pull().pushed = 1;
    expect(await it.tap()).toMatchObject(refused("head_moved", 409, "new commits"));
    expect(it.github.merges).toEqual([]);
    expect(it.shown().merge?.head).toBe(headOf(12, 1));
    expect((await it.tap({ sha: headOf(12, 1) })).status).toBe(200);
  });

  test("when it moves between the look and the merge: GitHub's 409", async () => {
    const it = await given();
    it.github.onMerge = () => void (it.pull().pushed = 1);
    expect(await it.tap()).toMatchObject(
      refused("merge_refused", 502, "GitHub says: Head branch was modified."),
    );
    expect(it.shown().merge?.head).toBe(headOf(12, 1));
    expect(it.step().answers).toEqual([]);
  });

  test.each<[number, string]>([
    [401, "does not take the token"],
    [403, "Contents: read and write"],
    [404, "does not show this pull request"],
    [405, "cannot merge it as it is"],
    [409, "changed while you tapped"],
    [422, "did not merge it"],
  ])("when GitHub answers %i, whose words are shown without a token", async (status, why) => {
    const it = await given();
    it.github.onMerge = () =>
      Response.json({ message: `No\u202e way: Bearer ${MERGE}` }, { status });
    const reply = await it.tap();
    expect(reply).toMatchObject(refused("merge_refused", 502, why));
    expect(reply.body.message).toEndWith("GitHub says: No way: Bearer [token]");
    expect(it.step().answers).toEqual([]);
  });

  test("at another address than GitHub's", async () => {
    const it = await given();
    it.github.onMerge = () =>
      new Response(null, { status: 307, headers: { location: `${it.github.api}/elsewhere` } });
    expect(await it.tap()).toMatchObject(refused("merge_refused", 502, "has moved"));
    expect(it.github.merges).toHaveLength(1);
  });

  test("more than so often in a minute", async () => {
    const it = await given({ pull: { mergeable: false } });
    for (let i = 0; i < MERGES_PER_MINUTE; i++) expect((await it.tap()).status).toBe(409);
    expect(await it.tap()).toMatchObject(refused("too_many_merges", 429, "Wait a moment"));
    it.pull().mergeable = true;
    it.wait(60_001);
    expect((await it.tap()).status).toBe(200);
  });
});

describe("a tap too many", () => {
  test("at the same time is the same merge", async () => {
    const it = await given();
    const both = await Promise.all([it.tap(), it.tap()]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect(both[0]?.body).toEqual(both[1]?.body as (typeof both)[0]["body"]);
    expect(it.github.merges).toHaveLength(1);
    expect(it.step().answers).toHaveLength(1);
  });

  test("later changes nothing and asks nobody", async () => {
    const it = await given();
    await it.tap();
    it.github.lately();
    expect((await it.tap()).status).toBe(200);
    expect(it.github.lately()).toEqual([]);
    expect(it.step().answers).toHaveLength(1);
  });

  test("on what was merged elsewhere marks the step done, and does not say the Desk did it", async () => {
    const it = await given();
    Object.assign(it.pull(), { state: "closed", merged: true, merge_commit_sha: MERGE_SHA });
    const { body } = await it.tap();
    expect(body.answers).toMatchObject([
      { answer: "done", words: `${REPO} pull request 12 was merged already as c0ffee5` },
    ]);
    expect(it.github.merges).toEqual([]);
  });

  test("on what was merged with other commits leaves the step to the person", async () => {
    const it = await given();
    Object.assign(it.pull(), { state: "closed", merged: true, pushed: 1 });
    expect(await it.tap()).toMatchObject(refused("already_merged", 409, "than you were shown"));
    expect(it.shown().state).toBe("merged");
    expect(it.step().answers).toEqual([]);
  });
});

describe("when no answer comes", () => {
  test("and it was merged, the step is done", async () => {
    const it = await given();
    it.github.onMerge = () => {
      Object.assign(it.pull(), { state: "closed", merged: true, merge_commit_sha: MERGE_SHA });
      return new Response("{}", { status: 502 });
    };
    expect((await it.tap()).body.answers).toMatchObject([{ answer: "done", words: LINE }]);
  });

  test("and it was not, that is said as it is", async () => {
    const it = await given();
    it.github.onMerge = () => new Response(null, { status: 504 });
    expect(await it.tap()).toMatchObject(refused("merge_unclear", 502, "did not say"));
    expect(it.step().answers).toEqual([]);
  });
});

test("a step that was taken back or closed is not merged", async () => {
  const it = await given();
  await it.desk.bot("POST", `/api/bot/steps/${it.id}/withdraw`, {});
  expect(await it.tap()).toMatchObject(refused("withdrawn", 409, "withdrawn"));
  expect(it.github.merges).toEqual([]);
});

test("a step taken back while GitHub merges stays so, and the pull request is merged", async () => {
  const it = await given();
  it.github.onMerge = async () =>
    void (await it.desk.bot("POST", `/api/bot/steps/${it.id}/withdraw`, {}));
  const { status, body } = await it.tap();
  expect([status, body.answers]).toEqual([200, []]);
  expect(it.shown().state).toBe("merged");
});

test("the health answer says whose tokens can merge, and never one", async () => {
  const it = await given({ mode: 0o640 });
  const health = await it.desk.bot("GET", "/api/bot/health");
  expect(health.json().merging).toEqual({
    on: true,
    tokens: [{ of: "example", problem: "Others can open the file. Give it mode 600." }],
  });
  expect(health.body).not.toContain(MERGE);
  chmodSync(it.path, 0o600);
  expect(it.desk.app.merges.state().tokens).toEqual([{ of: "example", problem: null }]);
});

describe("the branch it goes into", () => {
  test("is a part of what is merged: one that changed after the look is refused", async () => {
    const it = await given();
    await it.look(headOf(12), "develop");
    // The same commits, aimed at another branch.
    it.pull().base = "main";
    const reply = await it.desk.person("POST", it.url, { sha: headOf(12), base: "develop" });
    expect([reply.statusCode, reply.json()]).toEqual([
      409,
      { error: "base_moved", message: expect.stringContaining("now goes into main, and not into") },
    ]);
    expect(it.github.merges).toEqual([]);
    expect(it.shown().merge?.base).toBe("main");
    expect((await it.tap({ base: "main" })).body.answers).toMatchObject([
      { merge: { base: "main" } },
    ]);
  });

  test("is asked for once more after the merge, since GitHub cannot be told it", async () => {
    const it = await given();
    it.github.onMerge = () => void (it.pull().base = "main");
    const { body } = await it.tap();
    expect(body.answers[0]?.merge).toMatchObject({
      base: "main",
      over: ["It was to go into develop"],
    });
  });

  test("leaves the step to the person when it was merged into another elsewhere", async () => {
    const it = await given();
    Object.assign(it.pull(), { state: "closed", merged: true, base: "main" });
    expect(await it.tap()).toMatchObject(refused("already_merged", 409, "another branch"));
    expect(it.step().answers).toEqual([]);
  });
});

describe("what the person saw", () => {
  const NEW = headOf(12, 1);
  test("is what the card first showed, and a page that opens later does not change it", async () => {
    const it = await given();
    expect(it.step().looked).toBeNull();
    const looked = { head: headOf(12), base: "develop" };
    expect((await it.look(looked.head, looked.base)).json().looked).toEqual(looked);
    // A reload or another device after a push sends what it shows, and nobody said they looked.
    expect((await it.look(NEW, "main")).json().looked).toEqual(looked);
    expect(it.step().looked).toEqual(looked);
    expect((await it.look(NEW, "main", true)).json().looked).toEqual({ head: NEW, base: "main" });
  });

  test("is all they can merge: what a page sends after a silent refresh is refused", async () => {
    const it = await given();
    await it.look(headOf(12), "develop");
    it.pull().pushed = 1;
    it.wait(60_000);
    await it.desk.app.references.look();
    expect(it.shown().merge?.head).toBe(NEW);
    const tap = () => it.desk.person("POST", it.url, { sha: NEW, base: "develop" });
    expect((await tap()).json().error).toBe("not_looked");
    expect(it.github.merges).toEqual([]);
    await it.look(NEW, "develop", true);
    expect((await tap()).statusCode).toBe(200);
  });

  test("has to be there at all", async () => {
    const it = await given();
    const reply = await it.desk.person("POST", it.url, { sha: headOf(12), base: "develop" });
    expect(reply.json().error).toBe("not_looked");
  });

  test("is the person's alone to say", async () => {
    const it = await given();
    const body = { sha: headOf(12), base: "develop", again: true };
    const reply = await it.desk.bot("PUT", `/api/steps/${it.id}/look`, body);
    expect([reply.statusCode, reply.json().error]).toEqual([403, "forbidden"]);
    expect(it.step().looked).toBeNull();
    const scripts = join(import.meta.dir, "../../skills/opsbot-desk/scripts");
    for (const name of readdirSync(scripts)) {
      expect(readFileSync(join(scripts, name), "utf8")).not.toMatch(/\/look\b/);
    }
  });

  test("is told to every open page, and only when it changes", async () => {
    const it = await given();
    const { store } = it.desk.app;
    const from = store.changesAfter(0)?.length ?? 0;
    await it.look(headOf(12), "develop");
    await it.look(headOf(12), "develop", true);
    expect(store.changesAfter(from)?.map(({ type }) => type)).toEqual(["message.changed"]);
  });
});

describe("a commit without checks", () => {
  const LINE_OF = "No checks have run on this commit";
  test("takes a second tap where workflows have run before", async () => {
    const github = testGitHub();
    github.past.add(REPO);
    const it = await given({ pull: { runs: [] }, github });
    expect(it.shown().merge?.unchecked).toBe(true);
    expect(await it.tap()).toMatchObject(refused("checks_in_the_way", 409, LINE_OF));
    expect(it.github.merges).toEqual([]);
    expect((await it.tap({ over: [LINE_OF] })).body.answers[0]?.merge?.over).toEqual([LINE_OF]);
  });

  test("takes one tap where there never was a check", async () => {
    const it = await given({ pull: { runs: [] } });
    expect(it.shown().merge?.unchecked).toBe(false);
    expect((await it.tap()).status).toBe(200);
  });

  test("takes a second one where that cannot be read", async () => {
    const github = testGitHub();
    github.forbidden = new RegExp(`/commits/${BASE_SHA}/`);
    const it = await given({ pull: { runs: [] }, github });
    expect(await it.tap()).toMatchObject(refused("checks_in_the_way", 409, LINE_OF));
  });

  test("is not asked about the past where the person cannot merge", async () => {
    const env = { DESK_GITHUB_MERGE_TOKEN_FILES: "" };
    const it = await given({ pull: { runs: [] }, env });
    expect(it.github.lately().filter((line) => line.includes(BASE_SHA))).toEqual([]);
  });
});

test.each<[string, Partial<FakePull>, string]>([
  [
    "a reviewer who asked for changes",
    { reviews: [{ user: { id: 1 }, state: "CHANGES_REQUESTED" }] },
    "A reviewer asked for changes",
  ],
  ["checks that were all skipped", { runs: [run("Lint", "skipped")] }, "Every check was skipped"],
])("%s takes a second tap", async (_, pull, line) => {
  const it = await given({ pull });
  expect(await it.tap()).toMatchObject(refused("checks_in_the_way", 409, line));
  expect((await it.tap({ over: [line] })).status).toBe(200);
});

test("reviews that cannot be read take a second tap", async () => {
  const github = testGitHub();
  github.forbidden = /reviews/;
  const it = await given({ github });
  expect(await it.tap()).toMatchObject(refused("checks_in_the_way", 409, "may be reviews"));
});

test("the log and the answer say what was merged, over what, and for whom", async () => {
  const it = await given({ pull: { runs: [run(`Lint ${SECRET}`, "failure")] } });
  await it.tap({ over: inTheWay(it.shown()) });
  const merge = {
    repo: REPO,
    number: 12,
    head: headOf(12),
    base: "develop",
    over: ["Lint [token] failed"],
  };
  expect(it.step().answers).toMatchObject([
    { by: "sam@example.com", merge: { ...merge, commit: MERGE_SHA } },
  ]);
  const logged = it.lines.map((line) => JSON.parse(line)).filter(({ over }) => over);
  const facts = { step: it.id, by: "sam@example.com", ...merge };
  expect(logged).toMatchObject([
    { ...facts, msg: "github: the person asked for a merge" },
    { ...facts, commit: MERGE_SHA, msg: "github: merged" },
  ]);
  expect(it.lines.join("")).not.toContain(SECRET);
});

test("a merge that GitHub refused is in the log as well", async () => {
  const it = await given();
  it.github.onMerge = () => Response.json({ message: "No" }, { status: 405 });
  await it.tap();
  expect(it.lines.map((line) => JSON.parse(line)).filter(({ over }) => over)).toMatchObject([
    { msg: "github: the person asked for a merge" },
    { msg: "github: no merge was confirmed", status: 405, head: headOf(12), base: "develop" },
  ]);
});
