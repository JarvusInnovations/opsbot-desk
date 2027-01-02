import type { ThreadPlace } from "../thread-links.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

interface Row {
  thread_id: string;
  topic: string | null;
  from_thread: string | null;
  from_message: string | null;
}

/** A chat the bot started: by which key, and what it grew out of. */
export interface BotStarted {
  topic: string | null;
  from: ThreadPlace | null;
}

/** Which threads the bot started. The person started every other one. */
export class BotStartRows {
  readonly #lent: Lent;

  constructor(lent: Lent) {
    this.#lent = lent;
  }

  /** Null: the person started it. */
  of(thread: string): BotStarted | null {
    const row = this.#lent.db
      .query("SELECT * FROM bot_starts WHERE thread_id = $thread")
      .get({ thread }) as Row | null;
    return (
      row && {
        topic: row.topic,
        from: row.from_thread ? { thread: row.from_thread, message: row.from_message } : null,
      }
    );
  }

  /** The chat of a topic that is not archived. Of two, because one came back, that started last. */
  openWith(topic: string): string | null {
    const row = this.#lent.db
      .query(
        `SELECT s.thread_id FROM bot_starts s JOIN threads t ON t.id = s.thread_id
         WHERE s.topic = $topic AND t.archived_at IS NULL ORDER BY s.at DESC, t.rowid DESC LIMIT 1`,
      )
      .get({ topic }) as Pick<Row, "thread_id"> | null;
    return row?.thread_id ?? null;
  }

  /** Refuses one more than the limit in any 24 hours, and says when the next can be started. */
  refuseOver(limit: number): void {
    const since = new Date(Date.parse(this.#lent.at()) - DAY_MS).toISOString();
    const rows = this.#lent.db
      .query("SELECT at FROM bot_starts WHERE at > $since ORDER BY at")
      .all({ since }) as { at: string }[];
    if (rows.length < limit) return;
    const freed = rows[rows.length - limit];
    const next = freed && new Date(Date.parse(freed.at) + DAY_MS).toISOString();
    throw new StoreError(
      "too_many_chats",
      `You started ${rows.length} threads in the last 24 hours, and the limit on this Desk is ${limit} (DESK_BOT_THREADS_PER_DAY). Nothing was posted.${next ? ` The next can be started after ${next}.` : ""}`,
    );
  }

  add(thread: string, topic: string, from: ThreadPlace | null): void {
    this.#lent.db
      .query(
        `INSERT INTO bot_starts (thread_id, at, topic, from_thread, from_message)
         VALUES ($thread, $at, $topic, $of, $message)`,
      )
      .run({
        thread,
        at: this.#lent.at(),
        topic,
        of: from?.thread ?? null,
        message: from?.message ?? null,
      });
  }

  /** The chats that grew out of a thread. */
  startedFrom(thread: string): string[] {
    const rows = this.#lent.db
      .query("SELECT thread_id FROM bot_starts WHERE from_thread = $thread ORDER BY at")
      .all({ thread }) as Pick<Row, "thread_id">[];
    return rows.map((row) => row.thread_id);
  }
}
