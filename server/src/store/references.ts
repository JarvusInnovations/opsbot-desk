import type { Database } from "bun:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { ChangeType, Looked, Reference, ReferenceDetail } from "../api.ts";
import { newId } from "../ids.ts";
import { type Item, keyOf } from "../references/address.ts";
import {
  detailIn,
  type Facts,
  mergedFrom,
  partsIn,
  placeIn,
  type Seen,
} from "../references/github.ts";

/** What the rest of the store lends its parts. */
export interface Lent {
  db: Database;
  /** The time, as it is stored. */
  at: () => string;
  write: <T>(work: () => T) => T;
  log: (type: ChangeType, thread: string | null, message?: string | null) => number;
}

interface Row {
  id: string;
  repo: string;
  number: number;
  type: Reference["type"];
  state: Reference["state"];
  title: string | null;
  checks: Reference["checks"];
  review: Reference["review"];
  opened_at: string | null;
  rev: number;
  /** The checks are kept in it alone, so they go when it does. */
  seen: string;
  looked_head: string | null;
  looked_base: string | null;
}

const COLUMNS =
  "r.id, r.repo, r.number, r.type, r.state, r.title, r.checks, r.review, r.opened_at, r.rev, r.seen, r.looked_head, r.looked_base";
const SHOWN = ["type", "state", "title", "checks", "review", "opened_at"] as const;
/** An item was asked for this lately is not asked for again because it was named again. */
const LATELY_MS = 60_000;
/** How many items the opening of one thread can bring up again. */
const REOPEN = 20;

/**
 * How the pull requests and issues that were named stand, and where they were named. One row for each,
 * whoever names it. It is the one place for that: whatever learns something of an item writes it here,
 * whatever shows an item reads it here, and every thread that names it is told of a change.
 */
export class ReferenceRows {
  readonly #lent: Lent;
  readonly #tags: ReadonlyMap<string, string>;
  readonly #mayMerge: (repo: string) => boolean;
  /** Counts what was asked of GitHub, and says for each item from which of those it was written last. */
  #asked = 0;
  readonly #writtenFrom = new Map<string, number>();

  /** `mayMerge` says whether the person gave a token to merge with for a repository. */
  constructor(
    lent: Lent,
    tags: ReadonlyMap<string, string>,
    mayMerge: (repo: string) => boolean = () => false,
  ) {
    this.#lent = lent;
    this.#tags = tags;
    this.#mayMerge = mayMerge;
  }

  /** What is shown of the answers. How a merge stands is nobody's news where there is no button. */
  #parts(repo: string, seen: Seen): ReturnType<typeof partsIn> {
    const parts = partsIn(seen);
    return this.#mayMerge(repo) ? parts : { ...parts, merge: null };
  }

  /**
   * To be called before GitHub is asked about an item, and handed in with what came of it. An answer
   * that was asked for before the one that is kept is older, however late it comes, and is dropped.
   */
  ask(): number {
    this.#asked += 1;
    return this.#asked;
  }

  #isNewest(id: string, asked: number): boolean {
    if (asked < (this.#writtenFrom.get(id) ?? 0)) return false;
    this.#writtenFrom.set(id, asked);
    return true;
  }

  #shown = ({ id, seen, looked_head: head, looked_base: base, ...row }: Row): Reference => {
    const parts = this.#parts(row.repo, JSON.parse(seen) as Seen);
    return {
      id,
      ...row,
      ...parts,
      looked: parts.merge && head && base ? { head, base } : null,
      tag: this.#tags.get(row.repo.toLowerCase()) ?? null,
    };
  };

  /** The item of an address, when a message named it. */
  find(item: Pick<Item, "repo" | "number">): Reference | null {
    const row = this.#lent.db
      .query("SELECT id FROM item_references WHERE key = $key")
      .get({ key: keyOf(item) }) as { id: string } | null;
    return row && this.get(row.id);
  }

  /** An item as it is read: what its addresses answered last with it. */
  kept(id: string): (Item & { seen: Seen }) | null {
    const row = this.#lent.db
      .query("SELECT repo, number, type, seen FROM item_references WHERE id = $id")
      .get({ id }) as (Item & { seen: string }) | null;
    return row && { ...row, seen: JSON.parse(row.seen) as Seen };
  }

  /** What is known of an item besides how it stands, and when it was read. Null: there is none such. */
  detail(id: string): { detail: ReferenceDetail | null; read_at: string | null } | null {
    const row = this.#lent.db
      .query("SELECT seen, read_at FROM item_references WHERE id = $id")
      .get({ id }) as { seen: string; read_at: string | null } | null;
    return row && { detail: detailIn(JSON.parse(row.seen) as Seen), read_at: row.read_at };
  }

  /**
   * It was merged, as GitHub answered to the merge. That is known before GitHub is read again, and is
   * never taken back. An address from before its repository was renamed names the same one.
   */
  merged(id: string, commit: string | null): void {
    const place = placeIn(this.kept(id)?.seen ?? {});
    for (const one of [id, ...(place === null ? [] : this.#alsoAt(id, place))]) {
      const now = this.get(one);
      if (!now || now.state === "merged") continue;
      const { title, opened_at } = now;
      const facts = {
        type: "pr",
        state: "merged",
        title,
        checks: null,
        review: null,
        opened_at,
      } as const;
      this.record(one, facts, mergedFrom(this.kept(one)?.seen ?? {}, commit), () => null);
    }
  }

  /** The other rows of the same pull request, which was named by another name of its repository. */
  #alsoAt(id: string, place: string): string[] {
    const rows = this.#lent.db
      .query(
        `SELECT id, seen FROM item_references WHERE id <> $id AND type = 'pr'
           AND number = (SELECT number FROM item_references WHERE id = $id)`,
      )
      .all({ id }) as { id: string; seen: string }[];
    return rows.flatMap((row) => (placeIn(JSON.parse(row.seen) as Seen) === place ? [row.id] : []));
  }

  /** What the person saw of it on its own card, also once it has ended. */
  lookedAt(id: string): Looked | null {
    return this.#lent.db
      .query(
        `SELECT looked_head AS head, looked_base AS base FROM item_references
         WHERE id = $id AND looked_head IS NOT NULL`,
      )
      .get({ id }) as Looked | null;
  }

  /**
   * Keeps what the person saw of it on its own card, as a step does with its pull request (steps.ts).
   * What the card first showed stays, unless they said that they looked `again`.
   */
  look(id: string, by: string, { head, base }: Looked, again: boolean): Reference | null {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const row = db
        .query("SELECT looked_head, looked_base FROM item_references WHERE id = $id")
        .get({ id }) as Pick<Row, "looked_head" | "looked_base"> | null;
      if (!row) return null;
      const isSame = row.looked_head === head && row.looked_base === base;
      if (row.looked_head === null || (again && !isSame)) {
        db.query(
          `UPDATE item_references SET looked_head = $head, looked_base = $base, looked_at = $at,
             looked_by = $by, rev = rev + 1 WHERE id = $id`,
        ).run({ id, head, base, at: at(), by });
        this.#tell(id, log);
      }
      return this.get(id);
    });
  }

  get(id: string): Reference | null {
    const row = this.#lent.db
      .query(`SELECT ${COLUMNS} FROM item_references r WHERE r.id = $id`)
      .get({ id }) as Row | null;
    return row && this.#shown(row);
  }

  /** Those a message names, in the order it does. */
  ofMessage(message: string): Reference[] {
    const rows = this.#lent.db
      .query(
        `SELECT ${COLUMNS} FROM mentions m JOIN item_references r ON r.id = m.reference_id
         WHERE m.message_id = $message ORDER BY m.position`,
      )
      .all({ message }) as Row[];
    return rows.map(this.#shown);
  }

  /** Those a thread names or its workers have, each once. */
  ofThread(thread: string): Reference[] {
    const rows = this.#lent.db
      .query(
        `SELECT ${COLUMNS} FROM item_references r
         WHERE r.id IN (SELECT reference_id FROM reference_threads WHERE thread_id = $thread)`,
      )
      .all({ thread }) as Row[];
    return rows.map(this.#shown);
  }

  /**
   * The row of an item that was named, in a transaction of the caller's. What ended stays merged for
   * good. Anything else is asked for soon, but not twice in a minute.
   */
  named(item: Item, at = this.#lent.at()): string {
    const { id } = this.#lent.db
      .query(
        `INSERT INTO item_references (id, key, repo, number, type, lively_at, next_at)
         VALUES ($id, $key, $repo, $number, $type, $at, $at)
         ON CONFLICT (key) DO UPDATE SET lively_at = max(lively_at, excluded.lively_at),
           type = CASE WHEN state = 'unknown' AND excluded.type = 'pr' THEN 'pr' ELSE type END,
           next_at = CASE WHEN state = 'merged' THEN NULL
             ELSE max(excluded.next_at, coalesce(
               strftime('%Y-%m-%dT%H:%M:%fZ', read_at, '+${LATELY_MS / 1000} seconds'), '')) END
         RETURNING id`,
      )
      .get({ id: newId(), key: keyOf(item), ...item, at }) as { id: string };
    return id;
  }

  /**
   * Records that a message names items, in a transaction of the caller's. Returns each with whether
   * the thread has no card of it yet. `at` is when the message was sent.
   */
  mention(
    thread: string,
    message: string,
    items: Item[],
    at = this.#lent.at(),
  ): { id: string; isFirst: boolean }[] {
    const { db } = this.#lent;
    return items.map((item, position) => {
      const id = this.named(item, at);
      const shown = db
        .query(
          `SELECT 1 FROM mentions m JOIN cards c ON c.message_id = m.message_id
           WHERE m.thread_id = $thread AND m.reference_id = $id AND c.kind = 'reference'
             AND json_extract(c.body, '$.reference') = $id LIMIT 1`,
        )
        .get({ thread, id });
      db.query(
        `INSERT OR IGNORE INTO mentions (message_id, reference_id, thread_id, position)
         VALUES ($message, $id, $thread, $position)`,
      ).run({ message, id, thread, position });
      return { id, isFirst: !shown };
    });
  }

  /**
   * The item whose turn it is, of the repositories that may be asked for now: one that was never
   * read, the latest first, or else the one due first.
   */
  due(now: Date, may: (repo: string) => boolean): (Item & { id: string; seen: Seen }) | null {
    const repos = this.#lent.db
      .query("SELECT DISTINCT repo FROM item_references WHERE next_at <= $now")
      .all({ now: now.toISOString() }) as { repo: string }[];
    const open = repos.filter(({ repo }) => may(repo)).map(({ repo }) => repo);
    if (open.length === 0) return null;
    const row = this.#lent.db
      .query(
        `SELECT id, repo, number, type, seen FROM item_references WHERE next_at <= $now
           AND repo IN (SELECT value FROM json_each($repos))
         ORDER BY read_at IS NOT NULL, CASE WHEN read_at IS NULL THEN lively_at END DESC, next_at
         LIMIT 1`,
      )
      .get({ now: now.toISOString(), repos: JSON.stringify(open) }) as
      | (Item & { id: string; seen: string })
      | null;
    return row && { ...row, seen: JSON.parse(row.seen) as Seen };
  }

  /**
   * Keeps what GitHub said. Only what can be seen is a change, and is told to every thread that
   * names the item. `pace` says how long until the next time, from how long nothing came of it, and
   * `asked` when it was asked for.
   */
  record(
    id: string,
    facts: Facts,
    seen: Seen,
    pace: (idleMs: number) => number | null,
    asked = this.ask(),
  ): void {
    const { db, at, write, log } = this.#lent;
    write(() => {
      const before = db
        .query(`SELECT ${COLUMNS}, r.read_at, r.lively_at FROM item_references r WHERE r.id = $id`)
        .get({ id }) as (Row & { read_at: string | null; lively_at: string }) | null;
      // A merge is for good, so an answer that says otherwise was on its way while it happened.
      if (!before || (before.state === "merged" && facts.state !== "merged")) return;
      if (!this.#isNewest(id, asked)) return;
      const now = at();
      const isChanged =
        SHOWN.some((name) => before[name] !== facts[name]) ||
        !isDeepStrictEqual(
          this.#parts(before.repo, JSON.parse(before.seen) as Seen),
          this.#parts(before.repo, seen),
        );
      // The first answer is no change of the item's: it may have stood so for a year.
      const lively = isChanged && before.read_at ? now : before.lively_at;
      const wait = pace(Date.parse(now) - Date.parse(lively));
      db.query(
        `UPDATE item_references SET type = $type, state = $state, title = $title, checks = $checks,
           review = $review, opened_at = $opened_at, seen = $seen, read_at = $now,
           lively_at = $lively, next_at = $next, rev = rev + $step WHERE id = $id`,
      ).run({
        ...facts,
        id,
        seen: JSON.stringify(seen),
        now,
        lively,
        next: wait === null ? null : new Date(Date.parse(now) + wait).toISOString(),
        step: isChanged ? 1 : 0,
      });
      if (isChanged) this.#tell(id, log);
    });
  }

  /** The item is not there, or not for this token. Its title stays, and how it stands does not. */
  lose(id: string, asked = this.ask()): void {
    const { db, at, write, log } = this.#lent;
    write(() => {
      if (!this.#isNewest(id, asked)) return;
      const { changes } = db
        .query(
          `UPDATE item_references SET state = 'unknown', checks = NULL, review = NULL,
             rev = rev + 1 WHERE id = $id AND state <> 'unknown'`,
        )
        .run({ id });
      db.query(
        "UPDATE item_references SET seen = '{}', read_at = $now, next_at = NULL WHERE id = $id",
      ).run({ id, now: at() });
      if (changes) this.#tell(id, log);
    });
  }

  /** The same for all whose repository is one that nothing may be asked of any more. */
  loseWhere(is: (repo: string) => boolean): void {
    const rows = this.#lent.db
      .query("SELECT id, repo FROM item_references WHERE state <> 'unknown'")
      .all() as { id: string; repo: string }[];
    for (const { id, repo } of rows) if (is(repo)) this.lose(id);
  }

  #tell(id: string, log: Lent["log"]): void {
    const threads = this.#lent.db
      .query("SELECT DISTINCT thread_id AS thread FROM reference_threads WHERE reference_id = $id")
      .all({ id }) as { thread: string }[];
    for (const { thread } of threads) log("reference.changed", thread);
  }

  /** Brings up again what ended or was not found in a thread, and was not asked for since. */
  reopenIn(thread: string, before: Date): void {
    this.#lent.db
      .query(
        `UPDATE item_references SET next_at = $now WHERE id IN (
           SELECT r.id FROM item_references r JOIN reference_threads m ON m.reference_id = r.id
           WHERE m.thread_id = $thread AND r.next_at IS NULL AND r.state <> 'merged'
             AND r.read_at < $before
           GROUP BY r.id ORDER BY max(r.lively_at) DESC LIMIT ${REOPEN})`,
      )
      .run({ thread, now: this.#lent.at(), before: before.toISOString() });
  }
}
