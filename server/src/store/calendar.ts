import { isDeepStrictEqual } from "node:util";
import type { CalendarEvent } from "../api.ts";
import type { Found, FoundEvent } from "../calendar/google.ts";
import type { Lent } from "./references.ts";

type Lends = Omit<Lent, "log"> & { tell: (date: string) => void };

/** How the latest reading of a day went for an account, and when it was last read whole. */
export interface DayRow {
  asked_at: string;
  read_at: string | null;
  /** `incomplete`: one of its calendars was not found. */
  state: "read" | "incomplete";
  /** The version of each calendar's events. */
  etags: Record<string, string>;
}
type Kept = Omit<CalendarEvent, "account">;
/** What SQLite keeps as a number. */
const FLAGS = ["all_day", "cancelled", "series", "others", "declined"] as const;
type Flags<T> = Record<(typeof FLAGS)[number], T>;
type EventRow = Omit<Kept, keyof Flags<number>> & Flags<number>;
const flagsOf = <From, To>(event: Flags<From>, as: (flag: From) => To): Flags<To> =>
  Object.fromEntries(FLAGS.map((name) => [name, as(event[name])])) as Flags<To>;

const isSame = (a: Kept[], b: Kept[]) => {
  const order = (events: Kept[]) =>
    events.toSorted((x, y) => (x.calendar + x.id < y.calendar + y.id ? -1 : 1));
  return isDeepStrictEqual(order(a), order(b));
};

/** The mirror of the person's calendars: for each day and account its events, as they were read. */
export class CalendarRows {
  readonly #lent: Lends;

  constructor(lent: Lends) {
    this.#lent = lent;
  }

  day(account: string, date: string): DayRow | null {
    const row = this.#lent.db
      .query(
        `SELECT asked_at, read_at, state, etags FROM calendar_days
         WHERE account = $account AND date = $date`,
      )
      .get({ account, date }) as (Omit<DayRow, "etags"> & { etags: string }) | null;
    return row && { ...row, etags: JSON.parse(row.etags) as DayRow["etags"] };
  }

  /** When an account was last read whole, whatever the day. */
  readAt(account: string): string | null {
    const { at } = this.#lent.db
      .query("SELECT max(read_at) AS at FROM calendar_days WHERE account = $account")
      .get({ account }) as { at: string | null };
    return at;
  }

  events(account: string, date: string): Kept[] {
    const rows = this.#lent.db
      .query(
        `SELECT id, calendar, "start", "end", all_day, title, cancelled, series, others, declined,
           kind, "join" FROM calendar_events
         WHERE account = $account AND date = $date`,
      )
      .all({ account, date }) as EventRow[];
    return rows.map((row) => ({ ...row, ...flagsOf(row, (flag) => flag === 1) }));
  }

  /** What was read the latest of an event, for each calendar that has one with this id. */
  latest(id: string): Kept[] {
    const days = this.#lent.db
      .query(
        `SELECT account, date FROM calendar_events JOIN calendar_days USING (account, date)
         WHERE id = $id ORDER BY asked_at DESC`,
      )
      .all({ id }) as { account: string; date: string }[];
    const found = new Map<string, Kept>();
    for (const { account, date } of days) {
      const event = this.events(account, date).find(
        (one) => one.id === id && !found.has(one.calendar),
      );
      if (event) found.set(event.calendar, event);
    }
    return [...found.values()];
  }

  /**
   * Keeps what Google said of an account's day, in one step. A calendar with nothing new keeps what it
   * had, and so does one that was not found. `mark` says whose answers these are. `late`: a day that was
   * last read before this is shown as stale, so to read it again is news by itself.
   */
  record(
    { account, date, mark }: { account: string; date: string; mark: string },
    found: Map<string, Found>,
    late: string,
  ): void {
    const { db, at, write, tell } = this.#lent;
    write(() => {
      const before = this.day(account, date);
      const had = this.events(account, date);
      const now = this.#after(had, found);
      const state = [...found.values()].includes("missing") ? "incomplete" : "read";
      const etags = Object.fromEntries(
        [...found].flatMap(([calendar, one]) => {
          const etag = typeof one === "object" ? one.etag : before?.etags[calendar];
          return etag ? [[calendar, etag]] : [];
        }),
      );
      const time = at();
      db.query(
        `INSERT INTO calendar_days (account, date, mark, asked_at, read_at, state, etags)
         VALUES ($account, $date, $mark, $time, $read, $state, $etags)
         ON CONFLICT (account, date) DO UPDATE SET mark = excluded.mark,
           asked_at = excluded.asked_at, read_at = coalesce(excluded.read_at, read_at),
           state = excluded.state, etags = excluded.etags`,
      ).run({
        account,
        date,
        mark,
        time,
        read: state === "read" ? time : null,
        state,
        etags: JSON.stringify(etags),
      });
      const isNew = !isSame(had, now);
      if (isNew) {
        db.query("DELETE FROM calendar_events WHERE account = $account AND date = $date").run({
          account,
          date,
        });
        const add = db.query(
          `INSERT INTO calendar_events
             (account, date, calendar, id, "start", "end", all_day, title, cancelled, series, others,
              declined, kind, "join")
           VALUES ($account, $date, $calendar, $id, $start, $end, $all_day, $title, $cancelled, $series,
             $others, $declined, $kind, $join)`,
        );
        for (const event of now) {
          add.run({ ...event, account, date, ...flagsOf(event, Number) });
        }
      }
      const wasLate = !before?.read_at || before.read_at < late;
      if (isNew || before?.state !== state || (state === "read" && wasLate)) tell(date);
    });
  }

  /** The events of a day after a reading, each once in its calendar. */
  #after(had: Kept[], found: Map<string, Found>): Kept[] {
    return [...found].flatMap(([calendar, one]) => {
      const mine = had.filter((event) => event.calendar === calendar);
      if (typeof one === "string") return mine;
      const now = new Map<string, Kept>();
      for (const event of one.events) {
        const whole = this.#whole(
          event,
          mine.find(({ id }) => id === event.id),
        );
        if (whole) now.set(event.id, { ...whole, calendar });
      }
      return [...now.values()];
    });
  }

  /** An event that was cancelled can come without its time and title. Then it keeps those it had. */
  #whole(event: FoundEvent, before: Kept | undefined): Omit<Kept, "calendar"> | null {
    const { start, end } = event;
    const title = event.title ?? (event.cancelled ? before?.title : null) ?? "";
    if (start !== null && end !== null) return { ...event, start, end, title };
    return before ? { ...before, title, cancelled: event.cancelled } : null;
  }

  /** Drops what belongs to no account that is set now, or came from another sign-in or calendar. */
  keepOnly(marks: { account: string; mark: string | null }[]): void {
    const { db, write } = this.#lent;
    write(() => {
      const kept = JSON.stringify(marks);
      db.query(
        `DELETE FROM calendar_days WHERE NOT EXISTS (SELECT 1 FROM json_each($kept) k
           WHERE k.value ->> 'account' = account AND coalesce(k.value ->> 'mark', mark) = mark)`,
      ).run({ kept });
      db.run(
        `DELETE FROM calendar_events WHERE NOT EXISTS (SELECT 1 FROM calendar_days d
           WHERE d.account = calendar_events.account AND d.date = calendar_events.date)`,
      );
    });
  }

  /** How these days are shown is another, though nothing that is kept of them is. */
  tell(dates: string[]): void {
    if (dates.length) this.#lent.write(() => dates.forEach(this.#lent.tell));
  }
}
