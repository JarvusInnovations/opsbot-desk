import type { Stage } from "../api.ts";
import type { Lent } from "./references.ts";

/**
 * An answer the person gave on a card. Its id is that of the ask, the decisions or the approval request. An answer to
 * a step has one of its own, because there can be several, and so has each nudge of what the bot owes.
 */
export interface CardAnswer {
  id: string;
  thread: string;
  message: string;
  at: string;
}

/** How far what the person sent has come, as it is kept. That it was read is the end of `reading`. */
export interface StageRow {
  stage: Exclude<Stage, "read"> | null;
  delivered_at: string | null;
  waiting_at: string | null;
  reading_at: string | null;
  read_ended_at: string | null;
}

/** The same as it is shown. `sentAt` is when the person sent it. */
export function stageOf(row: StageRow, sentAt: string): { name: Stage; at: string } | null {
  if (!row.stage) return null;
  if (row.stage === "reading" && row.read_ended_at) return { name: "read", at: row.read_ended_at };
  return {
    name: row.stage,
    at: (row.stage === "sent" ? null : row[`${row.stage}_at`]) ?? sentAt,
  };
}

interface Row extends StageRow {
  id: string;
  thread_id: string;
  message_id: string;
  at: string;
  begun_at: string | null;
}

/**
 * How far each answer on a card has come. A message can have several cards, answered at different
 * times, so this is kept for each answer and not for its message.
 */
export class CardAnswerRows {
  readonly #lent: Lent;
  readonly #comesBack: (thread: string) => void;

  /** `comesBack` takes a thread out of the archive, since an answer shows that it is not done. */
  constructor(lent: Lent, comesBack: (thread: string) => void) {
    this.#lent = lent;
    this.#comesBack = comesBack;
  }

  /** The person gave an answer, in a transaction of the caller's. It is on its way as a message is. */
  add({ id, thread, message, at }: CardAnswer): void {
    this.#comesBack(thread);
    this.#lent.db
      .query(
        `INSERT INTO card_answers (id, thread_id, message_id, at, stage)
         VALUES ($id, $thread, $message, $at, 'sent')`,
      )
      .run({ id, thread, message, at });
  }

  /** An answer that has a stage. Null for any other id. */
  find(id: string): Row | null {
    return this.#lent.db
      .query("SELECT * FROM card_answers WHERE id = $id AND stage IS NOT NULL")
      .get({ id }) as Row | null;
  }

  /** Where an answer is. Null once the bot has begun to act on it, and for one from before this. */
  stage(id: string): { name: Stage; at: string } | null {
    const row = this.#lent.db
      .query("SELECT * FROM card_answers WHERE id = $id")
      .get({ id }) as Row | null;
    return !row || row.begun_at ? null : stageOf(row, row.at);
  }

  /** Whether the person answered a card on a message. */
  isOn(message: string): boolean {
    return Boolean(
      this.#lent.db
        .query("SELECT 1 FROM card_answers WHERE message_id = $message LIMIT 1")
        .get({ message }),
    );
  }

  /** Those on a message that the bot has not begun to act on. */
  #waiting(message: string): Row[] {
    return this.#lent.db
      .query("SELECT * FROM card_answers WHERE message_id = $message AND begun_at IS NULL")
      .all({ message }) as Row[];
  }

  /** Whether the bot has read an answer on a message and not begun to act on it. */
  hasRead(message: string): boolean {
    return this.#waiting(message).some(({ stage }) => stage === "reading");
  }

  /**
   * The bot posts in answer to the cards of a message. That is about the answers it has read. When
   * it is not known to have read any, a new post is about all of them, in case the mark was lost,
   * and one that goes on with earlier steps is about none.
   */
  begin(message: string, goesOn: boolean): void {
    const waiting = this.#waiting(message);
    const read = waiting.filter(({ stage }) => stage === "reading");
    const about = read.length || goesOn ? read : waiting;
    for (const { id } of about) this.end(id);
    if (about[0]) this.#lent.log("message.changed", about[0].thread_id, message);
  }

  /** The bot has acted on an answer, so nothing more is said of how far it has come. */
  end(id: string): void {
    this.#lent.db
      .query(
        `UPDATE card_answers SET stage = 'reading', begun_at = $at,
         delivered_at = coalesce(delivered_at, $at), reading_at = coalesce(reading_at, $at)
         WHERE id = $id AND begun_at IS NULL`,
      )
      .run({ id, at: this.#lent.at() });
  }
}
