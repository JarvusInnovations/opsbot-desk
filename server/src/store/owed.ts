import { NUDGE_AGAIN_MS, type BotOwed, type Owed, type OwedState } from "../api.ts";
import { owedSince } from "../cards.ts";
import { newId } from "../ids.ts";
import { inZone, wakeTime } from "../time.ts";
import type { CardAnswerRows } from "./card-answers.ts";
import { StoreError } from "./errors.ts";
import type { OwedWorkerRows } from "./owed-workers.ts";
import type { Lent } from "./references.ts";

/** What the bot puts on the card. */
export interface NewOwed {
  what: string;
  waits_on?: string | undefined;
  /** The key of the worker that does it, as `work start` was given it. */
  ref?: string | undefined;
  /** When it is to wake, as `wakeTime` reads it. */
  wakes_at?: string | undefined;
}

/** How the bot settles one. `words` are the outcome or the reason. */
export interface Settling {
  state: Exclude<OwedState, "open">;
  words?: string | undefined;
  /** The message that delivered it. */
  message?: string | undefined;
}

/** One nudge, as the bot's check lists it. */
export interface Nudge {
  /** What its stages go by. */
  id: string;
  /** Its place among the nudges of the card, from 1. */
  number: number;
  at: string;
}

interface Row {
  id: string;
  thread_id: string;
  message_id: string;
  what: string;
  waits_on: string | null;
  ref: string | null;
  at: string;
  state: OwedState;
  ended_at: string | null;
  words: string | null;
  delivered_id: string | null;
  rev: number;
  wakes_at: string | null;
  woke_at: string | null;
  wakes: number;
}

/** One that woke, as the bot's check lists it. */
export type Woken = Owed & { ref: string | null; wakes: number; woke_at: string };

/** How many a list for the bot has at most. */
const MOST = 200;

/** What the bot said it would do in a thread, and the person's nudges. */
export class OwedRows {
  readonly #lent: Lent;
  readonly #answers: CardAnswerRows;
  readonly #workers: OwedWorkerRows;
  /** The time zone in which the bot says when something wakes. */
  readonly #zone: string;

  constructor(lent: Lent, answers: CardAnswerRows, workers: OwedWorkerRows, zone: string) {
    this.#zone = zone;
    this.#lent = lent;
    this.#answers = answers;
    this.#workers = workers;
  }

  #nudges(id: string): Nudge[] {
    return this.#lent.db
      .query("SELECT id, number, at FROM owed_nudges WHERE owed_id = $id ORDER BY number")
      .all({ id }) as Nudge[];
  }

  #owed(row: Row): Owed {
    const last = this.#nudges(row.id).at(-1);
    return {
      id: row.id,
      thread: row.thread_id,
      message: row.message_id,
      what: row.what,
      waits_on: row.waits_on,
      workers: this.#workers.ofOwed(row.id),
      promised_at: row.at,
      wakes_at: row.wakes_at && inZone(this.#zone, row.wakes_at),
      woke_at: row.woke_at,
      state: row.state,
      ended_at: row.ended_at,
      outcome: row.state === "done" ? row.words : null,
      delivered: row.delivered_id,
      reason: row.state === "dropped" ? row.words : null,
      nudged: last
        ? { number: last.number, at: last.at, stage: this.#answers.stage(last.id) }
        : null,
      rev: row.rev,
    };
  }

  #row(id: string): Row {
    const row = this.#lent.db.query("SELECT * FROM owed WHERE id = $id").get({ id }) as Row | null;
    if (!row) throw new StoreError("not_found", "There is no such card of what you owe.");
    return row;
  }

  get(id: string): Owed {
    return this.#owed(this.#row(id));
  }

  /** Keeps one for a card of a message, in a transaction of the caller's. Returns its id. */
  add(thread: string, message: string, given: NewOwed, at = this.#lent.at()): string {
    const id = newId();
    this.#lent.db
      .query(
        `INSERT INTO owed (id, thread_id, message_id, what, waits_on, ref, at, state, wakes_at)
         VALUES ($id, $thread, $message, $what, $waits, $ref, $at, 'open', $wakes)`,
      )
      .run({
        id,
        thread,
        message,
        what: given.what,
        waits: given.waits_on ?? null,
        ref: given.ref ?? null,
        at,
        wakes: given.wakes_at === undefined ? null : this.#wakeTime(given.wakes_at),
      });
    return id;
  }

  #wakeTime(given: string): string {
    return wakeTime(this.#zone, given, Date.parse(this.#lent.at()));
  }

  /**
   * The bot says when it is to wake, in a transaction of the caller's, or with null that it has no such
   * time. Saying the same again changes nothing.
   */
  schedule(id: string, given: string | null): Owed {
    const { db, log } = this.#lent;
    const row = this.#row(id);
    if (row.state !== "open") {
      throw new StoreError("already_settled", `This is ${row.state} already. Nothing changed.`);
    }
    const wakes = given === null ? null : this.#wakeTime(given);
    if (wakes !== row.wakes_at) {
      db.query("UPDATE owed SET wakes_at = $wakes, rev = rev + 1 WHERE id = $id").run({
        id,
        wakes,
      });
      log("message.changed", row.thread_id, row.message_id);
    }
    return this.get(id);
  }

  /**
   * Wakes what had to wait until now or earlier, in a transaction of the caller's.
   * The time is taken away with it, so none wakes twice, and one that was missed wakes at the next look.
   */
  wakeDue(): Woken[] {
    const { db, at, log } = this.#lent;
    const now = at();
    const due = db
      .query(
        `UPDATE owed SET wakes_at = NULL, woke_at = $now, wakes = wakes + 1, rev = rev + 1
         WHERE id IN (SELECT id FROM owed WHERE wakes_at <= $now AND state = 'open')
         RETURNING id, at`,
      )
      .all({ now }) as Pick<Row, "id" | "at">[];
    return due
      .toSorted((a, b) => a.at.localeCompare(b.at))
      .map(({ id }) => {
        const woken = this.#woken(this.#row(id));
        log("message.changed", woken.thread, woken.message);
        log("owed.woken", woken.thread, woken.message);
        return woken;
      });
  }

  #woken(row: Row): Woken {
    return { ...this.#owed(row), ref: row.ref, wakes: row.wakes, woke_at: row.woke_at ?? row.at };
  }

  /** What woke since a time and is owed now, in that order. */
  wokenSince(since: string): Woken[] {
    const rows = this.#lent.db
      .query(
        `SELECT * FROM owed WHERE woke_at >= $since AND wakes_at IS NULL AND state = 'open'
         ORDER BY woke_at, at LIMIT ${MOST}`,
      )
      .all({ since }) as Row[];
    return rows.map((row) => this.#woken(row));
  }

  /** What is still to wake, the next first. */
  scheduled(): Owed[] {
    const rows = this.#lent.db
      .query(
        `SELECT * FROM owed WHERE wakes_at IS NOT NULL AND state = 'open'
         ORDER BY wakes_at, at LIMIT ${MOST}`,
      )
      .all() as Row[];
    return rows.map((row) => this.#owed(row));
  }

  /** Whether a message has such a card, which a post can then name. */
  isOn(message: string): boolean {
    return Boolean(
      this.#lent.db
        .query("SELECT 1 FROM owed WHERE message_id = $message LIMIT 1")
        .get({ message }),
    );
  }

  /** How many are owed now in a thread, and since when the oldest. What is scheduled is not among them. */
  openIn(thread: string): { open: number; since: string } | null {
    const row = this.#lent.db
      .query(
        `SELECT count(*) AS open, min(coalesce(woke_at, at)) AS since FROM owed
         WHERE thread_id = $thread AND state = 'open' AND wakes_at IS NULL`,
      )
      .get({ thread }) as { open: number; since: string };
    return row.open ? row : null;
  }

  /** The bot says that it is done or dropped. Saying the same again changes nothing. */
  settle(id: string, { state, words, message }: Settling): Owed {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const row = this.#row(id);
      if (row.state !== "open") {
        const isSame =
          row.state === state &&
          row.words === (words ?? null) &&
          row.delivered_id === (message ?? null);
        if (isSame) return this.#owed(row);
        throw new StoreError("already_settled", `This is ${row.state} already. Nothing changed.`);
      }
      if (message) this.#checkDelivery(row, message);
      db.query(
        `UPDATE owed SET state = $state, ended_at = $at, words = $words, delivered_id = $message,
           wakes_at = NULL
         WHERE id = $id`,
      ).run({ id, state, at: at(), words: words ?? null, message: message ?? null });
      for (const nudge of this.#nudges(id)) this.#answers.end(nudge.id);
      log("message.changed", row.thread_id, row.message_id);
      return this.get(id);
    });
  }

  #checkDelivery({ thread_id: thread }: Row, message: string): void {
    const found = this.#lent.db
      .query("SELECT thread_id, author FROM messages WHERE id = $message")
      .get({ message }) as { thread_id: string; author: string } | null;
    if (!found) throw new StoreError("not_found", "There is no such message.");
    if (found.thread_id !== thread) {
      throw new StoreError("invalid", "What you owe and its delivery must be in the same thread.");
    }
    if (found.author !== "bot") {
      throw new StoreError("invalid", "Name the message of yours that delivered it.");
    }
  }

  /** The person asks the bot to get on with it. */
  nudge(id: string, by: string): { owed: Owed; nudge: Nudge } {
    const { db, at, write, log } = this.#lent;
    return write(() => {
      const { thread, message, state, nudged } = this.get(id);
      if (state !== "open") {
        throw new StoreError("already_settled", `This is ${state} already. Nothing was sent.`);
      }
      const now = at();
      if (nudged && Date.parse(now) - Date.parse(nudged.at) < NUDGE_AGAIN_MS) {
        throw new StoreError(
          "too_soon",
          `You nudged this less than ${NUDGE_AGAIN_MS / 60_000} minutes ago.`,
        );
      }
      const nudge = { id: newId(), number: (nudged?.number ?? 0) + 1, at: now };
      db.query(
        "INSERT INTO owed_nudges (id, owed_id, number, at, by) VALUES ($id, $owed, $number, $at, $by)",
      ).run({ ...nudge, owed: id, by });
      this.#answers.add({ id: nudge.id, thread, message, at: now });
      log("message.changed", thread, message);
      log("owed.nudged", thread, message);
      return { owed: this.get(id), nudge };
    });
  }

  /** The nudges since a time, oldest first, of what is still open. */
  nudgedSince(since: string): { owed: Owed & { ref: string | null }; nudge: Nudge }[] {
    const rows = this.#lent.db
      .query(
        `SELECT n.id, n.number, n.at, n.owed_id AS owed FROM owed_nudges n
         JOIN owed o ON o.id = n.owed_id AND o.state = 'open'
         WHERE n.at >= $since ORDER BY n.at, n.number LIMIT ${MOST}`,
      )
      .all({ since }) as (Nudge & { owed: string })[];
    return rows.map(({ owed, ...nudge }) => {
      const row = this.#row(owed);
      return { owed: { ...this.#owed(row), ref: row.ref }, nudge };
    });
  }

  /**
   * For the bot to work down, the oldest first, and after them what is scheduled, the next first.
   * `all`: those that were settled as well, and then the latest of them. `staleMs` is the length of
   * time after which one is stale.
   */
  list(
    staleMs: number,
    { thread, all = false }: { thread?: string | undefined; all?: boolean },
  ): Omit<BotOwed, "title">[] {
    const { db, at } = this.#lent;
    const rows = db
      .query(
        `SELECT * FROM (SELECT * FROM owed WHERE ($thread IS NULL OR thread_id = $thread)
           ${all ? "" : "AND state = 'open'"}
           ORDER BY ${all ? "at DESC" : "wakes_at IS NOT NULL, wakes_at, at"} LIMIT ${MOST})
         ORDER BY wakes_at IS NOT NULL, wakes_at, at`,
      )
      .all({ thread: thread ?? null }) as Row[];
    const now = Date.parse(at());
    return rows.map((row) => {
      const owed = this.#owed(row);
      const age = Math.max(0, now - Date.parse(owedSince(owed)));
      const isOwedNow = row.state === "open" && row.wakes_at === null;
      return {
        ...owed,
        ref: row.ref,
        age_ms: age,
        stale_periods: isOwedNow ? Math.floor(age / staleMs) : 0,
        wakes: row.wakes,
      };
    });
  }
}
