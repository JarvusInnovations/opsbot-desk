import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringifyRecord } from "gitsheets";
import type { Config } from "../src/config.ts";
import type { RecordChange, RecordsState } from "../src/api.ts";
import { TestDesk, tempDir, testConfig } from "./helpers.ts";

/*
 * A bot's repository as the Desk meets it: the bare remote, and the bot's own checkout of it. The
 * server's clone is the third. All of them are on this disk, which a setting could not name.
 */

const SHEETS = join(import.meta.dir, "../../skills/opsbot-desk/templates/sheets");
export const sheetText = (name: string) => readFileSync(join(SHEETS, `${name}.toml`), "utf8");

export const TASKS = { task: { sheet: "tasks" } };

/** A task as the bot keeps it, with fields that are none of the Desk's. */
export const task = (fields: Record<string, unknown>, body = "") =>
  `+++\n${stringifyRecord(fields)}+++\n\n${body}`;

export class BotRepository {
  readonly dir = tempDir();
  readonly origin = join(this.dir, "origin.git");
  readonly checkout = join(this.dir, "bot");

  constructor(files: Record<string, string> = {}, contracts: unknown = TASKS) {
    const run = (...args: string[]) => Bun.spawnSync(["git", ...args]);
    run("init", "-q", "--bare", "-b", "main", this.origin);
    run("clone", "-q", this.origin, this.checkout);
    this.git("checkout", "-q", "-B", "main");
    this.write({
      "opsbot.json": JSON.stringify({ name: "examplebot", streams: { desk: { contracts } } }),
      ".gitsheets/tasks.toml": sheetText("tasks"),
      ...files,
    });
    this.commit("The bot's own");
    this.push();
  }

  at(dir: string, ...args: string[]): string {
    const who = ["-c", "user.name=Bot", "-c", "user.email=bot@example.com"];
    const { stdout, stderr, exitCode } = Bun.spawnSync(["git", "-C", dir, ...who, ...args]);
    if (exitCode) throw new Error(`git ${args.join(" ")}: ${stderr}`);
    return stdout.toString().trimEnd();
  }
  git = (...args: string[]) => this.at(this.checkout, ...args);
  remote = (...args: string[]) => this.at(this.origin, ...args);

  write(files: Record<string, string | null>): void {
    for (const [path, text] of Object.entries(files)) {
      const file = join(this.checkout, path);
      mkdirSync(dirname(file), { recursive: true });
      if (text === null) rmSync(file);
      else writeFileSync(file, text);
    }
  }
  commit(message: string): void {
    this.git("add", "-A");
    this.git("commit", "-qm", message);
  }
  push = () => this.git("push", "-q", "origin", "HEAD:main");
  /** What the bot does in a cycle: some files, a commit and a push. */
  save(files: Record<string, string | null>, message = "The bot again"): void {
    this.write(files);
    this.commit(message);
    this.push();
  }
  /** The remote is gone, as when the network is. */
  down = () => renameSync(this.origin, `${this.origin}.away`);
  up = () => renameSync(`${this.origin}.away`, this.origin);

  /** A Desk that names no remote, and keeps pads in the bot's own checkout. */
  oldConfig = (env: Record<string, string> = {}): Config =>
    testConfig({ DESK_PADS_REPO: this.checkout, ...env });

  config(env: Record<string, string> = {}): Config {
    const config = testConfig(env);
    config.records = { ...config.records, remote: this.origin, tokenFile: null };
    return config;
  }
}

/** A Desk on such a repository, once it has read it. */
export async function deskOn(
  repo: BotRepository,
  env?: Record<string, string>,
  now?: () => Date,
  isOld = false,
) {
  const desk = await TestDesk.start(isOld ? repo.oldConfig(env) : repo.config(env), now);
  await desk.app.records.sync();
  return Object.assign(desk, {
    clone: join(desk.app.config.dataDir, "records.git"),
    state: async (): Promise<RecordsState> =>
      (await desk.bot("GET", "/api/bot/health")).json().records,
    sheets: async () => (await desk.person("GET", "/api/open?needs=you")).json().sheets,
    rows: async (): Promise<string[]> =>
      (await desk.person("GET", "/api/open?needs=you"))
        .json()
        .sheets.flatMap(({ records }: { records: { id: string }[] }) =>
          records.map(({ id }) => id),
        ),
    done: (id: string, note?: string, sheet = "tasks") =>
      desk.person("POST", "/api/records/done", { sheet, id, ...(note ? { note } : {}) }),
    changes: async (): Promise<RecordChange[]> =>
      (await desk.bot("GET", "/api/bot/records/changes?since=2020-01-01T00:00:00Z")).json().changes,
  });
}
