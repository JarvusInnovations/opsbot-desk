import type { Ask } from "../api.ts";
import { newId } from "../ids.ts";
import type { CardAnswer, CardAnswerRows } from "./card-answers.ts";
import { StoreError } from "./errors.ts";
import type { Lent } from "./references.ts";

/** What the bot asks. Numbers of options count from 1. */
export type NewAsk = Pick<Ask, "text" | "options"> &
  Partial<Pick<Ask, "why" | "blocks" | "if_silent" | "recommended" | "multi" | "allow_none">>;

/** What the person says to it: the numbers of options, words, or both. */
export interface NewAnswer {
  chosen: number[];
  words?: string | undefined;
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
  chosen: string | null;
  words: string | null;
  in_message: string | null;
}

const SELECT = `SELECT a.*, w.at, w.by, w.chosen, w.words, w.in_message
  FROM asks a LEFT JOIN ask_answers w ON w.ask_id = a.id`;

const ask = (row: Row, stage: NonNullable<Ask["answer"]>["stage"]): Ask => ({
  // One from before that could be allowed does not say.
  allow_none: false,
  ...(JSON.parse(row.body) as Omit<Required<NewAsk>, "allow_none">),
  id: row.id,
  thread: row.thread_id,
  message: row.message_id,
  asked_at: row.asked_at,
  answer:
    row.at === null
      ? null
      : {
          at: row.at,
          by: row.by,
          chosen: JSON.parse(row.chosen ?? "[]") as number[],
          words: row.words,
          in_message: row.in_message,
          stage,
        },
  withdrawn: row.withdrawn_at === null ? null : { at: row.withdrawn_at, reason: row.reason },
});

/** The bot's questions and the person's answers. Each answer is a row of its own, written once. */
export class AskRows {
  readonly #lent: Lent;
  readonly #answers: CardAnswerRows;

  constructor(lent: Lent, answers: CardAnswerRows) {
    this.#lent = lent;
    this.#answers = answers;
  }

  get(id: string): Ask {
    const row = this.#lent.db.query(`${SELECT} WHERE a.id = $id`).get({ id }) as Row | null;
    if (!row) throw new StoreError("not_found", "There is no such ask.");
    return ask(row, this.#answers.stage(id));
  }

  /** Keeps an ask for a card of a message, in a transaction of the caller's. Returns its id. */
  add(thread: string, message: string, given: NewAsk, at = this.#lent.at()): string {
    const { options, recommended = null, multi = false, allow_none = false } = given;
    if (options.length === 1) {
      throw new StoreError("invalid", "An ask has no options, or at least two.");
    }
    if (recommended !== null && !(recommended >= 1 && recommended <= options.length)) {
      throw new StoreError("invalid", `There is no option ${recommended} to recommend.`);
    }
    if (allow_none && !(multi && options.length)) {
      throw new StoreError(
        "invalid",
        "None of them is an answer only where several can be chosen.",
      );
    }
    const body: Required<NewAsk> = {
      text: given.text.trim(),
      options: options.map(({ label, leads }) => ({
        label: label.trim(),
        ...(leads?.trim() ? { leads: leads.trim() } : {}),
      })),
      why: given.why?.trim() || null,
      blocks: given.blocks?.trim() || null,
      if_silent: given.if_silent?.trim() || null,
      recommended,
      multi,
      allow_none,
    };
    const id = newId();
    this.#lent.db
      .query(
        `INSERT INTO asks (id, thread_id, message_id, body, asked_at)
         VALUES ($id, $thread, $message, $body, $at)`,
      )
      .run({ id, thread, message, body: JSON.stringify(body), at });
    return id;
  }

  /** The person's answer. It is taken once. */
  answer(id: string, by: string, { chosen, words = "" }: NewAnswer): Ask {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const { thread, message, options, multi, allow_none, answer, withdrawn } = this.get(id);
      if (answer) throw new StoreError("already_answered", "This was answered already.");
      if (withdrawn) {
        throw new StoreError("withdrawn", "The question was withdrawn. Nothing was answered.");
      }
      const numbers = [...new Set(chosen)].toSorted((a, b) => a - b);
      if (numbers.some((number) => number < 1 || number > options.length)) {
        throw new StoreError("invalid", "There is no such option.");
      }
      if (numbers.length > 1 && !multi) throw new StoreError("invalid", "Choose one option.");
      if (numbers.length === 0 && !words.trim() && !allow_none) {
        throw new StoreError("invalid", "Choose an option or write something.");
      }
      const given: CardAnswer = { id, thread, message, at: at() };
      db.query(
        `INSERT INTO ask_answers (ask_id, at, by, chosen, words)
         VALUES ($id, $at, $by, $chosen, $words)`,
      ).run({
        id,
        at: given.at,
        by,
        chosen: JSON.stringify(numbers),
        words: words.trim() || null,
      });
      this.#answers.add(given);
      log("message.changed", thread, message);
      log("ask.answered", thread, message);
      return this.get(id);
    });
  }

  /** The bot takes its question back. Saying it again changes nothing. */
  withdraw(id: string, reason?: string): Ask {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const { thread, message, answer, withdrawn } = this.get(id);
      if (answer) {
        throw new StoreError("already_answered", "The person has answered this already.");
      }
      if (!withdrawn) {
        db.query("UPDATE asks SET withdrawn_at = $at, reason = $reason WHERE id = $id").run({
          id,
          at: at(),
          reason: reason ?? null,
        });
        log("message.changed", thread, message);
      }
      return this.get(id);
    });
  }

  /** Those the person answered on their cards since a time, oldest first. */
  answeredSince(since: string): Ask[] {
    const rows = this.#lent.db
      .query(`${SELECT} WHERE w.at >= $since AND w.in_message IS NULL ORDER BY w.at LIMIT 200`)
      .all({ since }) as Row[];
    return rows.map((row) => ask(row, this.#answers.stage(row.id)));
  }
}
