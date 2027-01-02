import type { ChangedDecision, Decisions } from "../api.ts";
import { newId } from "../ids.ts";
import type { CardAnswerRows } from "./card-answers.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

/** What the bot wants confirmed. The items are numbered from 1. */
export interface NewDecisions {
  title: string;
  why: string;
  blocks?: string | null;
  if_silent?: string | null;
  /** What the card says instead of Keep. */
  keep_label?: string | null;
  items: { statement: string; detail?: string | null; alternative?: string | null }[];
}

/** What the person wants changed, by number. Every other item is kept. */
export interface NewConfirmation {
  changed: { n: number; words?: string | undefined }[];
}

interface Row {
  id: string;
  thread_id: string;
  message_id: string;
  body: string;
  asked_at: string;
  withdrawn_at: string | null;
  reason: string | null;
  at: string | null;
  by: string | null;
  changed: string | null;
}

const SELECT = `SELECT d.*, w.at, w.by, w.changed
  FROM decisions d LEFT JOIN decision_answers w ON w.decisions_id = d.id`;

/** Choices the bot made and wants confirmed, and the person's answer, which is a row written once. */
export class DecisionRows {
  readonly #lent: Lent;
  readonly #answers: CardAnswerRows;

  constructor(lent: Lent, answers: CardAnswerRows) {
    this.#lent = lent;
    this.#answers = answers;
  }

  #read(row: Row): Decisions {
    const body = JSON.parse(row.body) as Pick<
      Decisions,
      "title" | "why" | "blocks" | "if_silent" | "items"
    > &
      Pick<NewDecisions, "keep_label">;
    const changed = JSON.parse(row.changed ?? "[]") as ChangedDecision[];
    const { keep_label: keep } = body;
    return {
      ...body,
      keep_label: keep ?? "Keep",
      id: row.id,
      thread: row.thread_id,
      message: row.message_id,
      asked_at: row.asked_at,
      answer:
        row.at === null
          ? null
          : {
              at: row.at,
              by: row.by ?? "",
              kept: body.items
                .map((_, i) => i + 1)
                .filter((number) => !changed.some(({ n }) => n === number)),
              changed,
              ...(keep ? { keep_label: keep } : {}),
              stage: this.#answers.stage(row.id),
            },
      withdrawn: row.withdrawn_at === null ? null : { at: row.withdrawn_at, reason: row.reason },
    };
  }

  get(id: string): Decisions {
    const row = this.#lent.db.query(`${SELECT} WHERE d.id = $id`).get({ id }) as Row | null;
    if (!row) throw new StoreError("not_found", "There are no such decisions.");
    return this.#read(row);
  }

  /** Keeps decisions for a card of a message, in a transaction of the caller's. Returns their id. */
  add(thread: string, message: string, given: NewDecisions, at = this.#lent.at()): string {
    const { keep_label: keep } = given;
    if (keep?.toLowerCase() === "change") {
      throw new StoreError("invalid", "keep_label cannot be Change, which is the other state.");
    }
    const body = {
      title: given.title,
      why: given.why.trim(),
      blocks: given.blocks?.trim() ?? null,
      if_silent: given.if_silent?.trim() ?? null,
      ...(keep ? { keep_label: keep } : {}),
      items: given.items.map(({ statement, detail, alternative }) => ({
        statement,
        detail: detail?.trim() ?? null,
        alternative: alternative ?? null,
      })),
    };
    const id = newId();
    this.#lent.db
      .query(
        `INSERT INTO decisions (id, thread_id, message_id, body, asked_at)
         VALUES ($id, $thread, $message, $body, $at)`,
      )
      .run({ id, thread, message, body: JSON.stringify(body), at });
    return id;
  }

  /** The person's answer to all of them at once. It is taken once. */
  answer(id: string, by: string, given: NewConfirmation): Decisions {
    const { db, at: now, write, log } = this.#lent;
    return write(() => {
      const { thread, message, items, answer, withdrawn } = this.get(id);
      if (answer) throw new StoreError("already_answered", "This was answered already.");
      if (withdrawn) {
        throw new StoreError("withdrawn", "The decisions were withdrawn. Nothing was answered.");
      }
      const changed = given.changed
        .map(({ n, words }) => ({ n, words: words?.replaceAll(/\s+/g, " ").trim() || null }))
        .toSorted((a, b) => a.n - b.n);
      for (const [i, { n, words }] of changed.entries()) {
        const item = items[n - 1];
        if (!item) throw new StoreError("invalid", `There is no decision ${n}.`);
        if (changed[i + 1]?.n === n) throw new StoreError("invalid", `${n} is there twice.`);
        if (!words && !item.alternative) {
          throw new StoreError("invalid", `Say what you want instead of ${n}.`);
        }
      }
      const at = now();
      db.query(
        `INSERT INTO decision_answers (decisions_id, at, by, changed)
         VALUES ($id, $at, $by, $changed)`,
      ).run({ id, at, by, changed: JSON.stringify(changed) });
      this.#answers.add({ id, thread, message, at });
      log("message.changed", thread, message);
      log("decisions.answered", thread, message);
      return this.get(id);
    });
  }

  /** The bot takes them back. Saying it again changes nothing. */
  withdraw(id: string, reason?: string): Decisions {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const { thread, message, answer, withdrawn } = this.get(id);
      if (answer) {
        throw new StoreError("already_answered", "The person has answered this already.");
      }
      if (!withdrawn) {
        db.query("UPDATE decisions SET withdrawn_at = $at, reason = $reason WHERE id = $id").run({
          id,
          at: at(),
          reason: reason ?? null,
        });
        log("message.changed", thread, message);
      }
      return this.get(id);
    });
  }

  /** Those the person answered since a time, oldest first. */
  answeredSince(since: string): Decisions[] {
    const rows = this.#lent.db
      .query(`${SELECT} WHERE w.at >= $since ORDER BY w.at LIMIT 200`)
      .all({ since }) as Row[];
    return rows.map((row) => this.#read(row));
  }
}
