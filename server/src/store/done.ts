import type { AllDone, Author } from "../api.ts";
import { newId } from "../ids.ts";
import type { CardAnswerRows } from "./card-answers.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

/** What the bot puts on the card. */
export interface NewDone {
  summary: string;
  did?: string[] | undefined;
  left?: string[] | undefined;
}

/** What the card says when the Desk withdrew it, because it is no longer true. */
export const SOMETHING_NEW = "something new came up";

interface Row {
  id: string;
  thread_id: string;
  message_id: string;
  body: string;
  at: string;
  answer: "archived" | "not_yet" | null;
  answered_at: string | null;
  answered_by: Author | null;
  words: string | null;
  withdrawn_at: string | null;
  reason: string | null;
}

const OPEN = "answered_at IS NULL AND withdrawn_at IS NULL";

/** The bot's word that all is done in a thread, and what came of it. At most one is open in each. */
export class DoneRows {
  readonly #lent: Lent;
  readonly #answers: CardAnswerRows;

  constructor(lent: Lent, answers: CardAnswerRows) {
    this.#lent = lent;
    this.#answers = answers;
  }

  #read(row: Row): AllDone {
    return {
      ...(JSON.parse(row.body) as Pick<AllDone, "summary" | "did" | "left">),
      id: row.id,
      thread: row.thread_id,
      message: row.message_id,
      said_at: row.at,
      answer:
        row.answer && row.answered_at && row.answered_by
          ? {
              answer: row.answer,
              at: row.answered_at,
              by: row.answered_by,
              words: row.words,
              stage: this.#answers.stage(row.id),
            }
          : null,
      withdrawn: row.withdrawn_at === null ? null : { at: row.withdrawn_at, reason: row.reason },
    };
  }

  get(id: string): AllDone {
    const row = this.#lent.db
      .query("SELECT * FROM done_cards WHERE id = $id")
      .get({ id }) as Row | null;
    if (!row) throw new StoreError("not_found", "There is no such card.");
    return this.#read(row);
  }

  #openRow(thread: string): Row | null {
    return this.#lent.db
      .query(`SELECT * FROM done_cards WHERE thread_id = $thread AND ${OPEN}`)
      .get({ thread }) as Row | null;
  }

  isOpenIn(thread: string): boolean {
    return this.#openRow(thread) !== null;
  }

  /** Keeps one for a card of a message, in a transaction of the caller's. Returns its id. */
  add(thread: string, message: string, given: NewDone, at = this.#lent.at()): string {
    const open = this.#openRow(thread);
    if (open) {
      throw new StoreError(
        "already_open",
        `You said already that all is done here, on the card ${open.id}. Nothing was posted.`,
      );
    }
    const body = {
      summary: given.summary.trim(),
      did: given.did ?? [],
      left: given.left ?? [],
    };
    const id = newId();
    this.#lent.db
      .query(
        `INSERT INTO done_cards (id, thread_id, message_id, body, at)
         VALUES ($id, $thread, $message, $body, $at)`,
      )
      .run({ id, thread, message, body: JSON.stringify(body), at });
    return id;
  }

  /** The person says that it is not done yet, in words if they like. */
  notYet(id: string, words?: string): AllDone {
    const { at: now, write, log } = this.#lent;
    return write(() => {
      const { thread, message, answer, withdrawn } = this.get(id);
      if (answer) throw new StoreError("already_answered", "This was answered already.");
      if (withdrawn) {
        throw new StoreError("withdrawn", "The card was withdrawn. Nothing was answered.");
      }
      const at = now();
      this.#close(id, { answer: "not_yet", at, by: "person", words: words?.trim() || null });
      this.#answers.add({ id, thread, message, at });
      log("message.changed", thread, message);
      log("done.answered", thread, message);
      return this.get(id);
    });
  }

  #close(
    id: string,
    given: { answer: "archived" | "not_yet"; at: string; by: Author; words: string | null },
  ): void {
    this.#lent.db
      .query(
        `UPDATE done_cards SET answer = $answer, answered_at = $at, answered_by = $by, words = $words
         WHERE id = $id`,
      )
      .run({ id, ...given });
  }

  /**
   * The thread was archived, in a transaction of the caller's. That is the answer, however it was done.
   * It has no stage, because there is nothing left for the bot to do.
   */
  archived(thread: string, by: Author): void {
    const { at, log } = this.#lent;
    const open = this.#openRow(thread);
    if (!open) return;
    this.#close(open.id, { answer: "archived", at: at(), by, words: null });
    log("message.changed", thread, open.message_id);
    if (by === "person") log("done.answered", thread, open.message_id);
  }

  /** Something makes it untrue that all is done, in a transaction of the caller's. */
  outdated(thread: string): void {
    const open = this.#openRow(thread);
    if (open) this.#withdraw(open, SOMETHING_NEW);
  }

  #withdraw({ id, thread_id: thread, message_id: message }: Row, reason: string | null): void {
    const { db, at, log } = this.#lent;
    db.query("UPDATE done_cards SET withdrawn_at = $at, reason = $reason WHERE id = $id").run({
      id,
      at: at(),
      reason,
    });
    log("message.changed", thread, message);
  }

  /** The bot takes it back. Saying it again changes nothing. */
  withdraw(id: string, reason?: string): AllDone {
    return this.#lent.write(() => {
      const { thread, answer, withdrawn } = this.get(id);
      if (answer) {
        throw new StoreError("already_answered", "The person has answered this already.");
      }
      const open = withdrawn ? null : this.#openRow(thread);
      if (open) this.#withdraw(open, reason ?? null);
      return this.get(id);
    });
  }

  /** Those the person answered since a time, oldest first. */
  answeredSince(since: string): AllDone[] {
    const rows = this.#lent.db
      .query(
        `SELECT * FROM done_cards WHERE answered_at >= $since AND answered_by = 'person'
         ORDER BY answered_at LIMIT 200`,
      )
      .all({ since }) as Row[];
    return rows.map((row) => this.#read(row));
  }
}
