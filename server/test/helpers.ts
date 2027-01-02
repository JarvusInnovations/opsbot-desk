import type { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions } from "fastify";
import type { Attachment, Message } from "../src/api.ts";
import { type Config, resolveConfig } from "../src/config.ts";
import { Push } from "../src/push.ts";
import { buildServer } from "../src/server.ts";
import type { NewBotPost, Store } from "../src/store/store.ts";

export const PERSON = "sam@example.com";
export const HOST = "desk.example.com";
/** What the proxy adds, and the host it passes on. */
export const ME = { "tailscale-user-login": PERSON, host: HOST };
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const cleanups: (() => Promise<unknown> | unknown)[] = [];
export const cleanUp = (work: () => Promise<unknown> | unknown) => cleanups.push(work);

/** Undoes what a test set up, the latest first. The preload runs it after every test. */
export async function runCleanups(): Promise<void> {
  const failed: unknown[] = [];
  while (cleanups.length) {
    try {
      await cleanups.pop()?.();
    } catch (error) {
      failed.push(error);
    }
  }
  if (failed.length) throw failed[0];
}

/** Every directory the tests have made. */
export const tempDirs: string[] = [];

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "desk-test-"));
  tempDirs.push(dir);
  cleanUp(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Makes a store as it was before it kept what each setter called a thread. */
export function withoutNames(db: Database): void {
  for (const name of ["auto_title", "bot_title", "person_title", "bot_icon", "person_icon"]) {
    db.run(`ALTER TABLE threads DROP COLUMN ${name}`);
  }
}

/** The same, as it was before it kept when the reading of something ended. Call it first. */
export function withoutReadEnds(db: Database): void {
  db.run("DROP INDEX messages_being_read");
  db.run("DROP INDEX card_answers_being_read");
  for (const table of ["messages", "card_answers", "record_dones"]) {
    db.run(`ALTER TABLE ${table} DROP COLUMN read_ended_at`);
  }
}

/** The same, as it was before a thread could be archived. */
export function withoutArchive(db: Database): void {
  db.run("DROP INDEX threads_archived");
  for (const name of ["at", "by", "reason", "cursor"]) {
    db.run(`ALTER TABLE threads DROP COLUMN archived_${name}`);
  }
}

/** The same, as it was before it kept what the bot tells of its records. */
export function withoutRecords(db: Database): void {
  for (const table of [
    "record_starts",
    "record_threads",
    "record_dones",
    "told_records",
    "told_sheets",
    "record_links",
  ]) {
    db.run(`DROP TABLE ${table}`);
  }
}

/** The same, as it was before a notice could name a pad. */
export function withoutPads(db: Database): void {
  db.run("ALTER TABLE changes DROP COLUMN pad");
}

/** The same, as it was before a Done on a record could have a note. */
export function withoutDoneNotes(db: Database): void {
  db.run("DROP INDEX record_dones_by_note");
  for (const name of ["handed_at", "note", "note_at", "note_id"]) {
    db.run(`ALTER TABLE record_dones DROP COLUMN ${name}`);
  }
}

/** The same, as it was before the bot could link a worker to what it owes. */
export function withoutOwedWorkers(db: Database): void {
  db.run("DROP TABLE owed_workers");
  db.run("ALTER TABLE owed DROP COLUMN rev");
}

/** The same, as it was before it kept what the person saw of a pull request on a message's card. */
function withoutNamedLooks(db: Database): void {
  for (const name of ["head", "base", "at", "by"]) {
    db.run(`ALTER TABLE item_references DROP COLUMN looked_${name}`);
  }
}

/** The same, as it was before a worker had pull requests. Call it before all the others. */
export function withoutWorkReferences(db: Database): void {
  // That came later still.
  withoutNamedLooks(db);
  db.run("DROP VIEW reference_threads");
  db.run("DROP TABLE work_references");
  db.run("DROP INDEX work_by_branch");
  for (const name of ["repo", "branch", "branch_by", "branch_at", "branch_found_at"]) {
    db.run(`ALTER TABLE work DROP COLUMN ${name}`);
  }
}

/** The same, as it was before the Desk wrote to records of the bot's. */
export function withoutActs(db: Database): void {
  db.run("DROP TABLE record_acts");
  db.run("ALTER TABLE record_dones DROP COLUMN act");
}

/** The same, as it was before what the bot owes could wake by itself. */
export function withoutOwedWakes(db: Database): void {
  db.run("DROP TABLE desk_lines");
  db.run("DROP INDEX owed_scheduled");
  db.run("DROP INDEX owed_woken");
  for (const name of ["wakes_at", "woke_at", "wakes"]) {
    db.run(`ALTER TABLE owed DROP COLUMN ${name}`);
  }
}

/** The same, as it was before it kept what the person saw of a pull request, and merged. */
export function withoutLooks(db: Database): void {
  for (const name of ["head", "base", "at", "by"]) {
    db.run(`ALTER TABLE your_steps DROP COLUMN looked_${name}`);
  }
  db.run("ALTER TABLE your_step_answers DROP COLUMN merge");
}

/** The same, as it was before it had the mirror of a calendar. */
export function withoutCalendar(db: Database): void {
  for (const table of ["calendar_events", "calendar_days"]) db.run(`DROP TABLE ${table}`);
  db.run("ALTER TABLE changes DROP COLUMN date");
}

/** The same, as it was before it worked out how a worker stands from timed reports. */
export function withoutWorkReports(db: Database): void {
  db.run("DROP INDEX work_by_session");
  for (const name of ["told_at", "ended_by", "waits_on", "waits", "more_at", "session"]) {
    db.run(`ALTER TABLE work DROP COLUMN ${name}`);
  }
}

/** The same, as it was before a message could carry lines of a pad. */
export function withoutSentLines(db: Database): void {
  db.run("DROP TABLE pad_pending");
  db.run("DROP TABLE message_pads");
}

/** The same, as it was before it kept which threads the bot started. */
export function withoutBotStarts(db: Database): void {
  db.run("DROP TABLE bot_starts");
}

let topics = 0;
/** A topic no other chat has. */
export const newTopic = () => `test-topic-${++topics}`;

/** A chat the bot starts, straight in a store and with no limit. */
export function startedByBot(store: Store, title: string, post: NewBotPost): Message {
  const started = store.startFromBot({ title, topic: newTopic() }, post, Number.MAX_SAFE_INTEGER);
  if ("existing" in started) throw new Error("There is such a thread.");
  return started.message;
}

let keys = 0;
export const sendKey = () => `test-key-${String(++keys).padStart(12, "0")}`;

export function testConfig(env: Record<string, string> = {}): Config {
  const dir = tempDir();
  return resolveConfig({
    DESK_ALLOWED_IDENTITY: PERSON,
    DESK_ALLOWED_HOSTS: HOST,
    DESK_DATA_DIR: join(dir, "data"),
    DESK_CLIENT_DIR: join(dir, "no-client"),
    DESK_WAKE_FILE: join(dir, "cache", "wake.jsonl"),
    DESK_LOG_LEVEL: "silent",
    ...env,
  });
}

/** A whole Desk, with calls made as the person and as the bot. */
export class TestDesk {
  readonly pushed: { endpoint: string; payload: Record<string, string> }[] = [];
  /** What the fake push service answers with next, when it is not 201. */
  pushFails: number[] = [];
  /** What was written to the log about pushes. */
  readonly pushLog: Record<string, unknown>[] = [];
  app!: FastifyInstance;
  token = "";

  static async start(
    config = testConfig(),
    now?: () => Date,
    more: Omit<NonNullable<Parameters<typeof buildServer>[1]>, "now"> = {},
  ): Promise<TestDesk> {
    return TestDesk.around(await buildServer(config, { ...more, ...(now ? { now } : {}) }));
  }

  /** Gives a server the calls below and a push service that is not one. */
  static async around(app: FastifyInstance): Promise<TestDesk> {
    const desk = new TestDesk();
    desk.app = app;
    const { config } = app;
    desk.token = (
      await Bun.file(config.tokenFile ?? join(config.dataDir, "bot-token")).text()
    ).trim();
    cleanUp(() => desk.app.close());
    const push = new Push({
      store: desk.app.store,
      person: PERSON,
      log: {
        info: (line: object, msg: string) =>
          void desk.pushLog.push({ level: "info", msg, ...line }),
        warn: (line: object, msg: string) =>
          void desk.pushLog.push({ level: "warn", msg, ...line }),
        error: (error: Error, msg: string) =>
          void desk.pushLog.push({ level: "error", msg, error }),
      } as unknown as FastifyInstance["log"],
      contact: config.pushContact,
      retryMs: [1, 1, 1],
      send: async ({ endpoint }, payload) => {
        const refused = desk.pushFails.shift();
        if (refused) throw Object.assign(new Error("refused"), { statusCode: refused });
        desk.pushed.push({ endpoint, payload: JSON.parse(payload) });
        return 201;
      },
    });
    desk.app.push.notify = (notice) => push.notify(notice);
    return desk;
  }

  person(method: InjectOptions["method"], url: string, payload?: InjectOptions["payload"]) {
    return this.app.inject({
      method,
      url,
      headers: { ...ME, "x-forwarded-for": "100.64.0.1", "x-desk": "1" },
      ...(payload === undefined ? {} : { payload }),
    });
  }

  bot(method: InjectOptions["method"], url: string, payload?: InjectOptions["payload"]) {
    return this.app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${this.token}` },
      ...(payload === undefined ? {} : { payload }),
    });
  }

  async say(text: string, thread?: string, extra: Record<string, unknown> = {}): Promise<Message> {
    const url = thread ? `/api/threads/${thread}/messages` : "/api/threads";
    const reply = await this.person("POST", url, { text, key: sendKey(), ...extra });
    if (reply.statusCode !== 201) throw new Error(reply.body);
    return reply.json();
  }

  /** The bot starts a chat, on a topic of its own unless the body has one. */
  startChat(body: Record<string, unknown>) {
    return this.bot("POST", "/api/bot/threads", { topic: newTopic(), ...body });
  }

  async post(message: Message, body: Record<string, unknown>) {
    return this.bot("POST", `/api/bot/threads/${message.thread}/messages`, {
      answers: message.id,
      ...body,
    });
  }

  async upload(name: string, body: Buffer, as: "person" | "bot" = "person") {
    return this[as]("POST", `/api/attachments?name=${encodeURIComponent(name)}`, body);
  }

  /** The lines in the wake file, once there are any: the server writes them after it answers. */
  async wakeLines(): Promise<string[]> {
    const file = Bun.file(this.app.config.wakeFile ?? "");
    for (let i = 0; i < 100 && !(await file.exists()); i++) await Bun.sleep(10);
    // Long enough for a line too many to show up as well.
    await Bun.sleep(30);
    return (await file.text()).trim().split("\n");
  }

  async file(name: string, body: Buffer): Promise<Attachment> {
    const reply = await this.upload(name, body);
    if (reply.statusCode !== 201) throw new Error(reply.body);
    return reply.json();
  }
}
