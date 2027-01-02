import { dlopen, ptr } from "bun:ffi";
import { Database } from "bun:sqlite";
import { describe, expect, spyOn, test } from "bun:test";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { APPROVAL_MODES, type ApprovalRequest, type ApprovalsMode } from "../src/api.ts";
import { type AnyRecord, type RequestRecord, answerFrom } from "../src/approval-records.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import {
  type BotUser,
  findUser,
  firstWritable,
  isShutOff,
  problemsHere,
} from "../src/separation.ts";
import { StructureStore } from "../src/structure.ts";
import { BOT_USER, MODES, PHONE_HEADER, apartDesk, asks, deskIn, startApart } from "./apart.ts";
import {
  PERSON,
  TestDesk,
  tempDir,
  testConfig,
  withoutArchive,
  withoutBotStarts,
  withoutNames,
  withoutOwedWorkers,
  withoutPads,
  withoutReadEnds,
  withoutCalendar,
  withoutLooks,
  withoutOwedWakes,
  withoutSentLines,
  withoutWorkReports,
  withoutRecords,
  withoutActs,
  withoutWorkReferences,
} from "./helpers.ts";

const TIME = 20_000;

/** The same tests for a Desk of each mode: but for who can answer, approvals work alike. */
function inBothModes(name: string, tests: (newDesk: NewDesk) => void) {
  for (const mode of MODES) {
    describe(`${name}, ${mode}`, () => tests(Object.assign(deskIn.bind(null, mode), { mode })));
  }
}
type NewDesk = ((options?: Parameters<typeof deskIn>[1]) => ReturnType<typeof deskIn>) & {
  mode: ApprovalsMode;
};

/** A record changed by hand and committed, as anything that can write to the repository could. */
function forge(repo: string, git: (...args: string[]) => string, file: string, text: string) {
  git("checkout", "-qf", "desk", "--", ".");
  mkdirSync(join(repo, "approvals"), { recursive: true });
  writeFileSync(join(repo, "approvals", file), text);
  git("add", "approvals");
  git("-c", "user.name=bot", "-c", "user.email=bot@example.com", "commit", "-qm", "forged");
}

inBothModes("asking and answering", (newDesk) => {
  test(
    "approving two of three writes one record with three decisions, in one commit by the person",
    async () => {
      const it = await newDesk();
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
      const it = await newDesk();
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
      const it = await newDesk();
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
      const it = await newDesk();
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
      const it = await newDesk();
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
      expect(it.git("rev-parse", "desk")).toBe(before);
      expect(it.app.store.approvalRecord(request.id)).toBeNull();
    },
    TIME,
  );
});

inBothModes("the check", (newDesk) => {
  test(
    "says yes with the record's id, and no with the reason",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask();
      await it.answer(request, [true, true, false]);
      expect(await it.check({ request: request.id, action: "1" })).toEqual({
        ok: true,
        approval: request.id,
        action: "1",
        line: "Deploy the site",
        mode: newDesk.mode,
      });
      for (const [question, code] of [
        [{ request: request.id, action: "3" }, "declined"],
        [{ request: request.id, action: "4" }, "not_on_card"],
        [{ request: "0".repeat(20), action: "1" }, "unknown"],
      ] as const) {
        const verdict = await it.check(question);
        expect(verdict).toEqual({
          ok: false,
          code,
          reason: expect.any(String),
          mode: newDesk.mode,
        });
      }
    },
    TIME,
  );

  test(
    "a claim takes an approval, so the next claim and the next check are a no",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(2));
      await it.answer(request, [true, false]);
      const byAction = { request: request.id, action: "1" };
      // Looking takes nothing, however often.
      for (let i = 0; i < 3; i++) expect(await it.check(byAction)).toMatchObject({ ok: true });
      const claimed = await it.claim(byAction);
      expect(claimed).toMatchObject({ ok: true, approval: request.id, action: "1" });
      // Nothing was reported, and it is taken all the same.
      expect(await it.claim(byAction)).toMatchObject({ ok: false, code: "spent" });
      expect(await it.check(byAction)).toMatchObject({ ok: false, code: "spent" });
      expect(await it.claim({ ...byAction, action: "2" })).toMatchObject({ code: "declined" });
      expect(it.git("log", "-1", "--format=%an")).toBe("Assistant");
      const card = () => it.app.store.approvalRequest(request.id).answer?.actions[1]?.used;
      expect(card()).toMatchObject({ claim: claimed.claim });
      expect(card()?.done).toBeUndefined();

      const use = { claim: claimed.claim, ok: false, outcome: "The build broke" };
      const both = await Promise.all([it.used(use), it.used(use)]);
      expect(both.map((reply) => reply.statusCode).toSorted()).toEqual([200, 409]);
      expect(card()?.done).toMatchObject({ ok: false, outcome: "The build broke" });
      const record = it.git("show", `desk:approval-uses/${request.id}/${claimed.claim}.toml`);
      expect(record).toContain('outcome = "The build broke"');
      expect((await it.used({ ...use, claim: request.id })).json().error).toBe("not_found");
    },
    TIME,
  );

  test(
    "of several that claim one approval at once, exactly one is told yes",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      const byAction = { request: request.id, action: "1" };
      const all = await Promise.all([1, 2, 3, 4].map(() => it.claim(byAction)));
      expect(all.filter(({ ok }) => ok)).toHaveLength(1);
      expect(all.filter(({ code }) => code === "spent")).toHaveLength(3);
      expect(it.app.store.approvalUses(request.id)).toHaveLength(1);
    },
    TIME,
  );

  test(
    "a claim that could not be logged says no yes",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      const { store } = it.app;
      const log = store.logApproval.bind(store);
      store.logApproval = () => {
        throw new Error("the disk is full");
      };
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({
        error: "failed",
      });
      store.logApproval = log;
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({ ok: true });
    },
    TIME,
  );

  test(
    "a request without an end time gets the deployment's own",
    async () => {
      let ahead = 0;
      const it = await newDesk({
        now: () => new Date(Date.now() + ahead),
        env: { DESK_APPROVAL_HOURS: "2" },
      });
      const { request } = await it.ask(asks(1));
      const hours = (Date.parse(request.ends) - Date.parse(request.asked_at)) / 3_600_000;
      expect(hours).toBeCloseTo(2, 2);
      await it.answer(request, [true]);
      ahead = 2 * 3_600_000 + 1000;
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({
        code: "expired",
      });
      expect(testConfig().approvals.hours).toBe(72);
    },
    TIME,
  );

  const sha = (text: string) =>
    `sha256:${new Bun.CryptoHasher("sha256").update(text).digest("hex")}`;

  test(
    "the server takes the fingerprint of what a card shows, and refuses another one for it",
    async () => {
      const it = await newDesk();
      const upload = async (text: string): Promise<string> =>
        (await it.desk.upload("draft.md", Buffer.from(text), "bot")).json().id;
      const [deploy] = asks(1);
      for (const show of [{ file: await upload("Dear client") }, { text: "Dear client" }]) {
        const wrong = { ...deploy, show, fingerprint: sha("Dear client, pay now") };
        await expect(it.ask([wrong])).rejects.toThrow("not of what its card shows");
        // Given or not, the same one is kept.
        for (const extra of [{}, { fingerprint: sha("Dear client") }]) {
          const again = "file" in show ? { file: await upload("Dear client") } : show;
          const { request } = await it.ask([{ ...deploy, ...extra, show: again }]);
          expect(request.actions[0]).toMatchObject({ fingerprint: sha("Dear client") });
          await it.answer(request, [true]);
          const question = { request: request.id, action: "1" };
          const other = { ...question, fingerprint: sha("Dear client, pay now") };
          expect(await it.claim(other)).toMatchObject({ code: "changed" });
          expect(await it.claim(question)).toMatchObject({ code: "fingerprint_needed" });
          const exact = { ...question, fingerprint: sha("Dear client") };
          expect(await it.claim(exact)).toMatchObject({ ok: true });
        }
      }
    },
    TIME,
  );

  test(
    "a fingerprint of anything that is not shown has to say of what",
    async () => {
      const it = await newDesk();
      const [deploy] = asks(1);
      const commit = { ...deploy, fingerprint: "4f2a91c" };
      await expect(it.ask([commit])).rejects.toThrow("fingerprint_of");
      await expect(it.ask([{ ...commit, show: { text: "ls" } }])).rejects.toThrow("fingerprint_of");
      const bare = { ...deploy, fingerprint_of: "the commit" };
      await expect(it.ask([bare])).rejects.toThrow("no fingerprint");
      const named = { ...commit, fingerprint_of: "the commit", show: { text: "ls" } };
      const { request } = await it.ask([named]);
      expect(request.actions[0]).toMatchObject({
        fingerprint: "4f2a91c",
        fingerprint_of: "the commit",
      });
      await it.answer(request, [true]);
      expect(it.git("show", `desk:approvals/${request.id}.toml`)).toContain(
        'fingerprint_of = "the commit"',
      );
      const question = { request: request.id, action: "1" };
      expect(await it.check({ ...question, fingerprint: sha("ls") })).toMatchObject({
        code: "changed",
      });
      expect(await it.check({ ...question, fingerprint: "4f2a91c" })).toMatchObject({ ok: true });
      // What is called something else and is what is shown, is what is shown.
      const same = { ...deploy, show: { text: "ls" }, fingerprint: sha("ls") };
      const { request: plain } = await it.ask([{ ...same, fingerprint_of: "the commit" }]);
      expect(plain.actions[0]?.fingerprint_of).toBeUndefined();
    },
    TIME,
  );

  test(
    "an approval that is tied to no version does not cover one that is named",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(2));
      await it.answer(request, [true, true]);
      for (const action of ["1", "2"]) {
        const question = { request: request.id, action };
        const exact = { ...question, fingerprint: sha("anything") };
        expect(await it.check(exact)).toMatchObject({ ok: false, code: "not_tied" });
        expect(await it.claim(exact)).toMatchObject({ ok: false, code: "not_tied" });
        expect(await it.check(question)).toMatchObject({ ok: true });
      }
    },
    TIME,
  );

  test(
    "an approval with a fingerprint covers that exact thing, and so does its report",
    async () => {
      const it = await newDesk();
      const exact = { fingerprint: "build-aaaa", fingerprint_of: "the build" };
      const { request } = await it.ask([{ ...asks(1)[0], ...exact }]);
      await it.answer(request, [true]);
      const question = { request: request.id, action: "1" };
      for (const ask of [it.check, it.claim]) {
        expect(await ask({ ...question, fingerprint: "build-bbbb" })).toMatchObject({
          code: "changed",
        });
        expect(await ask(question)).toMatchObject({ code: "fingerprint_needed" });
      }
      expect(await it.check({ ...question, fingerprint: "build-aaaa" })).toMatchObject({
        ok: true,
      });
      const { claim } = await it.claim({ ...question, fingerprint: "build-aaaa" });
      const use = { claim, ok: true, outcome: "Done" };
      expect((await it.used({ ...use, fingerprint: "build-bbbb" })).json().error).toBe("changed");
      expect((await it.used({ ...use, fingerprint: "build-aaaa" })).statusCode).toBe(200);
    },
    TIME,
  );

  test(
    "nothing hidden gets on a card, and nothing that could not be read back",
    async () => {
      const it = await newDesk();
      const [deploy] = asks(1);
      const { message } = await it.ask();
      const url = `/api/bot/threads/${message.thread}/approvals`;
      const post = async (body: object) =>
        (await it.desk.bot("POST", url, { answers: message.id, why: "Now", ...body })).statusCode;
      const bad = [
        "\u200b",
        "\u202e",
        "\u2066",
        "\u0000",
        "\n",
        "\u2028",
        "\u00a0",
        "\u3164",
        "\ud800",
      ];
      const texts = [
        ...bad.map((hidden) => `pro${hidden}duction`),
        " production",
        "production ",
        "a  b",
      ];
      for (const field of ["line", "changes", "fingerprint_of"]) {
        for (const text of texts) {
          const action = { ...deploy, fingerprint: "4f2a91c", fingerprint_of: "the commit" };
          expect([field, text, await post({ actions: [{ ...action, [field]: text }] })]).toEqual([
            field,
            text,
            400,
          ]);
        }
      }
      for (const field of ["why", "waits"]) {
        for (const hidden of [
          "\u202e",
          "\u2066",
          "\u200b",
          "\u200d",
          "\ufeff",
          "\u0000",
          "\u2028",
        ]) {
          const text = `all ${hidden}good`;
          expect([field, text, await post({ actions: [deploy], [field]: text })]).toEqual([
            field,
            text,
            400,
          ]);
        }
        expect(await post({ actions: [deploy], [field]: " \n " })).toBe(400);
        expect(await post({ actions: [deploy], [field]: "one “é” 漢字\n\n- two" })).toBe(201);
      }
      expect(await post({ actions: [deploy], why: "half \ud800" })).toBe(400);
      expect(await post({ actions: [{ ...deploy, show: { text: "\udc00" } }] })).toBe(400);
      // Another alphabet is allowed, and the card points it out.
      expect(await post({ actions: [{ ...deploy, line: "Write to пример" }] })).toBe(201);
    },
    TIME,
  );

  test(
    "half a character in the person's words or in an outcome is refused and spoils nothing",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      expect((await it.answer(request, [true], "go \ud800")).statusCode).toBe(400);
      // What is odd and whole comes back from the repository as it was.
      const odd = 'one\r\ntwo\t\u0000\u007f\ufeff “é” e\u0301 🗺️ \'\' """ \\ #';
      expect((await it.answer(request, [true], odd)).statusCode).toBe(200);
      const { claim } = await it.claim({ request: request.id, action: "1" });
      const use = { claim, ok: true };
      expect((await it.used({ ...use, outcome: "done \ud800" })).statusCode).toBe(400);
      expect((await it.used({ ...use, outcome: odd })).statusCode).toBe(200);
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({ code: "spent" });
    },
    TIME,
  );

  test(
    "an approval past its end does not match, and a card past its end cannot be answered",
    async () => {
      let ahead = 0;
      const it = await newDesk({ now: () => new Date(Date.now() + ahead) });
      const ends = new Date(Date.now() + 3_600_000).toISOString();
      const { request } = await it.ask(asks(1), { ends });
      const { request: late } = await it.ask(asks(1), { ends });
      await it.answer(request, [true]);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });
      ahead = 3_600_000;
      for (const question of [
        { request: request.id, action: "1" },
        { request: late.id, action: "1" },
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
      const it = await newDesk();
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
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({
        code: "record_changed",
      });

      // Put back as it was, it counts again.
      forge(it.repo, it.git, `${request.id}.toml`, `${record}\n`);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });

      // A record of something that was never asked.
      const other = "a".repeat(20);
      forge(it.repo, it.git, `${other}.toml`, record.replaceAll(request.id, other));
      expect(await it.check({ request: other, action: "1" })).toMatchObject({ code: "unknown" });
    },
    TIME,
  );

  test(
    "a write that gets only as far as the repository is no approval, and can be made again",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      const { store } = it.app;
      const log = store.logApproval.bind(store);
      store.logApproval = () => {
        throw new Error("the disk is full");
      };
      expect((await it.answer(request, [true])).statusCode).toBe(500);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({
        code: "unanswered",
      });
      store.logApproval = log;
      expect((await it.answer(request, [true])).statusCode).toBe(200);
      expect(await it.check({ request: request.id, action: "1" })).toMatchObject({ ok: true });
    },
    TIME,
  );
});

inBothModes("an approval that is taken back", (newDesk) => {
  const byAction = (request: ApprovalRequest, action = "1") => ({ request: request.id, action });

  test(
    "a no to an action leaves a yes on another card as it was",
    async () => {
      const it = await newDesk();
      const { request: first } = await it.ask(asks(1));
      await it.answer(first, [true]);
      const { request: last } = await it.ask(asks(1));
      await it.answer(last, [false]);
      expect(it.git("show", "--name-only", "--format=", "desk")).toBe(`approvals/${last.id}.toml`);
      expect(await it.claim(byAction(last))).toMatchObject({ ok: false, code: "declined" });
      expect(await it.claim(byAction(first))).toMatchObject({ ok: true, approval: first.id });
    },
    TIME,
  );

  test(
    "the person withdraws an unused yes, and a claim says so",
    async () => {
      const it = await newDesk();
      const { request, message } = await it.ask(asks(3));
      const withdraw = (action: string, id = request.id) =>
        it.person("POST", `/api/approvals/${id}/withdraw`, { action });
      expect((await withdraw("1")).json().error).toBe("not_approved");
      await it.answer(request, [true, true, false]);
      await it.claim(byAction(request, "2"));
      const record = it.git("show", `desk:approvals/${request.id}.toml`);
      const cursor = it.app.store.latestCursor();

      const reply = await withdraw("1");
      expect(reply.statusCode).toBe(200);
      expect(reply.json().answer.actions[1]).toEqual({
        decision: "approved",
        withdrawn: { at: expect.any(String) },
      });
      expect(it.git("log", "-1", "--format=%an|%ae|%cn")).toBe(`Sam Example|${PERSON}|Desk`);
      expect(it.git("show", "--name-only", "--format=", "desk")).toBe(
        `approval-withdrawals/${request.id}/1.toml`,
      );
      // What the person decided first is still there, word for word.
      expect(it.git("show", `desk:approvals/${request.id}.toml`)).toBe(record);
      const told = (it.app.store.changesAfter(cursor) ?? []).filter(
        ({ type }) => type === "message.changed",
      );
      expect(told).toMatchObject([{ subjects: { thread: message.thread } }]);
      for (const ask of [it.check, it.claim]) {
        expect(await ask(byAction(request))).toMatchObject({
          ok: false,
          code: "withdrawn",
          reason: expect.stringContaining("taken back"),
        });
      }
      // Taken out of the repository by hand, it holds all the same.
      it.git("checkout", "-qf", "desk", "--", ".");
      it.git("rm", "-qr", "approval-withdrawals");
      it.git("-c", "user.name=x", "-c", "user.email=x@example.com", "commit", "-qm", "gone");
      expect(await it.claim(byAction(request))).toMatchObject({ ok: false, code: "withdrawn" });
      // Twice is once, and nothing else can be withdrawn.
      const commits = it.git("rev-parse", "desk");
      expect((await withdraw("1")).statusCode).toBe(200);
      expect((await withdraw("2")).json().error).toBe("spent");
      for (const action of ["3", "4"]) {
        expect((await withdraw(action)).json().error).toBe("not_approved");
      }
      expect((await withdraw("1", "0".repeat(20))).statusCode).toBe(404);
      expect(it.git("rev-parse", "desk")).toBe(commits);
    },
    TIME,
  );

  test(
    "one that was used cannot be withdrawn, and only the person can withdraw",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      const url = `/api/approvals/${request.id}/withdraw`;
      expect((await it.desk.bot("POST", url, { action: "1" })).statusCode).toBe(403);
      if (it.botSocket) {
        const direct = await fetch(`http://desk${url}`, {
          unix: it.botSocket,
          method: "POST",
          headers: {
            "tailscale-user-login": PERSON,
            "content-type": "application/json",
            "x-desk": "1",
            host: it.proxy.host,
          },
          body: JSON.stringify({ action: "1" }),
        });
        expect(direct.status).toBe(401);
      }
      // Of a claim and a withdrawal at once, the one that comes first holds.
      const [claimed, withdrawn] = await Promise.all([
        it.claim(byAction(request)),
        it.person("POST", url, { action: "1" }),
      ]);
      expect([claimed.ok, withdrawn.statusCode].join()).toMatch(/^(true,409|false,200)$/);
      const { request: next } = await it.ask(asks(1));
      await it.answer(next, [true]);
      await it.claim(byAction(next));
      const late = await it.person("POST", `/api/approvals/${next.id}/withdraw`, { action: "1" });
      expect([late.statusCode, late.json().error]).toEqual([409, "spent"]);
      expect(it.app.store.withdrawals(next.id)).toEqual([]);
    },
    TIME,
  );

  test(
    "a withdrawal that gets only as far as the repository counts all the same",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      const { store } = it.app;
      const log = store.logApproval.bind(store);
      store.logApproval = () => {
        throw new Error("the disk is full");
      };
      const withdraw = () =>
        it.person("POST", `/api/approvals/${request.id}/withdraw`, { action: "1" });
      expect((await withdraw()).statusCode).toBe(500);
      store.logApproval = log;
      expect(await it.claim(byAction(request))).toMatchObject({ ok: false, code: "withdrawn" });
      expect((await withdraw()).statusCode).toBe(200);
      expect(store.withdrawals(request.id)).toHaveLength(1);
    },
    TIME,
  );

  test(
    "restoring a backup gives back nothing that was used or withdrawn since",
    async () => {
      const it = await newDesk();
      const given = async () => {
        const { request } = await it.ask(asks(1));
        await it.answer(request, [true]);
        return request;
      };
      const used = await given();
      const withdrawn = await given();
      const open = await given();
      const { config } = it.app;
      const { path } = await makeBackup(config.dataDir, tempDir());

      expect(await it.claim(byAction(used))).toMatchObject({ ok: true });
      expect(await it.claim(byAction(used))).toMatchObject({ code: "spent" });
      await it.person("POST", `/api/approvals/${withdrawn.id}/withdraw`, { action: "1" });
      await it.app.close();
      await restoreBackup(path, config.dataDir, { setAside: true });

      const app = await startApart(config);
      const desk = await TestDesk.around(app);
      expect(app.approvals.state()).toMatchObject({ on: true });
      expect(app.store.approvalUses(used.id)).toEqual([]);
      for (const [request, code] of [
        [used, "spent"],
        [withdrawn, "withdrawn"],
      ] as const) {
        for (const command of ["check", "claim"]) {
          const reply = await desk.bot("POST", `/api/bot/approvals/${command}`, byAction(request));
          expect([command, reply.json()]).toEqual([
            command,
            { ok: false, code, reason: expect.any(String), mode: newDesk.mode },
          ]);
        }
      }
      // The card still offers it, and the repository knows better.
      const late = await app.inject({
        method: "POST",
        url: `/api/approvals/${used.id}/withdraw`,
        headers: {
          "tailscale-user-login": PERSON,
          "x-forwarded-for": "100.64.0.1",
          "x-desk": "1",
          host: it.proxy.host,
        },
        payload: { action: "1" },
      });
      expect(late.json().error).toBe("spent");
      const claimed = await desk.bot("POST", "/api/bot/approvals/claim", byAction(open));
      expect(claimed.json()).toMatchObject({ ok: true });
    },
    TIME,
  );

  test(
    "when the repository cannot say whether it was used, there is no yes",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      it.git("checkout", "-qf", "desk", "--", ".");
      mkdirSync(join(it.repo, "approval-uses", request.id), { recursive: true });
      writeFileSync(join(it.repo, "approval-uses", request.id, `${"a".repeat(20)}.toml`), "= no");
      it.git("add", "approval-uses");
      it.git("-c", "user.name=x", "-c", "user.email=x@example.com", "commit", "-qm", "broken");
      expect(await it.claim(byAction(request))).toMatchObject({
        ok: false,
        code: "record_changed",
      });
    },
    TIME,
  );
});

test.each([
  ["before pages", 4],
  ["with pages", 5],
])("a log from before withdrawals moves up in place, every row as it was: %s", (_, version) => {
  const dir = join(tempDir(), "data");
  mkdirSync(dir, { mode: 0o700 });
  const old = new Database(join(dir, DB_FILE), { create: true });
  for (const sql of MIGRATIONS.slice(0, version)) old.run(sql);
  old.run(`PRAGMA user_version = ${version}`);
  const page = { id: "c".repeat(20), title: "Fares", files: 1 };
  if (version === 5) {
    old.run("INSERT INTO pages VALUES ($id, NULL, $title, $files, 3, 'then')", [
      page.id,
      page.title,
      page.files,
    ]);
    old.run("INSERT INTO page_files VALUES (?, 'index.html', 'blob', 3, 'sum')", [page.id]);
  }
  const [id, use] = ["a".repeat(20), "b".repeat(20)];
  const rows = [
    { id, approval: null, event: "decided", record: { id, type: "request", actions: [] } },
    { id: use, approval: id, event: "claimed", record: { id: use, type: "use", approval: id } },
  ];
  for (const row of rows) {
    old
      .query("INSERT INTO approval_log VALUES (NULL, $id, $approval, $event, $record, 'then')")
      .run({ ...row, record: JSON.stringify(row.record) });
  }
  // The number of a row is never used again, a row taken out included.
  old.run("INSERT INTO approval_log VALUES (9, 'x', NULL, 'ended', '{}', 'then')");
  old.run("DELETE FROM approval_log WHERE seq = 9");
  const all = (db: Database) => db.query("SELECT * FROM approval_log ORDER BY seq").all();
  const before = all(old);
  old.close();
  const store = new Store(dir);
  expect(store.approvalRecord(id)).toMatchObject({ id, type: "request" });
  expect(store.approvalUses(id)).toMatchObject([{ id: use }]);
  expect(store.withdrawals(id)).toEqual([]);
  expect(store.integrityProblems()).toEqual([]);
  store.close();
  const now = new Database(join(dir, DB_FILE));
  expect(all(now)).toEqual(before);
  const pages = now.query("SELECT id, title, files FROM pages").all();
  expect(pages).toEqual(version === 5 ? [page] : []);
  expect(now.query("SELECT path FROM page_files").all()).toHaveLength(pages.length);
  expect(now.query("PRAGMA user_version").get()).toEqual({ user_version: MIGRATIONS.length });
  now.close();
});

test.each(MODES)(
  "standing approvals from before are ended and kept, in the log and in the repository: %s",
  async (mode) => {
    const it = await deskIn(mode);
    const answered = async () => {
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      return request;
    };
    const [always, over, single] = [await answered(), await answered(), await answered()];
    await it.app.close();

    // The store and the repository as the version before left them.
    const { config } = it.app;
    const old = new Database(join(config.dataDir, DB_FILE));
    const latest = (id: string) =>
      old
        .query<{ record: string }, [string]>(
          "SELECT record FROM approval_log WHERE record_id = ? ORDER BY seq DESC",
        )
        .get(id)?.record ?? "";
    const [open, ended, use] = ["a", "b", "c"].map((letter) => letter.repeat(20)) as [
      string,
      string,
      string,
    ];
    const at = "2026-01-05T14:00:00.000Z";
    const wasAs = { kind: "deploy.site", target: "production" };
    const standing = (id: string, from: ApprovalRequest, extra: object = {}) => ({
      id,
      type: "standing",
      kind: wasAs.kind,
      targets: [wasAs.target],
      decided_at: at,
      decided_by: PERSON,
      mode,
      thread: from.thread,
      message: from.message,
      request: from.id,
      action: "1",
      ...extra,
    });
    const asked = (from: ApprovalRequest, extra: object = {}) => {
      const record = JSON.parse(latest(from.id)) as RequestRecord;
      return { ...record, actions: record.actions.map((one) => ({ ...one, ...wasAs, ...extra })) };
    };
    const before = [
      asked(always, { standing: open }),
      asked(over, { standing: ended }),
      asked(single),
      standing(open, always),
      standing(ended, over, { ended_at: at, ended_by: PERSON }),
      { id: use, type: "use", approval: open, ...wasAs, claimed_at: at, mode },
    ] as unknown as (AnyRecord & { approval?: string })[];
    const structure = await StructureStore.open(config.approvals.repo ?? "");
    await structure.write({ name: "x", email: "x@example.com" }, "before", before);
    it.git("checkout", "-qf", "desk", "--", ".");
    for (const [sheet, required] of [
      ["approval-uses", "'approval', 'claimed_at'"],
      ["approval-withdrawals", "'action', 'withdrawn_at'"],
    ] as const) {
      const path = join(it.repo, ".gitsheets", `${sheet}.toml`);
      const now = readFileSync(path, "utf8");
      const [first, last] = required.split(", ");
      const then = now.replace(required, `${first}, 'kind', 'target', ${last}`);
      expect(then).not.toBe(now);
      writeFileSync(path, then);
    }
    it.git("add", ".gitsheets");
    it.git("-c", "user.name=x", "-c", "user.email=x@example.com", "commit", "-qm", "before");
    for (const record of before) {
      old
        .query("INSERT INTO approval_log VALUES (NULL, $id, $approval, $event, $record, $at)")
        .run({
          id: record.id,
          approval: record.approval ?? null,
          event: record.type === "use" ? "claimed" : "decided",
          record: JSON.stringify(record),
          at,
        });
    }
    withoutWorkReferences(old);
    withoutActs(old);
    withoutBotStarts(old);
    withoutOwedWorkers(old);
    withoutPads(old);
    withoutReadEnds(old);
    withoutArchive(old);
    withoutRecords(old);
    withoutWorkReports(old);
    withoutSentLines(old);
    withoutOwedWakes(old);
    withoutLooks(old);
    withoutCalendar(old);
    for (const table of [
      "done_cards",
      "owed_nudges",
      "owed",
      "decision_answers",
      "decisions",
      "your_step_answers",
      "your_steps",
    ])
      old.run(`DROP TABLE ${table}`);
    old.run("PRAGMA user_version = 9");
    const rows = old.query("SELECT * FROM approval_log ORDER BY seq").all();
    withoutNames(old);
    old.close();

    const app = await startApart(config);
    const desk = await TestDesk.around(app);
    expect(app.approvals.state().on).toBe(true);
    const bot = async (path: string, body: object) =>
      (await desk.bot("POST", `/api/bot/approvals/${path}`, body)).json();

    // An action approved that way is no single approval now, and the card says why.
    const reason = "standing approvals were removed";
    for (const [{ id }, why] of [
      [always, reason],
      [over, "the standing approval was ended"],
    ] as const) {
      expect(await bot("claim", { request: id, action: "1" })).toMatchObject({
        ok: false,
        code: "withdrawn",
        reason: expect.stringContaining(why),
      });
      expect(app.store.approvalRequest(id).answer?.actions[1]).toEqual({
        decision: "approved",
        withdrawn: { at: expect.any(String), reason: why },
      });
    }
    expect(app.store.approvalRequest(over.id).answer?.actions[1]?.withdrawn?.at).toBe(at);
    for (const { thread } of [always, over, single]) {
      const reply = await app.inject({
        url: `/api/threads/${thread}/open`,
        headers: {
          "tailscale-user-login": PERSON,
          "x-forwarded-for": "100.64.0.1",
          host: it.proxy.host,
        },
      });
      expect(reply.json()).toEqual({ count: 0, open: {}, later: [] });
    }
    // A single approval from before counts as it did, with the kind in its record.
    expect(await bot("claim", { request: single.id, action: "1" })).toMatchObject({ ok: true });
    expect(app.store.approvalRecord(single.id)).toEqual(before[2] as never);
    // What was claimed before can still be reported.
    expect(await bot("used", { claim: use, ok: true, outcome: "Live" })).toEqual({
      claim: use,
      approval: open,
    });
    expect(app.store.approvalUses(open)).toMatchObject([{ id: use, done: { outcome: "Live" } }]);

    // Nothing was deleted or changed, and both stores say that it ended and why.
    await app.close();
    const now = new Database(join(config.dataDir, DB_FILE));
    const all = now.query("SELECT * FROM approval_log ORDER BY seq").all();
    now.close();
    expect(all.slice(0, rows.length)).toEqual(rows);
    const shown = (id: string) => it.git("show", `desk:approvals/${id}.toml`);
    expect(shown(open)).toContain(`reason = "${reason}"`);
    expect(shown(open)).toContain('kind = "deploy.site"');
    expect(shown(open)).toMatch(/^ended_at = "20/m);
    expect(shown(ended)).toContain(`ended_at = "${at}"`);
    expect(shown(ended)).not.toContain("reason");
    expect(shown(always.id)).toContain('kind = "deploy.site"');
    expect(it.git("show", `desk:approval-uses/${open}/${use}.toml`)).toContain('kind = "deploy');
    for (const { id } of [always, over]) {
      expect(it.git("show", `desk:approval-withdrawals/${id}/1.toml`)).toContain("reason = ");
    }
    // The next start has nothing more to write.
    const head = it.git("rev-parse", "desk");
    const again = await startApart(config);
    expect(again.approvals.state().on).toBe(true);
    expect(it.git("rev-parse", "desk")).toBe(head);
  },
  TIME,
);

test.each(MODES)(
  "a request stands for 30 days at most, and a time no clock can hold is refused: %s",
  async (mode) => {
    const it = await deskIn(mode, { env: { DESK_APPROVAL_HOURS: "8760" } });
    const days = (count: number) => new Date(Date.now() + count * 86_400_000).toISOString();
    for (const ends of ["9999-12-31T23:59:59Z", days(30.01)]) {
      await expect(it.ask(asks(1), { ends })).rejects.toThrow("30 days at most");
    }
    const { request } = await it.ask(asks(1), { ends: days(29.99) });
    const { request: own } = await it.ask(asks(1));
    expect(Date.parse(own.ends) - Date.parse(own.asked_at)).toBeLessThanOrEqual(30 * 86_400_000);
    expect((await it.answer(request, [true])).statusCode).toBe(200);

    const leap = "2027-06-30T23:59:60Z";
    await expect(it.ask(asks(1), { ends: leap })).rejects.toThrow('"error":"invalid"');
    for (const path of ["approvals/answered", "inbox"]) {
      const since = await it.desk.bot("GET", `/api/bot/${path}?since=${leap}`);
      expect([path, since.statusCode]).toEqual([path, 400]);
    }
  },
  TIME,
);

inBothModes("a request without kinds", (newDesk) => {
  const kindless = [
    { line: "Deploy the site to production", changes: "The new map goes live" },
    { line: "Send the draft to client@example.com", show: { text: "Dear client" } },
  ];

  test(
    "goes from the request to the report, and no record of it has a kind or a target",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(kindless);
      expect(request).not.toHaveProperty("note");
      expect(request.actions).toEqual([
        { id: "1", ...kindless[0] },
        { id: "2", ...kindless[1], fingerprint: expect.stringMatching(/^sha256:/) },
      ] as never);
      await it.answer(request, [true, true]);
      const fingerprint = request.actions[1]?.fingerprint;
      const question = { request: request.id, action: "2", fingerprint };
      const { claim, line } = await it.claim(question);
      expect(line).toBe("Send the draft to client@example.com");
      expect((await it.used({ claim, ok: true, outcome: "Sent" })).json()).toEqual({
        claim,
        approval: request.id,
      });
      await it.person("POST", `/api/approvals/${request.id}/withdraw`, { action: "1" });
      const files = it.git("ls-tree", "-r", "--name-only", "desk").split("\n");
      const records = files.filter((file) => file.startsWith("approval"));
      expect(records.toSorted()).toEqual([
        `approval-uses/${request.id}/${claim}.toml`,
        `approval-withdrawals/${request.id}/1.toml`,
        `approvals/${request.id}.toml`,
      ]);
      for (const file of records) {
        expect(it.git("show", `desk:${file}`)).not.toMatch(/^(kind|target|standing)\b/m);
      }
    },
    TIME,
  );

  test(
    "one that still names them is taken, they are ignored whatever they are, and the answer says so",
    async () => {
      const it = await newDesk();
      for (const old of [
        { kind: "deploy.site", target: "production" },
        { kind: 7 },
        { target: "a\u202eb" },
      ]) {
        const { request } = await it.ask([{ ...kindless[0], ...old }]);
        expect((request as { note?: string }).note).toContain("kind and target were ignored");
        const kept = it.app.store.approvalRequest(request.id);
        expect(kept.actions).toEqual([{ id: "1", ...kindless[0] }] as never);
        expect(kept).not.toHaveProperty("note");
      }
      await expect(it.ask([{ ...kindless[0], sort: "deploy" }])).rejects.toThrow("additional");
    },
    TIME,
  );

  test(
    "nothing can be claimed by kind, or approved for always",
    async () => {
      const it = await newDesk();
      const { request } = await it.ask(kindless);
      for (const question of [
        { kind: "deploy.site", target: "production" },
        { request: request.id, action: "1", kind: "deploy.site" },
      ]) {
        for (const ask of [it.check, it.claim]) {
          expect(await ask(question)).toMatchObject({ error: "invalid" });
        }
      }
      const decisions = ["1", "2"].map((action) => ({ action, decision: "approved", always: {} }));
      const url = `/api/approvals/${request.id}/answer`;
      expect((await it.person("POST", url, { decisions })).statusCode).toBe(400);
      expect(it.app.store.approvalRequest(request.id).answer).toBeNull();
      expect((await it.person("GET", "/api/approvals/standing")).statusCode).toBe(404);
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
      const reply = await fetch(`http://desk${url}`, {
        unix: it.botSocket,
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
    "the bot's door takes the person's identity from nobody, and the proxy does not give it one",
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
      const direct = await fetch(`http://desk${path}`, { ...forged, unix: it.botSocket });
      expect([direct.status, ((await direct.json()) as { error: string }).error]).toEqual([
        401,
        "bot_only",
      ]);
      for (const url of ["/", "/api/me", "/api/live"]) {
        const reply = await fetch(`http://desk${url}`, {
          headers: forged.headers,
          unix: it.botSocket,
        });
        expect(reply.status).toBe(401);
      }
      expect((await fetch(it.proxy.url + path, forged)).status).toBe(401);
      expect(it.app.store.approvalRequest(request.id).answer).toBeNull();
      // There is no port to come in by.
      expect(it.app.server.address()).toBe(it.proxy.socket);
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

describe("plain mode", () => {
  test(
    "approvals are on for a bot of the same user, with no more set than that",
    async () => {
      const config = testConfig({ DESK_APPROVALS: "plain", DESK_PORT: "0" });
      const desk = await TestDesk.around(await startApart(config));
      const on = {
        on: true,
        mode: "plain",
        means: APPROVAL_MODES.plain.means,
        wanted: true,
        reasons: [],
      };
      expect((await desk.person("GET", "/api/me")).json().approvals).toEqual(on);
      expect((await desk.bot("GET", "/api/bot/health")).json().approvals).toEqual(on);
      expect(on.means).toContain("runs as the same user as the bot");
      // The server made the repository for the records: beside the data, and for nobody else.
      const repo = `${config.dataDir}-approvals`;
      expect(config.approvals.repo).toBe(repo);
      expect(statSync(repo).mode & 0o777).toBe(0o700);

      const asked = await desk.say("Get it out");
      const url = `/api/bot/threads/${asked.thread}/approvals`;
      const body = { answers: asked.id, why: "Now", actions: asks(1) };
      const request: ApprovalRequest = (await desk.bot("POST", url, body)).json();
      const decisions = [{ action: "1", decision: "approved" }];
      await desk.person("POST", `/api/approvals/${request.id}/answer`, { decisions });
      // What is there stays at the next start.
      await desk.app.close();
      const again = await TestDesk.around(await startApart(config));
      const question = { request: request.id, action: "1" };
      expect((await again.bot("POST", "/api/bot/approvals/claim", question)).json()).toMatchObject({
        ok: true,
        mode: "plain",
      });
      // Taken away while the server runs, it is missed and not made anew.
      rmSync(repo, { recursive: true });
      await again.app.approvals.checkSeparation();
      expect(again.app.approvals.state()).toMatchObject({
        on: false,
        reasons: [expect.stringContaining("no repository")],
      });
    },
    TIME,
  );

  test(
    "nothing that turns approvals off where they are to be separate does so",
    async () => {
      // A bot of the same user, a page it can change, a path through a link, and a network that
      // takes the whole host for the person.
      const me = Bun.spawnSync(["id", "-un"]).stdout.toString().trim();
      const page = join(tempDir(), "page");
      symlinkSync(tempDir(), page);
      const env = { DESK_BOT_USER: me, DESK_CLIENT_DIR: page };
      for (const mode of MODES) {
        const it = await deskIn(mode, { env });
        Bun.spawnSync(["chmod", "777", `${page}/`]);
        it.proxy.hostIsPerson = true;
        it.proxy.passesOn = true;
        await it.app.approvals.checkSeparation();
        expect(it.app.approvals.state().on).toBe(mode === "plain");
      }
      const it = await deskIn("plain", { env });
      it.proxy.hostIsPerson = true;
      const { request } = await it.ask(asks(1));
      expect((await it.answer(request, [true])).statusCode).toBe(200);
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({ ok: true });
    },
    TIME,
  );

  test(
    "the bot's credential writes no decision, whatever identity the request brings along",
    async () => {
      const it = await deskIn("plain");
      const { request } = await it.ask(asks(1));
      const { port } = it.app.server.address() as { port: number };
      const answer = (headers: Record<string, string>) =>
        fetch(`http://127.0.0.1:${port}/api/approvals/${request.id}/answer`, {
          method: "POST",
          headers: { "content-type": "application/json", host: it.proxy.host, ...headers },
          body: JSON.stringify({ decisions: [{ action: "1", decision: "approved" }] }),
        }).then((reply) => reply.status);
      const bot = { authorization: `Bearer ${it.desk.token}` };
      const sam = { "tailscale-user-login": PERSON };
      for (const headers of [
        {},
        bot,
        { ...bot, "x-desk": "1" },
        { ...bot, ...sam, "x-desk": "1" },
        sam,
        { ...sam, "x-desk": "1", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
        { "tailscale-user-login": "ash@example.com", "x-desk": "1" },
      ] as Record<string, string>[]) {
        expect(`${await answer(headers)} ${JSON.stringify(headers)}`).toMatch(/^40[13] /);
      }
      expect(it.app.store.approvalRequest(request.id).answer).toBeNull();
    },
    TIME,
  );

  test("development mode has no person to answer, so approvals stay off", async () => {
    const env = { DESK_APPROVALS: "plain", DESK_DEV: "1", DESK_ALLOWED_IDENTITY: "" };
    const desk = await TestDesk.start(testConfig(env));
    await desk.app.approvals.checkSeparation();
    expect(desk.app.approvals.state()).toMatchObject({
      on: false,
      reasons: [expect.stringContaining("development mode")],
    });
  });
});

describe("the mode of an approval", () => {
  test.each(MODES)(
    "is on every record and in every answer: %s",
    async (mode) => {
      const it = await deskIn(mode);
      const { request } = await it.ask(asks(2));
      await it.answer(request, [true, true]);
      const line = `mode = "${mode}"`;
      expect(it.git("show", `desk:approvals/${request.id}.toml`)).toContain(line);
      expect(it.app.store.approvalRequest(request.id).answer?.mode).toBe(mode);
      for (const action of ["1", "2"]) {
        const question = { request: request.id, action };
        expect(await it.check(question)).toMatchObject({ ok: true, mode });
        const { claim, approval, ...rest } = await it.claim(question);
        expect(rest).toMatchObject({ ok: true, mode });
        const use = () => it.git("show", `desk:approval-uses/${approval}/${claim}.toml`);
        expect(use()).toContain(line);
        await it.used({ claim, ok: true, outcome: "Done" });
        expect(use()).toContain(line);
      }
      const spent = { request: request.id, action: "1" };
      expect(await it.claim(spent)).toMatchObject({ ok: false, code: "spent", mode });
    },
    TIME,
  );

  test.each(MODES)(
    "can be required, and a claim that asks for more than there is takes nothing: %s",
    async (mode) => {
      const it = await deskIn(mode);
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      const isEnough = mode === "separate";
      const question = { request: request.id, action: "1" };
      const strict = { ...question, require_mode: "separate" };
      expect(await it.check({ ...question, require_mode: "plain" })).toMatchObject({ ok: true });
      for (const ask of isEnough ? [it.check] : [it.check, it.claim]) {
        expect(await ask(strict)).toMatchObject(
          isEnough ? { ok: true, mode } : { ok: false, code: "weaker_mode", mode },
        );
      }
      expect(it.app.store.approvalUses(request.id)).toEqual([]);
      const last = {
        ...question,
        ...(isEnough ? { require_mode: mode } : {}),
      };
      expect(await it.claim(last)).toMatchObject({ ok: true, mode });
    },
    TIME,
  );

  test(
    "is plain for a yes given in plain mode, also after the Desk was set apart",
    async () => {
      const it = await apartDesk();
      const mode = it.app.config.approvals;
      const { request: early } = await it.ask(asks(1));
      mode.mode = "plain";
      await it.answer(early, [true]);
      mode.mode = "separate";
      const { request: again } = await it.ask(asks(1));
      await it.answer(again, [true]);
      const first = { request: early.id, action: "1" };
      expect(await it.check(first)).toMatchObject({ ok: true, mode: "plain" });
      const strict = { require_mode: "separate" };
      expect(await it.claim({ ...first, ...strict })).toMatchObject({ code: "weaker_mode" });
      const second = { request: again.id, action: "1", ...strict };
      expect(await it.check(second)).toMatchObject({ ok: true, mode: "separate" });
      expect(it.app.store.approvalRequest(early.id).answer?.mode).toBe("plain");
      // And nothing given on a Desk set apart is worth more than the Desk that is asked.
      mode.mode = "plain";
      expect(await it.check({ request: again.id, action: "1" })).toMatchObject({ mode: "plain" });
    },
    TIME,
  );

  test("of a record from before there was a choice is separate", () => {
    const record = { id: "a", type: "request", actions: [] } as unknown as RequestRecord;
    expect(answerFrom(record, [], []).mode).toBe("separate");
  });
});

describe("whether approvals are on", () => {
  test.each([
    ["that nobody turned them on", {}, "off", "Nobody has turned them on"],
    ["that the bot is not set apart", { DESK_APPROVALS: "separate" }, "separate", "same user"],
  ] as const)("where they are off, everything says why: %s", async (_, env, mode, why) => {
    const desk = await TestDesk.start(testConfig(env));
    await desk.app.approvals.checkSeparation();
    const state = (await desk.person("GET", "/api/me")).json().approvals;
    expect(state).toEqual({
      on: false,
      mode,
      means: null,
      wanted: mode !== "off",
      reasons: [expect.stringContaining(why)],
    });
    expect((await desk.bot("GET", "/api/bot/health")).json().approvals).toEqual(state);
    const asked = await desk.say("Get it out");
    const refused = await desk.bot("POST", `/api/bot/threads/${asked.thread}/approvals`, {
      answers: asked.id,
      why: "Now",
      actions: asks(1),
    });
    expect([refused.statusCode, refused.json().error]).toEqual([409, "approvals_off"]);
    expect(refused.json().message).toContain(why);
    const check = { request: "0".repeat(20), action: "1" };
    expect((await desk.bot("POST", "/api/bot/approvals/check", check)).json()).toMatchObject({
      ok: false,
      code: "off",
      mode,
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

  test(
    "an answer to a probe counts only when it came by the person's door",
    async () => {
      const it = await apartDesk();
      // The real proxy is gone, and something in its place hands everything on to the bot's door.
      it.proxy.socket = it.botSocket;
      await it.app.approvals.checkSeparation();
      expect(it.app.approvals.state()).toMatchObject({
        on: false,
        reasons: [expect.stringContaining("could not open")],
      });
    },
    TIME,
  );

  test(
    "what changes on the host while the server runs turns them off at the next question",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(1));
      const question = { request: request.id, action: "1" };
      const page = it.app.config.clientDir;
      const chmod = (mode: string) => Bun.spawnSync(["chmod", mode, page]);
      chmod("777");
      expect((await it.answer(request, [true])).json().error).toBe("approvals_off");
      expect(await it.claim(question)).toMatchObject({ code: "off" });
      expect(it.app.approvals.state().on).toBe(false);
      chmod("755");
      await it.app.approvals.checkSeparation();
      expect((await it.answer(request, [true])).statusCode).toBe(200);
      chmod("777");
      expect(await it.claim(question)).toMatchObject({ code: "off" });
      chmod("755");
      // A file deep inside is found at the next full look, without a start.
      writeFileSync(join(page, "index.js"), "");
      Bun.spawnSync(["chmod", "666", join(page, "index.js")]);
      await it.app.approvals.checkSeparation();
      expect(it.app.approvals.state().reasons.join()).toContain("the Desk’s page");
    },
    TIME,
  );

  test("each thing that leaves the bot a way in is named", () => {
    const dir = tempDir();
    const repo = join(dir, "repo");
    const shut = join(dir, "shut");
    const page = join(dir, "page");
    const shared = join(dir, "shared");
    const hooks = join(dir, "app/.git/hooks");
    for (const path of [repo, shut, page, shared, join(dir, "app")]) {
      mkdirSync(path, { mode: 0o700 });
    }
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(dir, "app/.git/config"), "");
    const chmod = (mode: string, path: string) => Bun.spawnSync(["chmod", mode, path]);
    writeFileSync(join(dir, "app", "index.ts"), "");
    const env = {
      DESK_BOT_USER: "examplebot",
      DESK_SOCKET: join(shut, "person.sock"),
      DESK_BOT_SOCKET: join(shared, "bot.sock"),
      DESK_CLIENT_DIR: page,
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
    for (const group of ["docker", "sudo", "wheel", "admin", "google-sudoers", "libvirt"]) {
      expect(look({ groupNames: ["bot", group] })).toEqual([expect.stringContaining(`“${group}”`)]);
    }
    expect(look({ uid: 0 }).join()).toContain("can do anything on this host");
    const without = (...names: string[]) =>
      testConfig({ ...env, ...Object.fromEntries(names.map((name) => [name, ""])) });
    expect(look({}, without("DESK_SOCKET", "DESK_BOT_SOCKET")).join()).toContain(
      "DESK_BOT_SOCKET are not set",
    );
    expect(() => without("DESK_BOT_SOCKET")).toThrow("go together");
    expect(() => testConfig({ ...env, DESK_BOT_SOCKET: join(shut, "bot.sock") })).toThrow(
      "different directories",
    );
    expect(look({}, without("DESK_REPO")).join()).toContain("DESK_REPO is not set");
    expect(look({}, testConfig({ ...env, DESK_CLIENT_DIR: join(dir, "gone") })).join()).toContain(
      "There is no built page",
    );
    expect(look({}, testConfig({ ...env, DESK_REPO: join(dir, "none") })).join()).toContain(
      "There is no repository",
    );
    expect(problemsHere(config, { find: () => null })).toEqual([
      expect.stringContaining("no such user"),
    ]);
    chmod("777", shared);
    expect(look().join()).toContain("the Desk’s socket for the bot");
    chmod("755", shared);
    for (const [mode, path, back] of [
      ["777", hooks, "755"],
      ["666", join(dir, "app/.git/config"), "644"],
    ] as const) {
      chmod(mode, path);
      expect(look()).toEqual([expect.stringContaining("the git settings of the Desk’s program")]);
      chmod(back, path);
    }
    expect(look()).toEqual([]);
    chmod("666", join(dir, "app", "index.ts"));
    expect(look()).toEqual([expect.stringContaining("the Desk’s program")]);
  });

  test.skipIf(process.platform !== "linux")(
    "a file whose access control list may let the bot in is taken as one it can change",
    () => {
      const dir = tempDir();
      const file = join(dir, "index.ts");
      writeFileSync(file, "", { mode: 0o644 });
      const bot: BotUser = { name: "bot", uid: 65_533, groups: [65_533], groupNames: ["bot"] };
      expect(firstWritable(dir, bot)).toBeNull();
      // Group write alone, for a group the bot is not in, lets it do nothing.
      Bun.spawnSync(["chmod", "664", file]);
      expect(firstWritable(dir, bot)).toBeNull();
      // user::rw- user:65533:rw- group::r-- mask::rw- other::r--
      const list = Buffer.alloc(44);
      list.writeUInt32LE(2, 0);
      const none = 0xffffffff;
      const entries = [
        [1, 6, none],
        [2, 6, bot.uid],
        [4, 4, none],
        [16, 6, none],
        [32, 4, none],
      ];
      entries.forEach(([tag = 0, may = 0, who = 0], i) => {
        list.writeUInt16LE(tag, 4 + i * 8);
        list.writeUInt16LE(may, 6 + i * 8);
        list.writeUInt32LE(who, 8 + i * 8);
      });
      const { symbols } = dlopen("libc.so.6", {
        setxattr: { args: ["ptr", "ptr", "ptr", "usize", "i32"], returns: "i32" },
      });
      const text = (value: string) => ptr(Buffer.from(`${value}\0`));
      const name = text("system.posix_acl_access");
      expect(symbols.setxattr(text(file), name, ptr(list), list.length, 0)).toBe(0);
      expect(firstWritable(dir, bot)).toBe(realpathSync(file));
    },
  );

  /** A program that answers as `id` would, and as the test says. */
  const standIn = (script: string, dir = tempDir()) => {
    const path = join(dir, "id");
    writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return path;
  };

  test("groups that cannot be read turn approvals off", () => {
    const answers = (names: string) =>
      standIn(`case $1 in -u) echo 65533;; -G) echo 65533 998 4242;; -Gn) ${names};; esac`);
    const look = (program: string, timeout = 5000) =>
      problemsHere(testConfig({ DESK_BOT_USER: "examplebot" }), {
        find: (name) => findUser(name, { program, timeout }),
      });
    // What the real one does for a group id without a name.
    for (const names of ["echo nogroup docker 4242; exit 1", "echo nogroup docker", "true"]) {
      expect(look(answers(names))).toEqual([expect.stringContaining("could not be read")]);
    }
    // One that hangs is cut off, and is no answer either.
    const from = performance.now();
    expect(look(answers("exec sleep 20"), 200)).toEqual([expect.stringContaining("in time")]);
    expect(performance.now() - from).toBeLessThan(5000);
    const whole = look(answers("echo nogroup docker other")).join();
    expect(whole).toContain("can do anything on this host, through “docker”");
  });

  test("the user is looked up by the full path of the program, not through PATH", () => {
    const dir = tempDir();
    standIn("echo 65533", dir);
    const from = join(import.meta.dir, "../src/separation.ts");
    const program = `
      const { findUser } = await import(${JSON.stringify(from)});
      const fooled = Bun.spawnSync(["id", "-u"]).stdout.toString().trim();
      console.log(JSON.stringify([fooled, findUser("${BOT_USER}"), findUser("no-such-user-here")]));
    `;
    const { stdout } = Bun.spawnSync([process.execPath, "-e", program], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    });
    expect(JSON.parse(stdout.toString())).toEqual(["65533", findUser(BOT_USER), null]);
  });

  test(
    "many questions at once are one look at the bot's user",
    async () => {
      const it = await apartDesk();
      const question = { request: "0".repeat(20), action: "1" };
      const spawned = spyOn(Bun, "spawnSync");
      try {
        for (let i = 0; i < 5; i++)
          expect(await it.claim(question)).toMatchObject({ code: "unknown" });
        expect(spawned.mock.calls.length).toBeLessThanOrEqual(3);
        for (const [, options] of spawned.mock.calls as unknown as [unknown, object][]) {
          expect(options).toMatchObject({ timeout: expect.any(Number) });
        }
        // It is not believed for long.
        await Bun.sleep(2100);
        spawned.mockClear();
        await it.claim(question);
        expect(spawned.mock.calls).toHaveLength(3);
      } finally {
        spawned.mockRestore();
      }
    },
    TIME,
  );

  test("a setting that goes through a link is refused, wherever the link is", () => {
    const dir = realpathSync(tempDir());
    for (const name of ["shut", "shared", "page", "repo", "data", "backups", "cache"]) {
      mkdirSync(join(dir, name), { mode: 0o700 });
    }
    mkdirSync(join(dir, "app"));
    const env: Record<string, string> = {
      DESK_BOT_USER: "examplebot",
      DESK_SOCKET: join(dir, "shut/person.sock"),
      DESK_BOT_SOCKET: join(dir, "shared/bot.sock"),
      DESK_TOKEN_FILE: join(dir, "shared/bot-token"),
      DESK_WAKE_FILE: join(dir, "cache/wake.jsonl"),
      DESK_CLIENT_DIR: join(dir, "page"),
      DESK_DATA_DIR: join(dir, "data"),
      DESK_BACKUP_DIR: join(dir, "backups"),
      DESK_REPO: join(dir, "repo"),
    };
    const bot: BotUser = { name: "examplebot", uid: 65_533, groups: [65_533], groupNames: ["bot"] };
    const look = (changes: Record<string, string> = {}) =>
      problemsHere(testConfig({ ...env, ...changes }), {
        find: () => bot,
        app: join(dir, "app"),
        quick: true,
      });
    expect(look()).toEqual([]);
    // A link where only the Desk's user can change it is refused all the same.
    symlinkSync(dir, join(dir, "link"));
    for (const [name, path] of Object.entries(env)) {
      if (name === "DESK_BOT_USER") continue;
      expect([name, look({ [name]: path.replace(dir, join(dir, "link")) })]).toEqual([
        name,
        [
          `${name} goes through a link. Set it to the real path, ${path}, not ${path.replace(dir, join(dir, "link"))}.`,
        ],
      ]);
    }
    symlinkSync(join(dir, "gone"), join(dir, "shared/bot.sock"));
    expect(look().join()).toContain("Where DESK_BOT_SOCKET leads is not known");
    rmSync(join(dir, "shared/bot.sock"));

    // Where the bot can change the link, that is said too.
    const open = join(dir, "open");
    mkdirSync(open);
    Bun.spawnSync(["chmod", "777", open]);
    symlinkSync(join(dir, "page"), join(open, "page"));
    expect(look({ DESK_CLIENT_DIR: join(open, "page") })).toEqual([
      expect.stringContaining("DESK_CLIENT_DIR goes through a link"),
      `The bot’s user can change the Desk’s page: ${open}.`,
    ]);
    expect(firstWritable(join(open, "page"), bot)).toBe(open);
  });

  test(
    "a link put in the way while the server runs turns them off at the next question",
    async () => {
      const it = await apartDesk();
      const { request } = await it.ask(asks(1));
      await it.answer(request, [true]);
      const page = it.app.config.clientDir;
      renameSync(page, `${page}-real`);
      symlinkSync(`${page}-real`, page);
      expect(dirname(page)).toBe(it.dir);
      expect(await it.claim({ request: request.id, action: "1" })).toMatchObject({
        code: "off",
        reason: expect.stringContaining("DESK_CLIENT_DIR goes through a link"),
      });
    },
    TIME,
  );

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

test.each(MODES)(
  "each record is pushed to the remote that is named, and what is there changes nothing: %s",
  async (mode) => {
    const remote = join(tempDir(), "bot.git");
    Bun.spawnSync(["git", "init", "-q", "--bare", remote]);
    const it = await deskIn(mode, {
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
