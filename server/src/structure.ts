import { type Repository, openRepo } from "gitsheets";
import { privateDir } from "./private.ts";
import {
  type AnyRecord,
  type UseRecord,
  type WithdrawalRecord,
  canonical,
} from "./approval-records.ts";

/*
 * The structure store: records in a git repository, written through gitsheets, one commit for each
 * change. This is the only module that touches the repository.
 */

/** Who made a change. It is the author of the commit. The Desk is always the committer. */
export interface Author {
  name: string;
  email: string;
}

export const DESK: Author = { name: "Desk", email: "desk@localhost" };
const APPROVALS = "approvals";
const USES = "approval-uses";
const WITHDRAWALS = "approval-withdrawals";

/**
 * One record for each answered request. Those of the type `standing` are from before standing approvals
 * were removed, and each is ended.
 */
const APPROVALS_DEFINITION = `# The person's approvals, written by the Desk's server and by nothing else. A record changed any
# other way counts for nothing: the server compares each with its own log.
[gitsheet]
root = 'approvals'
path = '\${{ id }}'

[gitsheet.schema]
type = 'object'
required = ['id', 'type', 'thread', 'message', 'decided_at', 'decided_by']

[gitsheet.schema.properties.mode]
type = 'string'
enum = ['plain', 'separate']

[gitsheet.schema.properties.id]
type = 'string'
pattern = '^[0-9a-f]{20}$'

[gitsheet.schema.properties.type]
type = 'string'
enum = ['request', 'standing']

[gitsheet.schema.properties.thread]
type = 'string'

[gitsheet.schema.properties.message]
type = 'string'

[gitsheet.schema.properties.decided_at]
type = 'string'

[gitsheet.schema.properties.decided_by]
type = 'string'

[gitsheet.schema.properties.actions]
type = 'array'
minItems = 1

[gitsheet.schema.properties.actions.items]
type = 'object'
required = ['id', 'line', 'decision']

[gitsheet.schema.properties.actions.items.properties.decision]
type = 'string'
enum = ['approved', 'declined']
`;

/** One record for each time an approval was used, in a directory for each approval. */
const USES_DEFINITION = `# Each use of an approval, written by the Desk's server: when the bot took it, and what came of it.
[gitsheet]
root = 'approval-uses'
path = '\${{ approval }}/\${{ id }}'

[gitsheet.schema]
type = 'object'
required = ['id', 'type', 'approval', 'claimed_at']

[gitsheet.schema.properties.mode]
type = 'string'
enum = ['plain', 'separate']

[gitsheet.schema.properties.id]
type = 'string'
pattern = '^[0-9a-f]{20}$'

[gitsheet.schema.properties.type]
type = 'string'
enum = ['use']

[gitsheet.schema.properties.approval]
type = 'string'
pattern = '^[0-9a-f]{20}$'

[gitsheet.schema.properties.claimed_at]
type = 'string'

[gitsheet.schema.properties.done]
type = 'object'
required = ['at', 'ok', 'outcome']
`;

/** One record for each action whose approval was taken back before it was used. */
const WITHDRAWALS_DEFINITION = `# Approvals that were taken back before they were used, written by the Desk's server.
[gitsheet]
root = 'approval-withdrawals'
path = '\${{ approval }}/\${{ action }}'

[gitsheet.schema]
type = 'object'
required = ['id', 'type', 'approval', 'action', 'withdrawn_at']

[gitsheet.schema.properties.id]
type = 'string'
pattern = '^[0-9a-f]{20}$'

[gitsheet.schema.properties.type]
type = 'string'
enum = ['withdrawal']

[gitsheet.schema.properties.approval]
type = 'string'
pattern = '^[0-9a-f]{20}$'

[gitsheet.schema.properties.action]
type = 'string'
pattern = '^[1-9][0-9]?$'
`;

const SHEETS = {
  [APPROVALS]: APPROVALS_DEFINITION,
  [USES]: USES_DEFINITION,
  [WITHDRAWALS]: WITHDRAWALS_DEFINITION,
};

/** Where a record stands: its sheet, and its place in it. */
function placeOf(record: AnyRecord): { sheet: string; path: string } {
  switch (record.type) {
    case "use":
      return { sheet: USES, path: `${record.approval}/${record.id}` };
    case "withdrawal":
      return { sheet: WITHDRAWALS, path: `${record.approval}/${record.action}` };
    default:
      return { sheet: APPROVALS, path: record.id };
  }
}

/** Makes an empty repository for the records, for the server's user only. One that is there stays. */
export function makeRepository(gitDir: string): void {
  privateDir(gitDir);
  const { exitCode, stderr } = Bun.spawnSync(
    ["git", "init", "--quiet", "--bare", "--initial-branch=desk", "--template=", gitDir],
    { stdout: "ignore", stderr: "pipe" },
  );
  if (exitCode !== 0) throw new Error(stderr.toString().trim() || "git init failed");
}

export class StructureStore {
  readonly #repo: Repository;

  private constructor(repo: Repository) {
    this.#repo = repo;
  }

  /** Opens the repository, and writes the definition of each sheet that is not there as it is here. */
  static async open(gitDir: string): Promise<StructureStore> {
    const repo = await openRepo({ gitDir });
    if (!repo.branch) throw new Error("The repository has no branch checked out to write to.");
    const head = await repo.resolveRef("HEAD");
    const sheets = head ? await repo.listTree("HEAD", ".gitsheets") : null;
    const due: [string, string][] = [];
    for (const [sheet, text] of Object.entries(SHEETS)) {
      const path = `.gitsheets/${sheet}.toml`;
      const isThere = sheets?.some(({ name }) => name === `${sheet}.toml`);
      const there = isThere ? await (await repo.readBlob("HEAD", path)).read() : null;
      if (there?.toString() !== text) due.push([path, text]);
    }
    if (due.length) {
      await repo.transact(
        { message: "feat(desk): define the approval sheets", author: DESK, committer: DESK },
        async (tx) => {
          for (const [path, text] of due) await tx.writeFile(path, text);
        },
      );
    }
    return new StructureStore(repo);
  }

  /** Sends each commit on to a remote of the repository, in the background. Returns the way to stop. */
  async pushTo(remote: string, failed: (error: unknown) => void): Promise<() => Promise<void>> {
    const daemon = await this.#repo.startPushDaemon({ remote });
    daemon.on("error", ({ err }) => failed(err));
    return () => daemon.stop({ timeoutMs: 5000 });
  }

  /** Writes whole records in one commit. All of them, or none. */
  async write(author: Author, message: string, records: AnyRecord[]): Promise<void> {
    await this.#repo.transact({ message, author, committer: DESK }, async (tx) => {
      for (const record of records) {
        // Without undefined fields, which TOML has no way to write.
        await tx
          .sheet(placeOf(record).sheet)
          .upsert(JSON.parse(canonical(record)) as Record<string, unknown>);
      }
    });
  }

  /** What the repository has now in the place of a record, whoever wrote it. */
  async read(record: AnyRecord): Promise<unknown> {
    // Opened each time, so a commit made by anything else is seen.
    const { sheet, path } = placeOf(record);
    return (await this.#repo.openSheet(sheet)).get(path);
  }

  /**
   * What the repository says became of one action of a request: its uses and its withdrawal. The
   * server's log can be from a backup made before either. Throws when a record cannot be read.
   */
  async after(
    approval: string,
    action: string,
  ): Promise<{ uses: UseRecord[]; withdrawal: WithdrawalRecord | undefined }> {
    const find = async (name: string): Promise<unknown[]> =>
      (await this.#repo.openSheet(name)).queryAll({ approval, action });
    const [withdrawal] = (await find(WITHDRAWALS)) as WithdrawalRecord[];
    return { uses: (await find(USES)) as UseRecord[], withdrawal };
  }
}
