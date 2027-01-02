import type { RecordChange, RecordName } from "../api.ts";
import { newId } from "../ids.ts";
import type { ContractName } from "../records/contracts.ts";
import type { Value } from "../records/reader.ts";
import type { Overruled, Sets, ToWrite, Written } from "../records/writer.ts";
import type { Author } from "../structure.ts";
import type { Lent } from "./references.ts";

/** What the person does to a record of the bot's, before it is written. */
export type NewAct = Pick<ToWrite, "author" | "contract" | "did" | "sets"> & {
  by: string;
  sheet: string;
  record: string;
};

/** An act that the bot's remote does not have yet. */
export type OpenAct = ToWrite & {
  sheet: string;
  title: string;
  /** What the remote had when it was last written. */
  base: string | null;
  /** Why it cannot be written. Null: nothing stands in its way but the remote. */
  problem: string | null;
};

interface Row {
  id: string;
  at: string;
  by: string;
  author: string;
  contract: ContractName;
  sheet: string;
  record: string;
  title: string;
  did: string;
  sets: string;
  before: string | null;
  base: string | null;
  commit_id: string | null;
  landed_at: string | null;
  problem: string | null;
  overruled: string;
  restored: number;
}

const open = (row: Row): OpenAct => ({
  id: row.id,
  author: JSON.parse(row.author) as Author,
  contract: row.contract,
  sheet: row.sheet,
  record: row.record,
  title: row.title,
  did: row.did,
  sets: JSON.parse(row.sets) as Sets,
  before: row.before === null ? null : (JSON.parse(row.before) as Sets),
  base: row.base,
  commit: row.commit_id,
  problem: row.problem,
});

const changeFrom = (row: Row): RecordChange => {
  const sets = JSON.parse(row.sets) as Record<string, Value | null>;
  const before = JSON.parse(row.before ?? "{}") as Record<string, Value | null>;
  return {
    id: row.id,
    at: row.landed_at ?? row.at,
    record: { sheet: row.sheet, id: row.record },
    contract: row.contract,
    title: row.title,
    did: row.did,
    // What the sheet has no field for was not written.
    changed: Object.keys(before).map((field) => ({
      field,
      from: before[field] ?? null,
      to: sets[field] ?? null,
    })),
    overruled: JSON.parse(row.overruled) as Overruled[],
    restored: row.restored === 1,
  };
};

/**
 * What the person did to records of the bot's. An act is here before it is a commit, and is done with
 * once the bot's remote has it, so none is lost whatever fails in between. Then it is an item for the
 * bot. It is no copy of the record: nothing reads how a record stands from here.
 */
export class ActRows {
  readonly #lent: Lent;

  constructor(lent: Lent) {
    this.#lent = lent;
  }

  /** In a transaction of the caller's. */
  add({ author, sets, ...act }: NewAct, title: string): string {
    const id = newId();
    this.#lent.db
      .query(
        `INSERT INTO record_acts (id, at, by, author, contract, sheet, record, title, did, sets)
         VALUES ($id, $at, $by, $author, $contract, $sheet, $record, $title, $did, $sets)`,
      )
      .run({
        ...act,
        id,
        title,
        at: this.#lent.at(),
        author: JSON.stringify(author),
        sets: JSON.stringify(sets),
      });
    return id;
  }

  /** Those the remote does not have, in the order in which they were done. */
  open(): OpenAct[] {
    const rows = this.#lent.db
      .query("SELECT * FROM record_acts WHERE landed_at IS NULL ORDER BY seq")
      .all() as Row[];
    return rows.map(open);
  }

  /** Whether the person did this to a record and the clone has no commit of it yet. */
  isWaiting({ sheet, id }: RecordName, did: string): boolean {
    const row = this.#lent.db
      .query(
        `SELECT 1 FROM record_acts WHERE sheet = $sheet AND record = $id AND did = $did
         AND landed_at IS NULL AND commit_id IS NULL AND problem IS NULL`,
      )
      .get({ sheet, id, did });
    return row !== null;
  }

  /** Whether what the person did to a record was written to it. */
  hasCommit({ sheet, id }: RecordName, did: string): boolean {
    const row = this.#lent.db
      .query(
        `SELECT 1 FROM record_acts WHERE sheet = $sheet AND record = $id AND did = $did
         AND (commit_id IS NOT NULL OR landed_at IS NOT NULL)`,
      )
      .get({ sheet, id, did });
    return row !== null;
  }

  /** It is a commit in the clone. What the bot had written is kept from every time it was put on top. */
  written(id: string, base: string, done: Written): void {
    const row = this.#lent.db
      .query("SELECT overruled FROM record_acts WHERE id = $id")
      .get({ id }) as { overruled: string } | null;
    const before = JSON.parse(row?.overruled ?? "[]") as Overruled[];
    const fields = new Set(done.overruled.map(({ field }) => field));
    this.#lent.db
      .query(
        `UPDATE record_acts SET commit_id = $commit, base = $base, before = $before, title = $title,
           problem = NULL, overruled = $overruled, restored = max(restored, $restored)
         WHERE id = $id`,
      )
      .run({
        id,
        base,
        commit: done.commit,
        before: JSON.stringify(done.before),
        title: done.title,
        overruled: JSON.stringify([
          ...before.filter(({ field }) => !fields.has(field)),
          ...done.overruled,
        ]),
        restored: Number(done.restored),
      });
  }

  /** It cannot be written for now. It is tried again on whatever the bot pushes next. */
  stuck(id: string, problem: string): void {
    this.#lent.db
      .query("UPDATE record_acts SET problem = $problem WHERE id = $id")
      .run({ id, problem });
  }

  /** The remote has them. */
  landed(ids: string[]): void {
    if (!ids.length) return;
    this.#lent.write(() => {
      const query = this.#lent.db.query(
        "UPDATE record_acts SET landed_at = $at, problem = NULL WHERE id = $id AND landed_at IS NULL",
      );
      let count = 0;
      for (const id of ids) count += query.run({ id, at: this.#lent.at() }).changes;
      if (count) this.#lent.log("record.written", null);
    });
  }

  /** The person was told that it was not done. In a transaction of the caller's. */
  drop(id: string): void {
    this.#lent.db.query("DELETE FROM record_acts WHERE id = $id").run({ id });
  }

  /** What the bot is told at its next check: what its remote has since a time, the oldest first. */
  since(since: string): RecordChange[] {
    const rows = this.#lent.db
      .query(
        `SELECT * FROM record_acts WHERE landed_at >= $since AND before IS NOT NULL
         ORDER BY landed_at, seq LIMIT 500`,
      )
      .all({ since }) as Row[];
    // Where the bot had done the same, nothing is left to tell.
    return rows
      .map(changeFrom)
      .filter(
        ({ changed, overruled, restored }) =>
          overruled.length ||
          restored ||
          changed.some(({ from, to }) => JSON.stringify(from) !== JSON.stringify(to)),
      );
  }
}
