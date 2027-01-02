import { createHash } from "node:crypto";
import type {
  CalendarAccountState,
  CalendarDay,
  CalendarEvent,
  DayEvent,
  KeptPad,
} from "../api.ts";
import type { CalendarAccount, Config } from "../config.ts";
import { type SeenEvent, newPadId } from "../event-pads.ts";
import type { EventPad } from "../pads.ts";
import type { Store } from "../store/store.ts";
import { dayAt, daysOn } from "./days.ts";
import { Google } from "./google.ts";
import { isMeeting } from "./meetings.ts";
import { type GoogleClient, GoogleRefusal } from "./token.ts";
import { dayIn, inZone } from "../time.ts";

/*
 * Keeps the mirror of the person's calendars. Once a second each account looks whether a day is due,
 * and a page that opens one makes it look at once. An account reads one day at a time and makes one
 * request after another. Nothing of it is another's: not its pace, its pauses or its earlier answers.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LOOK_EVERY_MS = SECOND;
/** All requests for one account in any one minute. */
export const PER_MINUTE = 60;
/** A page asked for a day this lately, so it is open. */
const OPEN_MS = 5 * MINUTE;
const OPEN_EVERY_MS = 5 * MINUTE;
const AHEAD_EVERY_MS = 30 * MINUTE;
const DAYS_AHEAD = 7;
export const STALE_MS = 60 * MINUTE;
const LONGEST_PAUSE_MS = 30 * MINUTE;

const backOff = (failures: number): number =>
  Math.min(LONGEST_PAUSE_MS, MINUTE * 2 ** (failures - 1));

const STATES = {
  refused: "refused",
  ended: "expired",
  limit: "limited",
  trouble: "unreachable",
  not_found: "incomplete",
} as const satisfies Record<GoogleRefusal["kind"], CalendarAccountState>;

const INCOMPLETE = "One of its calendars was not found.";

interface Log {
  warn: (line: object, message: string) => void;
  info: (line: object, message: string) => void;
}

interface Shared {
  store: Store;
  zone: string;
  client: GoogleClient | null;
  /** For tests: where a stand-in for Google is. */
  google?: { api: string; token: string } | undefined;
  log: Log;
  now: () => number;
  stop: AbortSignal;
  /** The days that are open on a page, the latest first. */
  open: () => string[];
  /** The events of a day, each time they were read, for the pads to follow. */
  onRead: (events: SeenEvent[]) => void;
}

/** One account: what it may still ask, and how Google takes it. */
class Reader {
  readonly key: string;
  readonly calendars: CalendarAccount["calendars"];
  /** Tells the answers for one sign-in and its calendars from others. Nothing can be found from it. */
  readonly mark: string | null = null;
  /** What keeps the whole account from being read. */
  trouble: { state: CalendarAccountState; message: string } | null = null;
  lastError: { state: CalendarAccountState; at: string } | null = null;
  readonly #shared: Shared;
  readonly #google: Google | null = null;
  #made: number[] = [];
  #pausedUntil = 0;
  #failures = 0;
  #looking: Promise<void> | null = null;

  constructor({ key, calendars, signIn, problem }: CalendarAccount, shared: Shared) {
    this.key = key;
    this.calendars = calendars;
    this.#shared = shared;
    const { client, google } = shared;
    if (!client || signIn === null) {
      const message = problem ?? "There is no sign-in.";
      this.trouble = { state: "unreadable", message };
      shared.log.warn({ account: key }, `calendar: ${message}`);
      return;
    }
    this.mark = createHash("sha256")
      .update(JSON.stringify(["desk", signIn, shared.zone, calendars]))
      .digest("hex")
      .slice(0, 16);
    this.#google = new Google({
      ...shared,
      client,
      signIn,
      url: google?.token,
      api: google?.api,
      onRequest: () => void this.#made.push(shared.now()),
    });
  }

  /** Reads all that is due. Resolves when there is nothing left to do now. Never throws. */
  look(): Promise<void> {
    this.#looking ??= this.#read().finally(() => {
      this.#looking = null;
    });
    return this.#looking;
  }

  #mayAsk(): boolean {
    const now = this.#shared.now();
    this.#made = this.#made.filter((at) => at > now - MINUTE);
    // A day takes one for each calendar, and two more when its access has ended.
    const most = this.calendars.length + 2;
    return now >= this.#pausedUntil && this.#made.length + most <= PER_MINUTE;
  }

  /** The day whose turn it is: one that is open, or else one of the days ahead. */
  #due(): string | null {
    const { store, zone, now, open } = this.#shared;
    const isDue = (date: string, every: number) => {
      const asked = store.calendar.day(this.key, date)?.asked_at;
      return !asked || now() - Date.parse(asked) >= every;
    };
    const today = dayAt(now(), zone);
    const ahead = Array.from({ length: DAYS_AHEAD + 1 }, (_, n) => daysOn(today, n));
    return (
      open().find((date) => isDue(date, OPEN_EVERY_MS)) ??
      ahead.find((date) => isDue(date, AHEAD_EVERY_MS)) ??
      null
    );
  }

  async #read(): Promise<void> {
    // After whatever woke it is over.
    await Promise.resolve();
    const { store, now, stop, log, open, onRead } = this.#shared;
    if (!this.#google || this.mark === null) return;
    while (!stop.aborted && this.#mayAsk()) {
      try {
        const date = this.#due();
        if (date === null) return;
        const etags = store.calendar.day(this.key, date)?.etags ?? {};
        const found = await this.#google.day(this.calendars, date, etags);
        if (stop.aborted) return;
        const late = new Date(now() - STALE_MS).toISOString();
        store.calendar.record({ account: this.key, date, mark: this.mark }, found, late);
        this.#failures = 0;
        // Of a calendar that was not found the mirror has what it had, which says nothing new.
        const events = store.calendar.events(this.key, date);
        onRead(events.filter(({ calendar }) => found.get(calendar) !== "missing"));
        if ([...found.values()].includes("missing")) this.#failed("incomplete");
        if (this.trouble) {
          this.trouble = null;
          log.info({ account: this.key }, "calendar: reading again");
          store.calendar.tell(open());
        }
      } catch (error) {
        if (stop.aborted) return;
        this.#failures += 1;
        if (error instanceof GoogleRefusal) this.#pause(error);
        else {
          // The store would not take it. It is the store's to say what is wrong with it.
          this.#pausedUntil = now() + backOff(this.#failures);
          log.warn({ err: error, account: this.key }, "the mirror of a calendar was not kept");
        }
      }
    }
  }

  #failed(state: CalendarAccountState): void {
    this.lastError = { state, at: new Date(this.#shared.now()).toISOString() };
  }

  /** Nothing is asked for a while, because what went wrong would go wrong for every day. */
  #pause({ kind, message, until }: GoogleRefusal): void {
    const { store, now, log, open } = this.#shared;
    const isFinal = kind === "refused" || kind === "ended";
    this.#pausedUntil = until ?? now() + (isFinal ? LONGEST_PAUSE_MS : backOff(this.#failures));
    const before = this.trouble;
    this.trouble = { state: STATES[kind], message };
    this.#failed(STATES[kind]);
    if (before?.message !== message) {
      log.warn({ kind, account: this.key }, `calendar: ${message}`);
    }
    if (before?.state === this.trouble.state) return;
    try {
      store.calendar.tell(open());
    } catch (error) {
      log.warn({ err: error }, "a change of a calendar was not told");
    }
  }
}

/** For the health answer. It never says more of a credential than whose it is and how it does. */
export interface CalendarState {
  on: boolean;
  problem: string | null;
  accounts: {
    key: string;
    calendars: number;
    state: CalendarAccountState;
    /** One sentence, when something is wrong. */
    problem: string | null;
    read_at: string | null;
    last_error: { state: CalendarAccountState; at: string } | null;
  }[];
}

export class CalendarFollower {
  readonly #store: Store;
  readonly #zone: string;
  readonly #now: () => number;
  readonly #stop = new AbortController();
  readonly #readers: Reader[];
  /** When a page last asked for each day. */
  readonly #opened = new Map<string, number>();
  readonly #timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    options: Pick<Shared, "store" | "google" | "log"> & {
      config: Pick<Config, "calendar" | "timeZone">;
      now?: (() => Date) | undefined;
      onRead?: Shared["onRead"] | undefined;
    },
  ) {
    const { config, store, log, google, now, onRead = () => {} } = options;
    this.#store = store;
    this.#zone = config.timeZone;
    this.#now = () => (now ? now().getTime() : Date.now());
    const shared: Shared = {
      store,
      log,
      google,
      zone: config.timeZone,
      client: config.calendar.client,
      now: this.#now,
      stop: this.#stop.signal,
      open: () => this.#open(),
      onRead,
    };
    this.#readers = config.calendar.accounts.map((account) => new Reader(account, shared));
    try {
      store.calendar.keepOnly(this.#readers.map(({ key, mark }) => ({ account: key, mark })));
    } catch (error) {
      // A damaged store still starts, so the person can read what is left.
      log.warn({ err: error }, "old calendar days were not removed");
    }
    if (this.#readers.length === 0) return;
    this.#timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.#timer.unref();
    void this.look();
  }

  #open(): string[] {
    const from = this.#now() - OPEN_MS;
    for (const [date, at] of this.#opened) if (at < from) this.#opened.delete(date);
    return [...this.#opened].toSorted(([, a], [, b]) => b - a).map(([date]) => date);
  }

  /** Reads all that is due, each account by itself. */
  async look(): Promise<void> {
    await Promise.all(this.#readers.map((reader) => reader.look()));
  }

  /**
   * A page shows this day. What is kept of it is the answer, and what is new follows as a notice.
   * `pads`: those of events, or null where there are no pads. An event with notes or an annotation is
   * listed whatever it is, and what the calendar no longer has is listed by its pad, so that nothing that
   * was written is lost from sight.
   */
  opened(date: string, pads: EventPad[] | null = null): CalendarDay {
    if (this.#readers.length === 0) return { date, on: false };
    this.#opened.set(date, this.#now());
    void this.look();
    const accounts = this.#readers.map(({ key, trouble }) => {
      const row = this.#store.calendar.day(key, date);
      return {
        key,
        state: trouble?.state ?? row?.state ?? ("waiting" as const),
        read_at: row?.read_at ?? null,
      };
    });
    // The day is as old as the part of it that was read the longest ago.
    const [oldest = null] = accounts.flatMap(({ read_at: at }) => at ?? []).toSorted();
    return {
      date,
      on: true,
      read_at: oldest,
      stale: oldest !== null && this.#now() - Date.parse(oldest) > STALE_MS,
      accounts,
      ...this.#withPads(date, pads),
    };
  }

  #withPads(date: string, pads: EventPad[] | null): { events: DayEvent[]; pads: KeptPad[] } {
    const dayOf = dayIn(this.#zone);
    const shown = new Set<string>();
    const cancelled = new Set<string>();
    const events = this.#events(date).map((event): DayEvent => {
      // There are two only where two devices began one each while the event moved.
      const mine = (pads ?? []).filter(
        (pad) => pad.event === event.id && pad.calendar === event.calendar,
      );
      const pad = mine.find(({ says }) => says) ?? mine[0];
      const key = pad?.key ?? `event:${newPadId(event, dayOf)}`;
      const listed = !event.cancelled && (isMeeting(event) || pad?.says === true);
      if (event.cancelled) for (const one of mine) cancelled.add(one.key);
      else if (listed) shown.add(key);
      return { ...event, listed, pad: pads && { key, lines: pad?.lines ?? 0 } };
    });
    const kept = (pads ?? [])
      .filter(({ day, key, says }) => says && day === date && !shown.has(key))
      .map(({ key, start, title, lines, cancelled: isCancelled }) => ({
        key,
        start: /T/.test(start) ? inZone(this.#zone, start) : start,
        title,
        lines,
        cancelled: isCancelled || cancelled.has(key),
      }));
    return { events, pads: kept };
  }

  #events(date: string): CalendarEvent[] {
    const calendars = this.#readers.flatMap((reader) => reader.calendars.map(({ key }) => key));
    return this.#readers
      .flatMap(({ key: account }) =>
        this.#store.calendar.events(account, date).map((event) => ({ ...event, account })),
      )
      .toSorted(
        (a, b) =>
          Number(b.all_day) - Number(a.all_day) ||
          Date.parse(a.start) - Date.parse(b.start) ||
          calendars.indexOf(a.calendar) - calendars.indexOf(b.calendar) ||
          a.title.localeCompare(b.title) ||
          (a.id < b.id ? -1 : 1),
      );
  }

  state(): CalendarState {
    const today = dayAt(this.#now(), this.#zone);
    const accounts = this.#readers.map(({ key, calendars, trouble, lastError }) => {
      const isIncomplete = this.#store.calendar.day(key, today)?.state === "incomplete";
      const readAt = this.#store.calendar.readAt(key);
      const otherwise = isIncomplete ? "incomplete" : readAt ? "read" : "waiting";
      return {
        key,
        calendars: calendars.length,
        state: trouble?.state ?? (otherwise as CalendarAccountState),
        problem: trouble?.message ?? (isIncomplete ? INCOMPLETE : null),
        read_at: readAt,
        last_error: lastError,
      };
    });
    const problems = accounts.flatMap(({ key, problem }) => (problem ? `${key}: ${problem}` : []));
    return { on: accounts.length > 0, problem: problems.join(" ") || null, accounts };
  }

  async close(): Promise<void> {
    clearInterval(this.#timer);
    this.#stop.abort();
    await this.look();
  }
}
