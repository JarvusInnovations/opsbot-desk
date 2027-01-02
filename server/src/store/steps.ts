import type { Looked, Merged, StepAnswer, StepReply, YourStep } from "../api.ts";
import { canAnswerStep } from "../cards.ts";
import { newId } from "../ids.ts";
import { looksSecret } from "../secrets.ts";
import { isDay } from "../time.ts";
import type { CardAnswerRows } from "./card-answers.ts";
import { StoreError } from "./errors.ts";
import type { NewLink, RecordRows } from "./records.ts";
import type { Lent } from "./references.ts";

/** What the bot puts on the card. */
export type NewStep = Pick<YourStep, "title" | "why"> &
  Partial<
    Pick<YourStep, "waits" | "how" | "link" | "copy" | "returns" | "returns_optional" | "due">
  >;

const CLOSED = "The record of this step was closed elsewhere.";

/** What the person says to it. */
export interface NewStepAnswer {
  answer: StepReply;
  words?: string | undefined;
  /** The text the bot asked for. */
  value?: string | undefined;
  /** With `later`: a day, and when it begins where the person is. */
  day?: string | undefined;
  until?: string | undefined;
}

const HOUR = 60 * 60 * 1000;
/** How far the beginning of a day somewhere on earth is from its beginning in UTC. */
const EARLIEST = -15 * HOUR;
const LATEST = 13 * HOUR;
/** How far ahead a step can be put off. */
const LONGEST = 367 * 24 * HOUR;

interface Row {
  id: string;
  thread_id: string;
  message_id: string;
  body: string;
  asked_at: string;
  withdrawn_at: string | null;
  reason: string | null;
  looked_head: string | null;
  looked_base: string | null;
}

interface AnswerRow extends Omit<StepAnswer, "check" | "stage" | "merge"> {
  merge: string | null;
  step_id: string;
  checked_at: string | null;
  check_ok: 0 | 1 | null;
  check_text: string | null;
}

/** Steps only the person can take. One can be answered more than once, and each answer is a row. */
export class StepRows {
  readonly #lent: Lent;
  readonly #answers: CardAnswerRows;

  readonly #records: RecordRows;

  constructor(lent: Lent, answers: CardAnswerRows, records: RecordRows) {
    this.#lent = lent;
    this.#records = records;
    this.#answers = answers;
  }

  #answer({ step_id: _, checked_at, check_ok, check_text, merge, ...row }: AnswerRow): StepAnswer {
    return {
      ...row,
      merge: merge === null ? null : (JSON.parse(merge) as Merged),
      check: checked_at ? { at: checked_at, ok: check_ok === 1, text: check_text ?? "" } : null,
      stage: this.#answers.stage(row.id),
    };
  }

  get(id: string): YourStep {
    const { db } = this.#lent;
    const row = db.query("SELECT * FROM your_steps WHERE id = $id").get({ id }) as Row | null;
    if (!row) throw new StoreError("not_found", "There is no such step.");
    const answers = db
      .query("SELECT * FROM your_step_answers WHERE step_id = $id ORDER BY number")
      .all({ id }) as AnswerRow[];
    return {
      // One from before a text could be optional does not say, and needs it.
      returns_optional: false,
      ...(JSON.parse(row.body) as Omit<Required<NewStep>, "returns_optional">),
      id,
      thread: row.thread_id,
      message: row.message_id,
      asked_at: row.asked_at,
      answers: answers.map((answer) => this.#answer(answer)),
      withdrawn: row.withdrawn_at === null ? null : { at: row.withdrawn_at, reason: row.reason },
      record: this.#records.of(id),
      looked:
        row.looked_head && row.looked_base
          ? { head: row.looked_head, base: row.looked_base }
          : null,
    };
  }

  /** Keeps a step for a card of a message, in a transaction of the caller's. Returns its id. */
  add(
    thread: string,
    message: string,
    given: NewStep & { record?: NewLink },
    at = this.#lent.at(),
  ): string {
    const body: Required<NewStep> = {
      title: given.title,
      why: given.why.trim(),
      waits: given.waits?.trim() ?? null,
      how: given.how ?? [],
      link: given.link ?? null,
      // An empty line around it cannot be seen. At its end it would run a command when it is pasted.
      copy: (given.copy ?? []).map(({ label, text }) => ({
        label,
        text: text.replace(/^(?:[ \t]*\n)+/, "").trimEnd(),
      })),
      returns: given.returns ?? null,
      returns_optional: given.returns_optional ?? false,
      due: given.due ?? null,
    };
    const id = newId();
    this.#lent.db
      .query(
        `INSERT INTO your_steps (id, thread_id, message_id, body, asked_at)
         VALUES ($id, $thread, $message, $body, $at)`,
      )
      .run({ id, thread, message, body: JSON.stringify(body), at });
    if (given.record) this.#records.link(id, thread, message, given.record);
    return id;
  }

  /**
   * Keeps what the person saw of the pull request it leads to. What the card first showed them stays,
   * unless they said that they looked `again`: a page that only opens must not say so for them.
   */
  look(id: string, by: string, { head, base }: Looked, again: boolean): YourStep {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const step = this.get(id);
      const { looked } = step;
      if (looked && (!again || (looked.head === head && looked.base === base))) return step;
      db.query(
        `UPDATE your_steps SET looked_head = $head, looked_base = $base, looked_at = $at,
         looked_by = $by WHERE id = $id`,
      ).run({ id, head, base, at: at(), by });
      log("message.changed", step.thread, step.message);
      return this.get(id);
    });
  }

  /** Whether an answer would be taken now. Returns what would be kept of it, and throws if not. */
  mayAnswer(id: string, given: NewStepAnswer, at = this.#lent.at()) {
    const step = this.get(id);
    if (step.withdrawn) {
      throw new StoreError("withdrawn", "The step was withdrawn. Nothing was answered.");
    }
    if (step.record?.closed)
      throw new StoreError("record_closed", `${CLOSED} Nothing was answered.`);
    if (!canAnswerStep(step, at)) {
      throw new StoreError("already_answered", "This was answered already.");
    }
    return { step, kept: this.#read(step, given, at) };
  }

  /**
   * The person's answer. There can be another after a later, and after a check that found it not done.
   * `merged` is the server's own line on what the person merged, which goes before their words, and
   * what the Desk merged, if it did.
   */
  answer(
    id: string,
    by: string,
    given: NewStepAnswer,
    merged?: { line: string; merge: Merged | null },
  ): YourStep {
    const { db, at: now, write, log } = this.#lent;
    return write(() => {
      const at = now();
      const { step, kept } = this.mayAnswer(id, given, at);
      const { thread, message, answers } = step;
      const row = {
        id: newId(),
        step_id: id,
        number: answers.length + 1,
        at,
        by,
        ...kept,
        words: [merged?.line, kept.words].filter(Boolean).join("\n") || null,
        merge: merged?.merge ? JSON.stringify(merged.merge) : null,
      };
      db.query(
        `INSERT INTO your_step_answers
           (id, step_id, number, at, by, answer, words, value, day, until, merge)
         VALUES ($id, $step_id, $number, $at, $by, $answer, $words, $value, $day, $until, $merge)`,
      ).run(row);
      this.#answers.add({ id: row.id, thread, message, at });
      log("message.changed", thread, message);
      log("step.answered", thread, message);
      return this.get(id);
    });
  }

  /** What is kept of an answer, when it is a whole one. */
  #read({ returns, returns_optional: isOptional }: YourStep, given: NewStepAnswer, now: string) {
    const invalid = (message: string) => new StoreError("invalid", message);
    const { answer } = given;
    const words = given.words?.trim() || null;
    const value = given.value?.trim() || null;
    const { day = null, until = null } = given;
    if (value && (answer !== "done" || !returns)) throw invalid("The bot asked for no such text.");
    if (answer === "done" && returns && !isOptional && !value)
      throw invalid(`The bot needs this: ${returns}`);
    if (answer === "cant" && !words) throw invalid("Say what is in the way.");
    if ([words, value].some((text) => text && looksSecret(text))) {
      throw new StoreError(
        "looks_secret",
        "This looks like a token or a key, and a secret must not go here: the thread is kept and backed up. Save it in a file on the bot’s host and give the file’s path. If you can, replace the one you pasted.",
      );
    }
    if (answer !== "later") {
      if (day || until) throw invalid("Only Later has a day.");
      return { answer, words, value, day, until };
    }
    if (!day || !until || !isDay(day)) throw invalid("Choose a day.");
    const begins = Date.parse(until);
    const off = begins - Date.parse(day);
    if (!(off >= EARLIEST && off <= LATEST)) throw invalid("That is not when that day begins.");
    const ahead = begins - Date.parse(now);
    if (ahead <= 0) throw invalid("Choose a day after today.");
    if (ahead > LONGEST) throw invalid("Choose a day at most a year from now.");
    return { answer, words, value, day, until: new Date(begins).toISOString() };
  }

  /** What the bot found after a done. Saying the same again changes nothing. */
  check(id: string, ok: boolean, text: string): YourStep {
    const { db, at, log } = this.#lent;
    const { thread, message, answers, withdrawn, record } = this.get(id);
    const last = answers.at(-1);
    if (record?.closed) throw new StoreError("record_closed", CLOSED);
    if (withdrawn) throw new StoreError("withdrawn", "You withdrew this step.");
    if (last?.answer !== "done") {
      throw new StoreError("not_done", "The person has not said that this is done.");
    }
    if (last.check) {
      if (last.check.ok === ok && last.check.text === text) return this.get(id);
      throw new StoreError(
        "already_checked",
        last.check.ok
          ? "You checked this already, and it is closed."
          : "You checked this already, and it waits for the person.",
      );
    }
    db.query(
      `UPDATE your_step_answers SET checked_at = $at, check_ok = $ok, check_text = $text
       WHERE id = $id`,
    ).run({ id: last.id, at: at(), ok: ok ? 1 : 0, text });
    this.#answers.end(last.id);
    log("message.changed", thread, message);
    return this.get(id);
  }

  /** The bot takes the step back. Saying it again changes nothing. */
  withdraw(id: string, reason?: string): YourStep {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const step = this.get(id);
      if (step.withdrawn) return step;
      if (step.record?.closed) throw new StoreError("record_closed", CLOSED);
      if (!canAnswerStep(step, at())) {
        throw new StoreError("already_answered", "The person has answered this already.");
      }
      db.query("UPDATE your_steps SET withdrawn_at = $at, reason = $reason WHERE id = $id").run({
        id,
        at: at(),
        reason: reason ?? null,
      });
      const last = step.answers.at(-1);
      if (last) this.#answers.end(last.id);
      log("message.changed", step.thread, step.message);
      return this.get(id);
    });
  }

  /**
   * The record of a step closed on the bot's side, in a transaction of the caller's. What the person
   * said is done is checked with that, and true is returned. Any other is ended by its link.
   */
  recordClosed(id: string, outcome: string | null): boolean {
    const last = this.get(id).answers.at(-1);
    if (last) this.#answers.end(last.id);
    if (last?.answer !== "done" || last.check) return false;
    this.check(id, true, outcome ?? "Its record is closed.");
    return true;
  }

  /** Every answer since a time, oldest first, each with its step as it is now. */
  answeredSince(since: string): { step: YourStep; answer: StepAnswer }[] {
    const rows = this.#lent.db
      .query("SELECT * FROM your_step_answers WHERE at >= $since ORDER BY at, number LIMIT 200")
      .all({ since }) as AnswerRow[];
    return rows.map((row) => ({ step: this.get(row.step_id), answer: this.#answer(row) }));
  }
}
