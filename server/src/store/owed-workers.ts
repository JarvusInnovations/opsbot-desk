import type { LinkedWork, WorkFor } from "../api.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

/** What is looked at of work to link it. */
interface Worker {
  id: string;
  thread_id: string;
  message_id: string;
  ref: string;
}

/**
 * Which worker is at which of the things the bot owes. It is a link and no more: nothing here, and
 * nothing that becomes of the work, settles or drops what is owed.
 */
export class OwedWorkerRows {
  readonly #lent: Lent;

  constructor(lent: Lent) {
    this.#lent = lent;
  }

  /** The workers of what is owed, in the order they started. */
  ofOwed(owed: string): LinkedWork[] {
    return this.#lent.db
      .query(
        `SELECT w.id, w.thread_id AS thread, w.message_id AS message, w.label, w.kind, w.state,
           w.started_at, w.ended_at, w.last_at, w.steps, w.outcome, w.rev,
           (SELECT c.id FROM cards c WHERE c.message_id = w.message_id
              AND json_extract(c.body, '$.work') = w.id LIMIT 1) AS card
         FROM owed_workers l JOIN work w ON w.id = l.work_id
         WHERE l.owed_id = $owed ORDER BY w.seq`,
      )
      .all({ owed }) as LinkedWork[];
  }

  /** What a worker is for, the oldest promise first. */
  ofWork(work: string): WorkFor[] {
    return this.#lent.db
      .query(
        `SELECT o.id, o.message_id AS message, o.what,
           (SELECT c.id FROM cards c WHERE c.message_id = o.message_id
              AND json_extract(c.body, '$.owed') = o.id LIMIT 1) AS card
         FROM owed_workers l JOIN owed o ON o.id = l.owed_id
         WHERE l.work_id = $work ORDER BY o.at, o.rowid`,
      )
      .all({ work }) as WorkFor[];
  }

  /**
   * Links a worker to what is open in its thread, in a transaction of the caller's. All of them or
   * none. One it has already changes nothing. Returns whether anything is new, for the caller to
   * announce the work.
   */
  link(work: Worker, owed: string[]): boolean {
    const { db, at } = this.#lent;
    const fresh = owed.filter((id) => {
      const row = db
        .query(
          `SELECT thread_id, state, EXISTS (SELECT 1 FROM owed_workers
             WHERE owed_id = $id AND work_id = $work) AS linked FROM owed WHERE id = $id`,
        )
        .get({ id, work: work.id }) as { thread_id: string; state: string; linked: 0 | 1 } | null;
      if (!row) throw new StoreError("not_found", `There is no card ${id} of what you owe.`);
      if (row.thread_id !== work.thread_id) {
        throw new StoreError(
          "other_thread",
          `What you owe in ${id} is in another thread than the worker.`,
        );
      }
      if (row.linked) return false;
      if (row.state !== "open") {
        throw new StoreError("already_settled", `What you owed in ${id} is ${row.state} already.`);
      }
      return (
        db
          .query(
            "INSERT OR IGNORE INTO owed_workers (work_id, owed_id, at) VALUES ($work, $id, $at)",
          )
          .run({ work: work.id, id, at: at() }).changes > 0
      );
    });
    this.#changed(work, fresh);
    return fresh.length > 0;
  }

  /** Takes links away again. What is owed stays as it is. Returns whether there were any. */
  unlink(work: Worker, owed: string[]): boolean {
    const { db } = this.#lent;
    const gone = owed.filter((id) => {
      if (!db.query("SELECT 1 FROM owed WHERE id = $id").get({ id })) {
        throw new StoreError("not_found", `There is no card ${id} of what you owe.`);
      }
      // A card that names the worker by its key would else have it back at its next start.
      db.query("UPDATE owed SET ref = NULL WHERE id = $id AND ref = $ref").run({
        id,
        ref: work.ref,
      });
      return (
        db
          .query("DELETE FROM owed_workers WHERE work_id = $work AND owed_id = $id")
          .run({ work: work.id, id }).changes > 0
      );
    });
    this.#changed(work, gone);
    return gone.length > 0;
  }

  /** What is open in the thread of a worker and names it by its key. */
  naming({ thread_id: thread, ref }: Worker): string[] {
    return (
      this.#lent.db
        .query("SELECT id FROM owed WHERE thread_id = $thread AND ref = $ref AND state = 'open'")
        .all({ thread, ref }) as { id: string }[]
    ).map(({ id }) => id);
  }

  /** Tells of a worker that stands otherwise now, on the cards of what it is for. */
  tell(work: Worker): void {
    const open = this.#lent.db
      .query(
        `SELECT o.id FROM owed_workers l JOIN owed o ON o.id = l.owed_id
         WHERE l.work_id = $work AND o.state = 'open'`,
      )
      .all({ work: work.id }) as { id: string }[];
    this.#tellOwed(
      work,
      open.map(({ id }) => id),
    );
  }

  #changed(work: Worker, owed: string[]): void {
    if (owed.length === 0) return;
    this.#lent.db.query("UPDATE work SET rev = rev + 1 WHERE id = $id").run({ id: work.id });
    this.#tellOwed(work, owed);
  }

  /** The message with the work is announced by whoever changed it. */
  #tellOwed(work: Worker, owed: string[]): void {
    const { db, log } = this.#lent;
    const messages = new Set<string>();
    for (const id of owed) {
      const { message } = db
        .query("UPDATE owed SET rev = rev + 1 WHERE id = $id RETURNING message_id AS message")
        .get({ id }) as { message: string };
      messages.add(message);
    }
    messages.delete(work.message_id);
    for (const message of messages) log("message.changed", work.thread_id, message);
  }
}
