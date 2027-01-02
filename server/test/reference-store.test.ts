import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DetailedReference, Message, Reference, YourStep } from "../src/api.ts";
import { MERGES_PER_MINUTE } from "../src/merges.ts";
import { inTheWay } from "../src/references/in-the-way.ts";
import { LONGEST_BODY } from "../src/references/github.ts";
import { type FakePull, MERGE_SHA, TOKEN, headOf, testGitHub } from "./fake-github.ts";
import { ME, TestDesk, tempDir, testConfig } from "./helpers.ts";

/*
 * The one place where it is kept how pull requests and issues stand, and what goes through it: the
 * reader, a merge from a step, a merge from a card of a message, and the details the person asks for.
 */

const MERGE = "made-up-merge-token-9876543210";
const REPO = "example/trail";
const at = (n: number, repo = REPO) => `https://github.com/${repo}/pull/${n}`;
const run = (name: string, conclusion: string | null) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const GREEN = [run("Lint", "success")];
/** What the card shows of it at first. */
const SHOWN = { sha: headOf(12), base: "develop" };

interface Refusal {
  error: string;
  message: string;
}
const refused = (error: string, status: number, message: string) => ({
  status,
  body: { error, message: expect.stringContaining(message) },
});

interface Given {
  pull?: Partial<FakePull> | null;
  text?: string;
  env?: Record<string, string>;
  file?: string;
  github?: ReturnType<typeof testGitHub>;
}

/** A Desk with a message that names a pull request, and a step in another thread that leads to it. */
async function given({
  pull,
  text = `See ${at(12)}`,
  env,
  file = MERGE,
  github = testGitHub(),
}: Given = {}) {
  let now = Date.parse("2026-01-05T17:00:00Z");
  github.mergeToken = MERGE;
  if (pull !== null) {
    github.pulls.set(`${REPO}#12`, { title: "Night colors", runs: GREEN, ...pull });
  }
  const path = join(tempDir(), "merge");
  writeFileSync(path, file, { mode: 0o600 });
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
  const { store, references } = desk.app;
  const said = await desk.say("Is the map ready?");
  const named = (await desk.post(said, { text })).json() as Message;
  const asked = await desk.say("And the step?");
  const reply = await desk.post(asked, {
    cards: [{ kind: "step", title: "Merge it", why: "I may not.", link: at(12) }],
  });
  const [put] = (reply.json() as Message).cards;
  if (put?.kind !== "step") throw new Error(reply.body);
  await references.look();
  const shown = (number = 12, repo = REPO) => store.references.find({ repo, number }) as Reference;
  const url = `/api/references/${shown().id}`;
  return {
    desk,
    store,
    github,
    references,
    lines,
    path,
    url,
    shown,
    named,
    said,
    asked,
    wait: (ms: number) => void (now += ms),
    now: () => now,
    pull: () => github.pulls.get(`${REPO}#12`) as FakePull,
    step: (): YourStep => store.step(put.step.id),
    /** How it stands by the card of the message, and by what the message with the step brings along. */
    everywhere() {
      const [card] = store.message(named.thread, named.id).cards;
      const [there] = store.message(put.step.thread, put.step.message).references;
      return [card?.kind === "reference" && card.reference.state, there?.state];
    },
    look: (sha: string, base: string, again = false) =>
      desk.person("PUT", `${url}/look`, { sha, base, again }),
    async tap(body: { sha?: string; base?: string; over?: string[] } = {}) {
      const { sha = headOf(12), base = "develop" } = body;
      await desk.person("PUT", `${url}/look`, { sha, base, again: true });
      const answer = await desk.person("POST", `${url}/merge`, { ...body, sha, base });
      return { status: answer.statusCode, body: answer.json() as Reference & Refusal };
    },
    async tapStep() {
      const to = `/api/steps/${put.step.id}`;
      await desk.person("PUT", `${to}/look`, SHOWN);
      return (await desk.person("POST", `${to}/merge`, SHOWN)).statusCode;
    },
    async detail(id = shown().id) {
      const reply = await desk.person("GET", `/api/references/${id}`);
      return { status: reply.statusCode, ...(reply.json() as DetailedReference) };
    },
  };
}

describe("one place for how an item stands", () => {
  test("what one writes, every card of it reads, and each thread that names it is told once", async () => {
    const it = await given();
    expect(it.everywhere()).toEqual(["open", "open"]);
    const from = it.store.latestCursor();
    it.pull().draft = true;
    it.wait(60_000);
    await it.references.look();
    expect(it.everywhere()).toEqual(["draft", "draft"]);
    const told = it.store.changesAfter(from)?.map(({ type, subjects }) => [type, subjects.thread]);
    expect(told?.toSorted()).toEqual(
      [it.named.thread, it.asked.thread].toSorted().map((thread) => ["reference.changed", thread]),
    );
  });

  test.each(["step", "card"])(
    "a merge from the %s is written at once, before GitHub is read again",
    async (from) => {
      const it = await given();
      const before = it.store.latestCursor();
      it.github.lately();
      /** What GitHub had been asked when the cards first said that it was merged. */
      let asked: string[] = [];
      const stop = it.store.onChange(() => {
        if (asked.length === 0 && it.shown().state === "merged") asked = it.github.lately();
      });
      expect(from === "step" ? await it.tapStep() : (await it.tap()).status).toBe(200);
      stop();
      expect(asked.at(-1)).toBe(`200 /repos/${REPO}/pulls/12/merge`);
      expect(it.everywhere()).toEqual(["merged", "merged"]);
      const told = it.store
        .changesAfter(before)
        ?.filter(({ type }) => type === "reference.changed");
      expect(new Set(told?.map(({ subjects }) => subjects.thread))).toEqual(
        new Set([it.named.thread, it.asked.thread]),
      );
    },
  );

  test("a merge keeps the title and the details, and then has those that GitHub says", async () => {
    const it = await given({ pull: { body: "As it was" } });
    it.store.references.merged(it.shown().id, MERGE_SHA);
    expect(it.shown()).toMatchObject({ state: "merged", title: "Night colors", merge: null });
    expect(it.store.references.detail(it.shown().id)?.detail?.body).toBe("As it was");
  });

  test("the reader does not take back a merge, whenever its answer comes", async () => {
    const it = await given();
    const { id } = it.shown();
    // It asked before the merge, and hears that it is open after it.
    const asked = it.store.references.ask();
    const kept = it.store.references.kept(id);
    const { type, title, checks, review, opened_at } = it.shown();
    const old = { type, title, checks, review, opened_at, state: "open" } as const;
    expect((await it.tap()).status).toBe(200);
    it.store.references.record(id, old, kept?.seen ?? {}, () => 0, asked);
    it.store.references.lose(id, asked);
    expect(it.everywhere()).toEqual(["merged", "merged"]);
    // Nor does one that asks afterwards and is told what GitHub knew before.
    it.store.references.record(id, old, kept?.seen ?? {}, () => 0);
    expect(it.shown().state).toBe("merged");
  });

  test("an answer that was asked for earlier never replaces a later one", async () => {
    const it = await given();
    const { id, type, checks, review, opened_at } = it.shown();
    const facts = { type, checks, review, opened_at, state: "open" } as const;
    const { references } = it.store;
    const [first, second] = [references.ask(), references.ask()];
    references.record(id, { ...facts, title: "Second" }, {}, () => null, second);
    const { rev } = it.shown();
    references.record(id, { ...facts, title: "First" }, {}, () => null, first);
    references.lose(id, first);
    expect(it.shown()).toMatchObject({ title: "Second", state: "open", rev });
    references.record(id, { ...facts, title: "Third" }, {}, () => null);
    expect(it.shown().title).toBe("Third");
  });

  test("a look of the reader that is under way while it is merged changes nothing", async () => {
    const it = await given();
    it.wait(60_000);
    // The reader and the merge at the same time, in whatever order GitHub answers.
    const [, { status }] = await Promise.all([it.references.look(), it.tap()]);
    expect(status).toBe(200);
    it.wait(60_000);
    await it.references.look();
    expect(it.everywhere()).toEqual(["merged", "merged"]);
  });

  test("a merge reaches an address from before the repository was renamed", async () => {
    const github = testGitHub();
    github.moved.set("example/path", REPO);
    const it = await given({ github, text: `${at(12)} was ${at(12, "example/path")}` });
    expect(it.shown(12, "example/path")).toMatchObject({ state: "open", merge: { repo: REPO } });
    expect((await it.tap()).status).toBe(200);
    expect(it.shown(12, "example/path").state).toBe("merged");
  });
});

describe("a merge from the card of a message", () => {
  test("is a merge commit of what was shown, and leaves the step to the person", async () => {
    const it = await given();
    const { status, body } = await it.tap();
    expect([status, body.state, body.id]).toEqual([200, "merged", it.shown().id]);
    expect(it.github.merges).toEqual([
      {
        path: `/repos/${REPO}/pulls/12/merge`,
        body: { sha: headOf(12), merge_method: "merge" },
        token: MERGE,
      },
    ]);
    expect(it.step().answers).toEqual([]);
    // The bot is woken for a message and for an answer, and this is neither.
    const wakes = (await it.desk.wakeLines()).map((line) => JSON.parse(line));
    expect(wakes.some((line) => "step" in line)).toBe(false);
  });

  test("is in the log in full, and no token is", async () => {
    const it = await given({ pull: { runs: [run("Lint", "failure")] } });
    expect((await it.tap({ over: inTheWay(it.shown()) })).status).toBe(200);
    const facts = {
      reference: it.shown().id,
      by: ME["tailscale-user-login"],
      repo: REPO,
      number: 12,
      head: headOf(12),
      base: "develop",
      over: ["Lint failed"],
    };
    const logged = it.lines.map((line) => JSON.parse(line)).filter(({ over }) => over);
    expect(logged).toMatchObject([
      { ...facts, msg: "github: the person asked for a merge" },
      { ...facts, commit: MERGE_SHA, msg: "github: merged" },
    ]);
    const all = it.lines.join("");
    for (const secret of [MERGE, TOKEN, it.path]) expect(all).not.toContain(secret);
  });

  test.each<[string, Given, ReturnType<typeof refused>]>([
    ["conflicts", { pull: { mergeable: false } }, refused("not_mergeable", 409, "conflicts")],
    [
      "the rules of the branch",
      { pull: { mergeable_state: "blocked" } },
      refused("not_mergeable", 409, "rules of the branch"),
    ],
    [
      "a branch that is behind",
      { pull: { mergeable_state: "behind" } },
      refused("not_mergeable", 409, "brought up to date"),
    ],
    ["a draft", { pull: { draft: true } }, refused("not_mergeable", 409, "draft")],
    [
      "one that is closed",
      { pull: { state: "closed" } },
      refused("not_mergeable", 409, "closed without merging"),
    ],
    [
      "no token for its owner",
      { env: { DESK_GITHUB_MERGE_TOKEN_FILES: "" } },
      refused("merge_off", 409, "no token to merge this with"),
    ],
    [
      "the token that reads",
      { file: TOKEN },
      refused("merge_off", 409, "the token that the Desk reads with"),
    ],
    [
      "a server that is not set apart as it should be",
      { env: { DESK_APPROVALS: "separate" } },
      refused("merge_off", 409, "Approvals are off"),
    ],
    [
      "a check that failed",
      { pull: { runs: [run("Lint", "failure")] } },
      refused("checks_in_the_way", 409, "Lint failed"),
    ],
    [
      "a check that runs",
      { pull: { runs: [run("Lint", null)] } },
      refused("checks_in_the_way", 409, "Lint has not finished"),
    ],
  ])("is refused with %s", async (_, how, answer) => {
    const it = await given(how);
    expect(await it.tap()).toMatchObject(answer);
    expect(it.github.merges).toEqual([]);
  });

  test("is refused without checks on the commit, unless the person was told", async () => {
    const github = testGitHub();
    github.past.add(REPO);
    const it = await given({ pull: { runs: [] }, github });
    expect(await it.tap()).toMatchObject(refused("checks_in_the_way", 409, "No checks have run"));
    expect(it.github.merges).toEqual([]);
    expect((await it.tap({ over: inTheWay(it.shown()) })).status).toBe(200);
  });

  test("is refused for an issue", async () => {
    const github = testGitHub();
    github.issues.set(`${REPO}#7`, { title: "Too dark" });
    const it = await given({ github, text: `${at(12)} https://github.com/${REPO}/issues/7` });
    expect(it.shown(7)).toMatchObject({ type: "issue", state: "open", merge: null });
    const url = `/api/references/${it.shown(7).id}`;
    await it.desk.person("PUT", `${url}/look`, { sha: headOf(7), base: "develop" });
    const reply = await it.desk.person("POST", `${url}/merge`, { sha: headOf(7), base: "develop" });
    expect([reply.statusCode, reply.json().error]).toEqual([409, "no_pull_request"]);
    expect(it.github.merges).toEqual([]);
  });

  test("is refused when it has new commits, or goes into another branch, since the look", async () => {
    const it = await given();
    it.pull().pushed = 1;
    expect(await it.tap()).toMatchObject(refused("head_moved", 409, "new commits"));
    it.pull().base = "main";
    expect(await it.tap({ sha: headOf(12, 1) })).toMatchObject(
      refused("base_moved", 409, "now goes into main, and not into develop"),
    );
    expect(it.github.merges).toEqual([]);
    expect(it.shown().merge).toMatchObject({ head: headOf(12, 1), base: "main" });
  });

  test("is only of what the person said they saw, which a page that refreshes cannot say", async () => {
    const it = await given();
    const merge = (sha: string) =>
      it.desk.person("POST", `${it.url}/merge`, { sha, base: "develop" });
    expect((await merge(headOf(12))).json().error).toBe("not_looked");
    const looked = { head: headOf(12), base: "develop" };
    expect((await it.look(headOf(12), "develop")).json().looked).toEqual(looked);
    it.pull().pushed = 1;
    it.wait(60_000);
    await it.references.look();
    expect((await it.look(headOf(12, 1), "develop")).json().looked).toEqual(looked);
    expect((await merge(headOf(12, 1))).json().error).toBe("not_looked");
    expect(it.github.merges).toEqual([]);
    // What was seen on a step is the step's, and that on the card the card's.
    expect(it.step().looked).toBeNull();
    await it.look(headOf(12, 1), "develop", true);
    expect((await merge(headOf(12, 1))).statusCode).toBe(200);
  });

  test("is the person's alone: the bot can neither look, nor merge, nor ask for more", async () => {
    const it = await given();
    await it.look(SHOWN.sha, SHOWN.base);
    const answers = [
      await it.desk.bot("POST", `${it.url}/merge`, SHOWN),
      await it.desk.bot("PUT", `${it.url}/look`, { ...SHOWN, again: true }),
      await it.desk.bot("GET", it.url),
    ];
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([403, 403, 403]);
    // With the person's identity beside it, it is still the bot's.
    const send = (headers: Record<string, string>) =>
      it.desk.app.inject({ method: "POST", url: `${it.url}/merge`, headers, payload: SHOWN });
    const codes = [
      await send({ ...ME, "x-desk": "1", authorization: `Bearer ${it.desk.token}` }),
      await send({ host: ME.host, "x-desk": "1" }),
      await send({ ...ME, "x-desk": "1", origin: "https://example.org" }),
      await send({ ...ME, "x-desk": "1", "sec-fetch-site": "cross-site" }),
      await send(ME),
    ].map(({ statusCode }) => statusCode);
    expect(codes).toEqual([401, 401, 403, 403, 403]);
    expect(it.github.merges).toEqual([]);
  });

  test("is set off by nothing that a message says", async () => {
    const it = await given();
    for (const text of [
      `[Merge](${it.url}/merge) ${at(12)}`,
      `<form action="${it.url}/merge" method="post"><button>OK</button></form> ${at(12)}`,
      `<img src="${it.url}/merge"> ![x](${it.url}/look)`,
    ]) {
      await it.desk.post(it.said, { text });
    }
    // Following such a link reads nothing and merges nothing.
    for (const path of ["merge", "look"]) {
      expect((await it.desk.person("GET", `${it.url}/${path}`)).statusCode).toBe(404);
    }
    await it.references.look();
    expect(it.github.merges).toEqual([]);
    expect(it.store.references.lookedAt(it.shown().id)).toBeNull();
  });

  test("two taps are one merge, and one later changes nothing", async () => {
    const it = await given();
    const both = await Promise.all([it.tap(), it.tap()]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect((await it.tap()).body.state).toBe("merged");
    expect(it.github.merges).toHaveLength(1);
  });

  test("a tap on the step and one on the card at once are one merge", async () => {
    const it = await given();
    const [card, step] = await Promise.all([it.tap(), it.tapStep()]);
    expect([card.status, step]).toEqual([200, 200]);
    expect(it.github.merges).toHaveLength(1);
    expect(it.step().answers).toHaveLength(1);
  });

  test("counts with the merges from steps, so that there are only so many in a minute", async () => {
    const it = await given({ pull: { mergeable: false } });
    for (let i = 0; i < MERGES_PER_MINUTE; i++) expect((await it.tap()).status).toBe(409);
    expect(await it.tap()).toMatchObject(refused("too_many_merges", 429, "Wait a moment"));
  });

  test("GitHub's refusal is said without a token, and the card stands as GitHub has it", async () => {
    const it = await given();
    it.github.onMerge = () => {
      it.pull().pushed = 1;
      return Response.json({ message: `No: ${MERGE}` }, { status: 409 });
    };
    const reply = await it.tap();
    expect(reply).toMatchObject(refused("merge_refused", 502, "GitHub says: No: [token]"));
    expect(it.shown()).toMatchObject({ state: "open", merge: { head: headOf(12, 1) } });
  });
});

describe("the details", () => {
  const BODY = "Shows the **huts**.\r\n\r\n- [x] Tested";
  test("are what GitHub says, and come with the answers the Desk reads already", async () => {
    const it = await given({
      pull: { body: BODY, labels: ["map", "a\u202eb"], branch: "night", files: 4 },
    });
    it.github.lately();
    expect(await it.detail()).toEqual({
      status: 200,
      reference: it.shown(),
      detail: {
        author: "kim-example",
        from: "night",
        into: "develop",
        updated_at: "2026-01-04T09:30:00Z",
        labels: ["map", "a b"],
        body: "Shows the **huts**.\n\n- [x] Tested",
        is_cut: false,
        changes: { files: 4, added: 42, removed: 7 },
      },
      problem: null,
    });
    expect(it.github.lately()).toEqual([]);
  });

  test("are read again when they are older than a minute, and go through the same place", async () => {
    const it = await given({ pull: { body: "Old" } });
    Object.assign(it.pull(), { body: "New", draft: true });
    it.wait(61_000);
    const [one, other] = await Promise.all([it.detail(), it.detail()]);
    expect([one.detail?.body, other.detail?.body]).toEqual(["New", "New"]);
    // Asked for twice at once, it is one look.
    const pulls = it.github.lately().filter((line) => line.endsWith("/pulls/12"));
    expect(pulls.length).toBeLessThanOrEqual(2);
    expect(it.everywhere()).toEqual(["draft", "draft"]);
  });

  test("of one from a fork name the fork, and a long description is cut", async () => {
    const body = "x".repeat(LONGEST_BODY + 5);
    const { detail } = await (await given({ pull: { body, fork: "kim/trail" } })).detail();
    expect(detail).toMatchObject({ from: "kim/trail:feat/night", is_cut: true });
    expect(detail?.body).toHaveLength(LONGEST_BODY);
  });

  test("of an issue have no branches and no files", async () => {
    const github = testGitHub();
    const labels = [{ name: "night" }];
    github.issues.set(`${REPO}#7`, { title: "Too dark", body: "At **night**", labels });
    const it = await given({ github, text: `${at(12)} https://github.com/${REPO}/issues/7` });
    expect((await it.detail(it.shown(7).id)).detail).toMatchObject({
      from: null,
      into: null,
      changes: null,
      labels: ["night"],
      body: "At **night**",
    });
  });

  test("of a merged one are still there, and are read once more when they are not", async () => {
    const it = await given({ pull: { body: BODY } });
    await it.tap();
    expect((await it.detail()).detail?.changes?.files).toBe(3);
    // As a version before this left it.
    const { type, title, opened_at } = it.shown();
    const facts = { type, title, opened_at, state: "merged", checks: null, review: null } as const;
    it.store.references.record(it.shown().id, facts, {}, () => null);
    expect(it.store.references.detail(it.shown().id)?.detail).toBeNull();
    expect((await it.detail()).detail?.author).toBe("kim-example");
  });

  test("stay as they were when GitHub does not answer, and that is said", async () => {
    const it = await given({ pull: { body: "Kept" } });
    it.wait(61_000);
    await it.references.look();
    it.wait(61_000);
    it.github.refusals.push(
      ...Array.from({ length: 9 }, () => new Response(`{"message":"${TOKEN}"}`, { status: 500 })),
    );
    const { status, detail, problem } = await it.detail();
    expect([status, detail?.body, problem]).toEqual([200, "Kept", "GitHub answered 500."]);
  });

  test("of an item without a token to read it are not there, and say why", async () => {
    const it = await given({ env: { DESK_GITHUB_TOKEN: "" } });
    expect(await it.detail()).toMatchObject({
      status: 200,
      detail: null,
      problem: expect.stringContaining("no token"),
    });
  });

  test("keep to the minute's share of requests", async () => {
    const it = await given();
    for (let i = 20; i < 50; i++) it.github.pulls.set(`${REPO}#${i}`, { title: "A", runs: GREEN });
    const many = Array.from({ length: 30 }, (_, i) => at(20 + i));
    for (const some of [many.slice(0, 15), many.slice(15)]) {
      await it.desk.post(it.said, { text: some.join(" ") });
    }
    await it.references.look();
    const before = it.github.asked.length;
    const last = [...Array(30).keys()]
      .map((i) => it.shown(20 + i))
      .find(({ state }) => state === "unknown");
    const { detail, problem } = await it.detail(last?.id);
    expect([detail, problem]).toEqual([null, expect.stringContaining("Try again in a minute")]);
    expect(it.github.asked.length).toBe(before);
  });

  test("are not there for an item that is not", async () => {
    const it = await given();
    expect((await it.detail("0".repeat(20))).status).toBe(404);
  });
});
