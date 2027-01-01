import { type Repository, openRepo } from "gitsheets";
import { type AnyRecord, canonical } from "./approval-records.ts";

/*
 * The structure store: records in a git repository, written through gitsheets, one commit for each
 * change. This is the only module that touches the repository.
 */

/** Who made a change. It is the author of the commit. The Desk is always the committer. */
export interface Author {
  name: string;
  email: string;
}

const DESK: Author = { name: "Desk", email: "desk@localhost" };
const APPROVALS = "approvals";
const USES = "approval-uses";

/** One record for each answered request and for each standing approval. */
const APPROVALS_DEFINITION = `# The person's approvals, written by the Desk's server and by nothing else. A record changed any
# other way counts for nothing: the server compares each with its own log.
[gitsheet]
root = 'approvals'
path = '\${{ id }}'

[gitsheet.schema]
type = 'object'
required = ['id', 'type', 'thread', 'message', 'decided_at', 'decided_by']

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
required = ['id', 'line', 'kind', 'target', 'decision']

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
required = ['id', 'type', 'approval', 'kind', 'target', 'claimed_at']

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

const SHEETS = { [APPROVALS]: APPROVALS_DEFINITION, [USES]: USES_DEFINITION };
const sheetOf = (record: AnyRecord) => (record.type === "use" ? USES : APPROVALS);

export class StructureStore {
  readonly #repo: Repository;

  private constructor(repo: Repository) {
    this.#repo = repo;
  }

  /** Opens the repository, and adds the definition of each sheet that is not there yet. */
  static async open(gitDir: string): Promise<StructureStore> {
    const repo = await openRepo({ gitDir });
    if (!repo.branch) throw new Error("The repository has no branch checked out to write to.");
    const head = await repo.resolveRef("HEAD");
    const sheets = head ? await repo.listTree("HEAD", ".gitsheets") : null;
    const missing = Object.entries(SHEETS).filter(
      ([sheet]) => !sheets?.some(({ name }) => name === `${sheet}.toml`),
    );
    if (missing.length) {
      await repo.transact(
        { message: "feat(desk): add the approval sheets", author: DESK, committer: DESK },
        async (tx) => {
          for (const [sheet, text] of missing) await tx.writeFile(`.gitsheets/${sheet}.toml`, text);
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
          .sheet(sheetOf(record))
          .upsert(JSON.parse(canonical(record)) as Record<string, unknown>);
      }
    });
  }

  /** What the repository has now in the place of a record, whoever wrote it. */
  async read(record: AnyRecord): Promise<unknown> {
    // Opened each time, so a commit made by anything else is seen.
    const sheet = await this.#repo.openSheet(sheetOf(record));
    return sheet.get(record.type === "use" ? `${record.approval}/${record.id}` : record.id);
  }
}
