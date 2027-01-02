import type { PadLine, SentLines } from "../api.ts";
import type { Sent } from "../outline.ts";
import type { Lent } from "./references.ts";

/*
 * What a message keeps of the pad its lines are from, and which of those lines still wait for their
 * mark in the pad.
 */

interface Row {
  message_id: string;
  pad: string;
  day: string;
  title: string | null;
  lines: string;
  unmarked: string | null;
}

/** Lines that were sent and have no mark yet. */
export interface Unmarked {
  message: string;
  thread: string;
  sent: Sent[];
}

export class MessagePadRows {
  readonly #db: Lent["db"];

  constructor({ db }: Pick<Lent, "db">) {
    this.#db = db;
  }

  /** In the transaction that makes the message. */
  keep(message: string, { key, day, title, lines }: SentLines, unmarked: Sent[]): void {
    this.#db
      .query(
        `INSERT INTO message_pads (message_id, pad, day, title, lines, unmarked)
         VALUES ($message, $key, $day, $title, $lines, $unmarked)`,
      )
      .run({
        message,
        key,
        day,
        title: title ?? null,
        lines: JSON.stringify(lines),
        unmarked: JSON.stringify(unmarked),
      });
  }

  of(message: string): SentLines | null {
    const row = this.#db
      .query("SELECT * FROM message_pads WHERE message_id = $message")
      .get({ message }) as Row | null;
    return (
      row && {
        key: row.pad,
        kind: row.pad.startsWith("day:") ? "day" : "event",
        day: row.day,
        ...(row.title === null ? {} : { title: row.title }),
        lines: JSON.parse(row.lines) as PadLine[],
      }
    );
  }

  /** A message that was sent again is still about the same lines. Their marks are the old one's. */
  sentAgain(old: string, message: string): void {
    this.#db
      .query(
        `INSERT INTO message_pads (message_id, pad, day, title, lines)
         SELECT $message, pad, day, title, lines FROM message_pads WHERE message_id = $old`,
      )
      .run({ old, message });
  }

  /** Oldest first, which is the order of their marks. */
  unmarked(pad: string): Unmarked[] {
    const rows = this.#db
      .query(
        `SELECT p.message_id AS message, m.thread_id AS thread, p.unmarked
         FROM message_pads p JOIN messages m ON m.id = p.message_id
         WHERE p.pad = $pad AND p.unmarked IS NOT NULL ORDER BY m.seq`,
      )
      .all({ pad }) as { message: string; thread: string; unmarked: string }[];
    return rows.map(({ unmarked, ...row }) => ({ ...row, sent: JSON.parse(unmarked) as Sent[] }));
  }

  marked(messages: string[]): void {
    for (const message of messages) {
      this.#db
        .query("UPDATE message_pads SET unmarked = NULL WHERE message_id = $message")
        .run({ message });
    }
  }
}
