import { LIMITS, type Reference } from "../api.ts";
import { type Item, keyOf } from "../references/address.ts";
import { StoreError } from "./errors.ts";
import type { Lent, ReferenceRows } from "./references.ts";

/** The branch a worker works on, in its own repository. */
export interface Branch {
  repo: string;
  branch: string;
}

/** A worker whose pull request is looked for. */
export interface LookedFor extends Branch {
  id: string;
  started_at: string;
  ended_at: string | null;
  /** When the branch was said. */
  branch_at: string;
}

/**
 * The pull requests and issues a worker named or opened. They come from its report, from its branch or
 * from the bot, and only ever become cards.
 */
export class WorkReferenceRows {
  readonly #lent: Lent;
  readonly #references: ReferenceRows;

  constructor(lent: Lent, references: ReferenceRows) {
    this.#lent = lent;
    this.#references = references;
  }

  ofWork(work: string): Reference[] {
    const rows = this.#lent.db
      .query(
        `SELECT reference_id AS id FROM work_references
         WHERE work_id = $work AND removed_at IS NULL ORDER BY position`,
      )
      .all({ work }) as { id: string }[];
    return rows.flatMap(({ id }) => this.#references.get(id) ?? []);
  }

  /**
   * Gives a worker items, in a transaction of the caller's. What is found by itself never brings back
   * one that was taken off, and stops at the limit. The bot can do the first and is told of the second.
   * Returns whether anything is new.
   */
  add(work: string, items: Item[], by: "bot" | "found"): boolean {
    const { db } = this.#lent;
    let isNew = false;
    for (const item of items) {
      const known = db
        .query(
          `SELECT w.removed_at FROM work_references w JOIN item_references r ON r.id = w.reference_id
           WHERE w.work_id = $work AND r.key = $key`,
        )
        .get({ work, key: keyOf(item) }) as { removed_at: string | null } | null;
      if (known && (known.removed_at === null || by === "found")) continue;
      const { n, last } = db
        .query(
          `SELECT count(*) FILTER (WHERE removed_at IS NULL) AS n, coalesce(max(position), 0) AS last
           FROM work_references WHERE work_id = $work`,
        )
        .get({ work }) as { n: number; last: number };
      if (n >= LIMITS.workReferences) {
        if (by === "found") break;
        throw new StoreError(
          "invalid",
          `A worker has ${LIMITS.workReferences} pull requests and issues at most.`,
        );
      }
      db.query(
        `INSERT INTO work_references (work_id, reference_id, position) VALUES ($work, $id, $position)
         ON CONFLICT DO UPDATE SET position = excluded.position, removed_at = NULL`,
      ).run({ work, id: this.#references.named(item), position: last + 1 });
      isNew = true;
    }
    if (isNew) this.#changed(work);
    return isNew;
  }

  /** Takes items off a worker, for good unless the bot puts them back. Returns whether any was there. */
  remove(work: string, items: Item[]): boolean {
    const gone = items.filter(
      (item) =>
        this.#lent.db
          .query(
            `UPDATE work_references SET removed_at = $at
             WHERE work_id = $work AND removed_at IS NULL
               AND reference_id = (SELECT id FROM item_references WHERE key = $key)`,
          )
          .run({ work, key: keyOf(item), at: this.#lent.at() }).changes > 0,
    );
    if (gone.length) this.#changed(work);
    return gone.length > 0;
  }

  /**
   * Says which branch a worker works on. What the bot said stays, whatever the harness says. What the
   * harness said gives way to its later word, because a worker can make its branch after it began.
   */
  worksOn(work: string, { repo, branch }: Branch, by: "bot" | "harness"): void {
    this.#lent.db
      .query(
        `UPDATE work SET repo = $repo, branch = $branch, branch_by = $by, branch_at = $at,
           branch_found_at = NULL
         WHERE id = $work AND (repo IS NOT $repo OR branch IS NOT $branch OR branch_by IS NOT $by)
           AND ($by = 'bot' OR branch_by IS NOT 'bot')`,
      )
      .run({ work, repo, branch, by, at: this.#lent.at() });
  }

  /** The workers whose pull request is still to be found: those that run, or ended after a time. */
  lookedFor(endedAfter: Date): LookedFor[] {
    return this.#lent.db
      .query(
        `SELECT id, repo, branch, started_at, ended_at, branch_at FROM work
         WHERE branch IS NOT NULL AND branch_found_at IS NULL
           AND (ended_at IS NULL OR ended_at > $after) ORDER BY seq`,
      )
      .all({ after: endedAfter.toISOString() }) as LookedFor[];
  }

  /** The pull request of a branch was found, unless the worker is on another one by now. */
  found({ id, repo, branch }: LookedFor): boolean {
    return (
      this.#lent.db
        .query(
          `UPDATE work SET branch_found_at = $at
           WHERE id = $id AND repo = $repo AND branch = $branch AND branch_found_at IS NULL`,
        )
        .run({ id, repo, branch, at: this.#lent.at() }).changes > 0
    );
  }

  #changed(work: string): void {
    this.#lent.db.query("UPDATE work SET rev = rev + 1 WHERE id = $work").run({ work });
  }
}
