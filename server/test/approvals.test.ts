import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BotUser,
  findUser,
  firstWritable,
  isShutOff,
  problemsHere,
} from "../src/separation.ts";
import { BOT_USER, PHONE_HEADER, apartDesk, asks } from "./apart.ts";
import { PERSON, TestDesk, tempDir, testConfig } from "./helpers.ts";

const TIME = 20_000;

/** A record changed by hand and committed, as anything that can write to the repository could. */
function forge(repo: string, git: (...args: string[]) => string, file: string, text: string) {
  git("checkout", "-qf", "desk", "--", ".");
  mkdirSync(join(repo, "approvals"), { recursive: true });
  writeFileSync(join(repo, "approvals", file), text);
  git("add", "approvals");
  git("-c", "user.name=bot", "-c", "user.email=bot@example.com", "commit", "-qm", "forged");
}

describe("asking and answering", () => {
  test(
    "approving two of three writes one record with three decisions, in one commit by the person",
    async () => {
      const it = await apartDesk();
      const { app, desk, git } = it;
      const { request, message } = await it.ask();
      const before = Number(git("rev-list", "--count", "desk"));

      const page = app.store.messages(message.thread);
      expect(page.messages.at(-1)).toMatchObject({
        id: request.message,
        author: "bot",
        answers: [message.id],
        cards: [{ kind: "approval", request: { id: request.id, answer: null } }],
      });
      expect(desk.pushed).toEqual([]);

      const reply = await it.answer(request, [true, true, false], "Not the archive yet");
      expect(reply.statusCode).toBe(200);
      expect(reply.json().answer).toMatchObject({
        by: PERSON,
        words: "Not the archive yet",
        actions: {
          1: { decision: "approved" },
          2: { decision: "approved" },
          3: { decision: "declined" },
        },
      });
      expect(Number(git("rev-list", "--count", "desk"))).toBe(before + 1);
      expect(git("log", "-1", "--format=%an|%ae|%cn")).toBe(`Sam Example|${PERSON}|Desk`);
      expect(git("show", "--name-only", "--format=", "desk")).toBe(`approvals/${request.id}.toml`);
      const record = git("show", `desk:approvals/${request.id}.toml`);
      expect(record.match(/^decision = "approved"$/gm)).toHaveLength(2);
      expect(record.match(/^decision = "declined"$/gm)).toHaveLength(1);
      expect(record).toContain(`thread = "${message.thread}"`);
    },
    TIME,
  );

  test(
    "every action is answered once, and a card is answered once",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask();
      expect((await it.answer(request, [true])).statusCode).toBe(400);
      const twice = { action: "1", decision: "approved" };
      const url = `/api/approvals/${request.id}/answer`;
      for (const decisions of [
        [twice, twice, twice],
        [twice, { ...twice, action: "2" }, { ...twice, action: "4" }],
      ]) {
        expect((await it.person("POST", url, { decisions })).statusCode).toBe(400);
      }
      expect(it.app.store.approvalRequest(request.id).answer).toBeNull();
      const both = await Promise.all([
        it.answer(request, [true, true, true]),
        it.answer(request, [false, false, false]),
      ]);
      expect(both.map((reply) => reply.statusCode).toSorted()).toEqual([200, 409]);
    },
    TIME,
  );

  test(
    "a request follows the rules of any post: it names what it answers, and a stop holds",
    async () => {
      const it = await apartDesk();
      const { message } = await it.ask();
      const url = `/api/bot/threads/${message.thread}/approvals`;
      const body = { why: "Now", actions: asks(1) };
      const unnamed = await it.desk.bot("POST", url, body);
      expect(unnamed.json().error).toBe("answers_required");
      const live = await it.desk.post(message, { step: "Building" });
      it.app.store.stop(message.thread, live.json().id);
      const stopped = await it.desk.bot("POST", url, { ...body, answers: message.id });
      expect(stopped.json().error).toBe("stopped");
    },
    TIME,
  );

  test(
    "what will be sent is a file on the card's message, and a card cannot be posted as a card",
    async () => {
      const it = await apartDesk();
      const draft = (await it.desk.upload("draft.md", Buffer.from("Dear client"), "bot")).json();
      const { request, message } = await it.ask([{ ...asks(1)[0], show: { file: draft.id } }]);
      const posted = it.app.store.message(message.thread, request.message);
      expect(posted.files).toMatchObject([{ id: draft.id, name: "draft.md" }]);
      const card = { kind: "approval", request: request.id };
      expect((await it.desk.post(message, { cards: [card] })).statusCode).toBe(400);
    },
    TIME,
  );

  test(
    "“yes, go ahead” in the thread creates no approval",
    async () => {
      const it = await apartDesk();
      const { request, message } = await it.ask(asks(1));
      const before = it.git("rev-parse", "desk");
      const said = await it.person("POST", `/api/threads/${message.thread}/messages`, {
        text: "yes, go ahead. Approved!",
        key: crypto.randomUUID(),
      });
      expect(said.statusCode).toBe(201);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({
        ok: false,
        code: "unanswered",
      });
      expect(await it.check({ kind: "deploy.site", target: "production" })).toMatchObject({
        ok: false,
        code: "none",
      });
      expect(it.git("rev-parse", "desk")).toBe(before);
      expect(it.app.store.approvalRecords()).toEqual([]);
    },
    TIME,
  );
});

describe("the check", () => {
  test(
    "says yes with the record's id, and no with the reason",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask();
      await it.answer(request, [true, true, false]);
      const yes = { ok: true, approval: request.id, standing: false, action: "1" };
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject(yes);
      expect(await it.check({ kind: "deploy.site", target: "production" })).toMatchObject(yes);
      for (const [question, code] of [
        [{ request: request.id, action: "3" }, "declined"],
        [{ kind: "files.delete", target: "archive" }, "declined"],
        [{ request: request.id, action: "4" }, "not_on_card"],
        [{ request: "0".repeat(20), action: "1" }, "unknown"],
        [{ kind: "deploy.site", target: "staging" }, "none"],
      ] as const) {
        const verdict = await it.check(question);
        expect(verdict).toEqual({ ok: false, code, reason: expect.any(String) });
      }
    },
    TIME,
  );

  test(
    "a used approval is spent, however it came out, and is spent once",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(2));
      await it.answer(request, [true, false]);
      const use = { approval: request.id, action: "1", ok: false, outcome: "The build broke" };
      const both = await Promise.all([it.used(use), it.used(use)]);
      expect(both.map((reply) => reply.statusCode).toSorted()).toEqual([200, 409]);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ code: "spent" });
      expect(await it.check({ kind: "deploy.site", target: "production" })).toMatchObject({
        code: "spent",
      });
      expect((await it.used({ ...use, action: "2" })).json().error).toBe("not_approved");
      const record = it.git("show", `desk:approvals/${request.id}.toml`);
      expect(record).toContain('outcome = "The build broke"');
      expect(it.git("log", "-1", "--format=%an")).toBe("Assistant");
      expect(it.app.store.approvalRequest(request.id).answer?.actions[1]?.used?.ok).toBe(false);
    },
    TIME,
  );

  test(
    "an approval with a fingerprint covers that exact thing",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask([{ ...asks(1)[0], fingerprint: "sha256:aaaa" }]);
      await it.answer(request, [true]);
      const byAction = { request: request.id, action: "1" };
      const byKind = { kind: "deploy.site", target: "production" };
      for (const question of [byAction, byKind]) {
        expect(await it.check({ ...question, fingerprint: "sha256:aaaa" })).toMatchObject({
          ok: true,
        });
        expect(await it.check({ ...question, fingerprint: "sha256:bbbb" })).toMatchObject({
          code: "changed",
        });
        expect(await it.check(question)).toMatchObject({ code: "fingerprint_needed" });
      }
    },
    TIME,
  );

  test(
    "an approval past its end does not match, and a card past its end cannot be answered",
    async () => {
      let ahead = 0;
      const it = await apartDesk({ now: () => new Date(Date.now() + ahead) });
      const ends = new Date(Date.now() + 3_600_000).toISOString();
      const { request } = await it.ask(asks(1), { ends });
      const { request: late } = await it.ask(asks(1), { ends });
      await it.answer(request, [true]);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });
      ahead = 3_600_000;
      for (const question of [
        { request: request.id, action: "1" },
        { request: late.id, action: "1" },
        { kind: "deploy.site", target: "production" },
      ]) {
        expect(await it.check(question)).toMatchObject({ ok: false, code: "expired" });
      }
      const refused = await it.answer(late, [true]);
      expect(refused.json().error).toBe("ended");
      const past = new Date(Date.now() - 1000).toISOString();
      await expect(it.ask(asks(1), { ends: past })).rejects.toThrow("passed already");
    },
    TIME,
  );

  test(
    "a record written straight into the repository counts for nothing",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(2));
      await it.answer(request, [true, false]);
      const record = it.git("show", `desk:approvals/${request.id}.toml`);

      // A decision turned round, which spoils the whole record.
      const turned = record.replace('decision = "declined"', 'decision = "approved"');
      forge(it.repo, it.git, `${request.id}.toml`, turned);
      expect(await it.check({ request: request.id, action: "2" })).toMatchObject({
        code: "declined",
      });
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({
        code: "record_changed",
      });
      const use = { approval: request.id, action: "1", ok: true, outcome: "Done" };
      expect((await it.used(use)).json().error).toBe("record_changed");

      // Put back as it was, it counts again.
      forge(it.repo, it.git, `${request.id}.toml`, `${record}\n`);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });

      // A record of something that was never asked.
      const other = "a".repeat(20);
      forge(
        it.repo,
        it.git,
        `${other}.toml`,
        record.replaceAll(request.id, other).replaceAll("deploy.site", "deploy.api"),
      );
      expect(await it.check({ request: other, action: "1" })).toMatchObject({ code: "unknown" });
      expect(await it.check({ kind: "deploy.api", target: "production" })).toMatchObject({
        code: "none",
      });
    },
    TIME,
  );

  test(
    "a write that gets only as far as the repository is no approval, and can be made again",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(1));
      const { store } = it.app;
      const log = store.logApprovals.bind(store);
      store.logApprovals = () => {
        throw new Error("the disk is full");
      };
      expect((await it.answer(request, [true])).statusCode).toBe(500);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({
        code: "unanswered",
      });
      store.logApprovals = log;
      expect((await it.answer(request, [true])).statusCode).toBe(200);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });
    },
    TIME,
  );
});

describe("standing approvals", () => {
  test(
    "cover later actions of the kind and target, count their uses, and end on the page",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(2));
      const ends = new Date(Date.now() + 86_400_000).toISOString();
      const before = Number(it.git("rev-list", "--count", "desk"));
      await it.answer(request, [{ ends }, { any_target: true }]);
      expect(Number(it.git("rev-list", "--count", "desk"))).toBe(before + 1);
      const list = async () =>
        (await it.person("GET", "/api/approvals/standing")).json().standing as {
          id: string;
          kind: string;
        }[];
      const all = await list();
      expect(all).toMatchObject([
        { kind: "email.send", targets: null, uses: [], intact: true },
        { kind: "deploy.site", targets: ["production"], ends, uses: [], intact: true },
      ]);
      const [mail, deploy] = all.map(({ id }) => id);

      const question = { kind: "deploy.site", target: "production" };
      const yes = { ok: true, approval: deploy, standing: true };
      expect(await it.check({ ...question, fingerprint: "anything" })).toMatchObject(yes);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject(yes);
      expect(await it.check({ ...question, target: "staging" })).toMatchObject({
        code: "other_target",
      });
      expect(await it.check({ kind: "email.send", target: "ash@example.com" })).toMatchObject({
        approval: mail,
      });

      const use = { approval: deploy, target: "production", ok: true, outcome: "Deployed" };
      expect((await it.used(use)).json()).toMatchObject({ standing: true, uses: 1 });
      expect((await it.used(use)).json()).toMatchObject({ uses: 2 });
      expect((await it.used({ ...use, target: "staging" })).statusCode).toBe(409);
      expect(await it.check(question)).toMatchObject(yes);
      expect((await list())[1]).toMatchObject({ uses: [{ outcome: "Deployed" }, {}] });

      const end = `/api/approvals/standing/${deploy}/end`;
      expect((await it.desk.bot("POST", end)).statusCode).toBe(403);
      expect((await it.person("POST", end)).statusCode).toBe(200);
      expect(it.git("log", "-1", "--format=%an")).toBe("Sam Example");
      for (const asked of [question, { request: request.id, action: "1" }]) {
        expect(await it.check(asked)).toMatchObject({ ok: false, code: "ended" });
      }
    },
    TIME,
  );

  test(
    "a later action of the kind on a card of its own is single-use, and goes first",
    async () => {
      const it = await apartDesk();
      const first = await it.ask(asks(1));
      await it.answer(first.request, [{}]);
      const second = await it.ask(asks(1));
      await it.answer(second.request, [true]);
      const question = { kind: "deploy.site", target: "production" };
      expect(await it.check(question)).toMatchObject({ approval: second.request.id });
      await it.used({ approval: second.request.id, action: "1", ok: true, outcome: "Done" });
      expect(await it.check(question)).toMatchObject({ ok: true, standing: true });
    },
    TIME,
  );
});

describe("who may answer", () => {
  test(
    "the bot's credential cannot, at either door",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(1));
      const url = `/api/approvals/${request.id}/answer`;
      const body = { decisions: [{ action: "1", decision: "approved" }] };
      expect((await it.desk.bot("POST", url, body)).statusCode).toBe(403);
      const reply = await fetch(`http://127.0.0.1:${it.port}${url}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${it.desk.token}`,
          "content-type": "application/json",
          "x-desk": "1",
        },
        body: JSON.stringify(body),
      });
      expect(reply.status).toBe(403);
      expect(it.app.store.approvalRequest(request.id).answer).toBeNull();
    },
    TIME,
  );

  test(
    "the bot's port takes the person's identity from nobody, and the proxy does not give it one",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(1));
      const path = `/api/approvals/${request.id}/answer`;
      const forged = {
        method: "POST",
        headers: {
          "tailscale-user-login": PERSON,
          "content-type": "application/json",
          "x-desk": "1",
          host: it.proxy.host,
        },
        body: JSON.stringify({ decisions: [{ action: "1", decision: "approved" }] }),
      };
      const direct = await fetch(`http://127.0.0.1:${it.port}${path}`, forged);
      expect([direct.status, ((await direct.json()) as { error: string }).error]).toEqual([
        401,
        "bot_only",
      ]);
      for (const url of ["/", "/api/me", "/api/live"]) {
        const reply = await fetch(`http://127.0.0.1:${it.port}${url}`, { headers: forged.headers });
        expect(reply.status).toBe(401);
      }
      expect((await fetch(it.proxy.url + path, forged)).status).toBe(401);
      expect(it.app.store.approvalRequest(request.id).answer).toBeNull();
      // The person's own device is let in the same way, and its answer counts.
      const real = await fetch(it.proxy.url + path, {
        ...forged,
        headers: { ...forged.headers, ...PHONE_HEADER },
      });
      expect(real.status).toBe(200);
    },
    TIME,
  );

  // Where this user may become another without a password, as in CI, the boundary itself is tried.
  const asBot = ["sudo", "-n", "-u", BOT_USER];
  const canBecome = Bun.spawnSync([...asBot, "true"], { stderr: "ignore" }).exitCode === 0;
  test.skipIf(!canBecome)(
    "the bot's user itself cannot open the person's socket",
    async () => {
      const it = await apartDesk();
      const args = ["curl", "-sS", "--max-time", "5", "-H", `tailscale-user-login: ${PERSON}`];
      const open = async (who: string[]) => {
        const to = ["-H", `host: ${it.proxy.host}`, "--unix-socket", it.proxy.socket];
        const child = Bun.spawn([...who, ...args, ...to, "http://desk/api/me"], {
          stdout: "pipe",
          stderr: "ignore",
        });
        return { said: await new Response(child.stdout).text(), code: await child.exited };
      };
      // The same request from the Desk's own user gets through, so the refusal is the boundary's.
      expect(await open([])).toMatchObject({ code: 0, said: expect.stringContaining(PERSON) });
      // 7 is curl's own word for a connection it could not make.
      expect(await open(asBot)).toEqual({ code: 7, said: "" });
    },
    TIME,
  );
});

describe("whether approvals are on", () => {
  test("they are off where the bot is not set apart, and everything says why", async () => {
    const desk = await TestDesk.start();
    await desk.app.approvals.checkSeparation();
    const state = (await desk.person("GET", "/api/me")).json().approvals;
    expect(state).toEqual({
      on: false,
      wanted: false,
      reasons: [expect.stringContaining("run as the same user")],
    });
    expect((await desk.bot("GET", "/api/bot/health")).json().approvals).toEqual(state);
    const asked = await desk.say("Get it out");
    const refused = await desk.bot("POST", `/api/bot/threads/${asked.thread}/approvals`, {
      answers: asked.id,
      why: "Now",
      actions: asks(1),
    });
    expect([refused.statusCode, refused.json().error]).toEqual([409, "approvals_off"]);
    expect(refused.json().message).toContain("same user");
    const check = { kind: "deploy.site", target: "production" };
    expect((await desk.bot("POST", "/api/bot/approvals/check", check)).json()).toMatchObject({
      ok: false,
      code: "off",
    });
    // Chat goes on as before.
    expect((await desk.post(asked, { text: "Here" })).statusCode).toBe(201);
  });

  test(
    "they are off when the network takes the bot's host for the person, and on again after",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(2));
      await it.answer(request, [true, true]);
      const state = async () => {
        await it.app.approvals.checkSeparation();
        return it.app.approvals.state();
      };
      const reason = (text: string) => ({ on: false, reasons: [expect.stringContaining(text)] });
      it.proxy.hostIsPerson = true;
      expect(await state()).toMatchObject(reason("takes this whole host for you"));
      // What stood before counts for nothing while it is so.
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ code: "off" });
      it.proxy.hostIsPerson = false;
      it.proxy.passesOn = true;
      expect(await state()).toMatchObject(reason("passes on an identity"));
      it.proxy.passesOn = false;
      it.proxy.down = true;
      expect(await state()).toMatchObject(reason("could not open"));
      it.proxy.down = false;
      expect(await state()).toMatchObject({ on: true, reasons: [] });
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });
    },
    TIME,
  );

  test("each thing that leaves the bot a way in is named", () => {
    const dir = tempDir();
    const repo = join(dir, "repo");
    const shut = join(dir, "shut");
    for (const path of [repo, shut, join(dir, "app")]) mkdirSync(path, { mode: 0o700 });
    writeFileSync(join(dir, "app", "index.ts"), "");
    const env = {
      DESK_BOT_USER: "examplebot",
      DESK_SOCKET: join(shut, "person.sock"),
      DESK_REPO: repo,
    };
    const config = testConfig(env);
    mkdirSync(config.dataDir, { recursive: true });
    const me = process.getuid?.() ?? 0;
    const bot: BotUser = { name: "examplebot", uid: 65_533, groups: [65_533], groupNames: ["bot"] };
    const look = (changes: Partial<BotUser> = {}, other = config) =>
      problemsHere(other, { find: () => ({ ...bot, ...changes }), app: join(dir, "app") });
    expect(look()).toEqual([]);
    expect(look({ uid: me })).toEqual([expect.stringContaining("both run as")]);
    expect(look({ groupNames: ["bot", "docker"] })).toEqual([expect.stringContaining("“docker”")]);
    expect(look({ uid: 0 }).join()).toContain("can do anything on this host");
    const without = (name: string) => testConfig({ ...env, [name]: "" });
    expect(look({}, without("DESK_SOCKET")).join()).toContain("DESK_SOCKET is not set");
    expect(look({}, without("DESK_REPO")).join()).toContain("DESK_REPO is not set");
    expect(look({}, testConfig({ ...env, DESK_REPO: join(dir, "none") })).join()).toContain(
      "There is no repository",
    );
    expect(problemsHere(config, { find: () => null })).toEqual([
      expect.stringContaining("no such user"),
    ]);
    Bun.spawnSync(["chmod", "666", join(dir, "app", "index.ts")]);
    expect(look()).toEqual([expect.stringContaining("the Desk’s program")]);
  });

  test("a socket is shut off only by a directory nobody else can open", () => {
    const dir = tempDir();
    const user = findUser(BOT_USER) as BotUser;
    expect(user.uid).not.toBe(process.getuid?.());
    expect(findUser("no-such-user-here")).toBeNull();
    expect(findUser("-u")).toBeNull();
    const socket = join(dir, "run", "person.sock");
    mkdirSync(join(dir, "run"));
    expect(isShutOff(socket, user)).toBe(true);
    const owner = statSync(dir).uid;
    expect(isShutOff(socket, { ...user, uid: owner })).toBe(false);
    expect(firstWritable(dir, user)).toBeNull();
    expect(firstWritable(dir, { ...user, uid: owner })).not.toBeNull();
  });
});

test(
  "each record is pushed to the remote that is named, and what is there changes nothing",
  async () => {
    const remote = join(tempDir(), "bot.git");
    Bun.spawnSync(["git", "init", "-q", "--bare", remote]);
    const it = await apartDesk({
      prepare: (repo) => {
        Bun.spawnSync(["git", "-C", repo, "remote", "add", "origin", remote]);
      },
      env: { DESK_REPO_REMOTE: "origin" },
    });
    const { request } = await it.ask(asks(1));
    await it.answer(request, [true]);
    const there = () =>
      Bun.spawnSync(["git", "-C", remote, "show", `desk:approvals/${request.id}.toml`], {
        stderr: "ignore",
      }).stdout.toString();
    for (let i = 0; i < 200 && !there(); i++) await Bun.sleep(50);
    expect(there()).toContain('decision = "approved"');
    Bun.spawnSync(["git", "-C", remote, "update-ref", "-d", "refs/heads/desk"]);
    expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });
  },
  TIME,
);

test(
  "the files left for the bot can be read by its group and by nobody else",
  async () => {
    const it = await apartDesk();
    const { request, message } = await it.ask(asks(1));
    await it.answer(request, [true]);
    const lines = (await it.desk.wakeLines()).map((line) => JSON.parse(line));
    expect(lines.at(-1)).toMatchObject({ thread: message.thread, approval: request.id });
    for (const file of [it.app.config.tokenFile, it.app.config.wakeFile]) {
      expect(statSync(file ?? "").mode & 0o777).toBe(0o640);
    }
    expect(readFileSync(it.app.config.tokenFile ?? "", "utf8").trim()).toBe(it.desk.token);
  },
  TIME,
);
