import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { type Repository, openRepo } from "gitsheets";
import {
  LIMITS,
  type Annotation,
  type ApiError,
  type BotLine,
  type KeptPad,
  type Message,
  type Pad,
  type PadAdded,
  type PadAnnotated,
  type PadEvent,
  type PadHit,
  type PadLock,
  type PadSaved,
  type PadTodo,
  type PadsState,
} from "./api.ts";
import type { Config } from "./config.ts";
import {
  type SeenEvent,
  annotated,
  annotationsIn,
  asSeen,
  eventPadId,
  newPadId,
  withSeconds,
} from "./event-pads.ts";
import {
  type Chosen,
  chooseLines,
  countLines,
  sentFrom,
  withBotLines,
  withSentMark,
  writtenLines,
} from "./outline.ts";
import type { BotRecords } from "./records/bot-records.ts";
import { type Clone } from "./records/clone.ts";
import { readDefinition } from "./records/contracts.ts";
import { PadLocks } from "./pad-lock.ts";
import { Checkout, CheckoutProblem, headIn } from "./pads-checkout.ts";
import { plainLineFrom } from "./plain.ts";
import { searchWords } from "./store/words.ts";
import { StoreError } from "./store/errors.ts";
import type { Clock, NewSentLines, Store } from "./store/store.ts";
import { type Author, DESK } from "./structure.ts";
import { dayIn } from "./time.ts";

/*
 * Pads: records on a branch of their own in the bot's repository, written through gitsheets to the
 * server's clone of it (records/clone.ts), which pushes them. Nothing here writes to any other branch.
 */

const DAYS = "pad-days";
const EVENTS = "pad-events";

const COUNTS = `[gitsheet.schema.properties.lines]
type = 'integer'
minimum = 0

[gitsheet.schema.properties.open_todos]
type = 'integer'
minimum = 0

[gitsheet.schema.properties.body]
type = 'string'
`;

// The body is stored as it was typed: a save is checked against the version it was based on.
const FORMAT = `[gitsheet.format]
type = 'markdown'
body = 'body'
normalize = false
`;

const DAYS_DEFINITION = `# The person's pads, one for each day, written by the Desk's server.
[gitsheet]
root = 'pads/days'
path = '\${{ date: YYYY/MM }}/\${{ date }}'

${FORMAT}
[gitsheet.schema]
type = 'object'
required = ['date', 'lines', 'open_todos']

[gitsheet.schema.properties.date]
type = 'string'
format = 'date'

${COUNTS}`;

const EVENTS_DEFINITION = `# The person's pads, one for each calendar event they opened one for, written by the Desk's server.
# \`first_start\` never changes, and says which folder a record is in. \`start\` says which day shows it.
[gitsheet]
root = 'pads/events'
path = '\${{ first_start: YYYY/MM }}/\${{ id }}'

${FORMAT}
[gitsheet.schema]
type = 'object'
required = ['id', 'calendar', 'event', 'first_start', 'start', 'title', 'lines', 'open_todos']

[gitsheet.schema.properties.id]
type = 'string'
pattern = '^[A-Za-z0-9_-]+$'

[gitsheet.schema.properties.calendar]
type = 'string'

[gitsheet.schema.properties.event]
type = 'string'

[gitsheet.schema.properties.first_start]
type = 'string'

[gitsheet.schema.properties.start]
type = 'string'

[gitsheet.schema.properties.title]
type = 'string'

[gitsheet.schema.properties.cancelled]
type = 'boolean'

[gitsheet.schema.properties.annotations]
type = 'array'

[gitsheet.schema.properties.annotations.items]
type = 'object'
required = ['label', 'value']

[gitsheet.schema.properties.annotations.items.properties.label]
type = 'string'

[gitsheet.schema.properties.annotations.items.properties.value]
type = 'string'

${COUNTS}`;

export const SHEETS = { [DAYS]: DAYS_DEFINITION, [EVENTS]: EVENTS_DEFINITION };

/** A record as the repository has it. A day pad has a date, and an event pad the rest. */
interface PadRecord extends Partial<PadEvent> {
  date?: string;
  id?: string;
  body?: string;
}

/** What the page says of an event whose pad is saved for the first time. */
export type NewPadEvent = Pick<PadEvent, "calendar" | "event" | "start" | "title">;

/** A key, as `day:<date>` or `event:<id>`. */
export interface PadName {
  key: string;
  kind: Pad["kind"];
  /** The date, or the id of the event's pad. */
  of: string;
}

export function padName(key: string): PadName {
  const cut = key.indexOf(":");
  return { key, kind: key.slice(0, cut) as Pad["kind"], of: key.slice(cut + 1) };
}

/** Tells an event from every other, by the key of its calendar and its id there. */
const eventKey = (calendar: string, event: string): string => `${calendar} ${event}`;

/** A refusal the page can act on. */
export class PadRefused extends Error {
  constructor(
    readonly code:
      | "pads_off"
      | "stale_version"
      | "lock_lost"
      | "locked"
      | "event_required"
      | "event_unknown",
    message: string,
    readonly more: Pick<ApiError, "version" | "lock"> = {},
  ) {
    super(message);
  }
}

/** A pad with what it takes to list it: where its record is, and the day that shows it. */
interface Kept {
  name: PadName;
  day: string;
  title?: string;
  record: PadRecord;
  body: string;
}

/** The pad of an event, as a day of the calendar needs it. */
export interface EventPad extends KeptPad, Pick<PadEvent, "calendar" | "event"> {
  day: string;
  /** Whether it has anything to keep in sight: notes, or an annotation. */
  says: boolean;
}

const NOT_SET =
  "DESK_RECORDS_REMOTE is not set. It names the remote of the bot's repository, where pads are kept.";
/** Where an earlier server of this Desk wrote pads, until the bot's remote is known to have them all. */
const CHECKOUT = "pads_checkout";
const NOT_READ = "The bot's repository was not read yet.";

/** Words without accents and in lower case, as the search over messages compares them. */
const folded = (text: string): string =>
  text
    .normalize("NFD")
    .replaceAll(/\p{Mn}/gu, "")
    .toLowerCase();

/** Whether a text has all the words. Only the last can be a beginning, as it is still being typed. */
function hasWords(text: string, words: string[]): boolean {
  const there = new Set(folded(text).match(/[\p{L}\p{N}]+/gu));
  return words.every(
    (word, i) =>
      there.has(word) ||
      (i === words.length - 1 && [...there].some((other) => other.startsWith(word))),
  );
}

interface Options {
  config: Config;
  store: Store;
  log: FastifyBaseLogger;
  records: BotRecords;
  now?: Clock | undefined;
}

export class Pads {
  readonly #records: BotRecords;
  readonly #clone: Clone | null;
  readonly branch: string;
  /** Only where no remote is named: pads are in the bot's own checkout. */
  readonly #checkout: Checkout | null;
  /** That checkout, when the clone has to have all the pads it has before they can be on. */
  #leftAt: string | null = null;
  readonly #repoSetting: string | null;
  readonly #zone: string;
  readonly #dayOf: (given: string) => string;
  readonly #store: Store;
  readonly #log: FastifyBaseLogger;
  /** The author of what the bot adds. */
  readonly #bot: Author;
  readonly locks: PadLocks;
  #repo: Repository | null = null;
  #isClosed = false;
  #why: string | null;
  /** The last commit whose definitions were looked at. */
  #checked = "";
  /** All pads as of the last commit that was asked about. */
  #all: { commit: string; pads: Promise<Kept[]> } | null = null;
  /** The pads of events as of a commit. */
  #events: { commit: string; pads: EventPad[] } | null = null;
  /** What the calendar said of events and no pad was compared with yet, by `eventKey`. */
  readonly #seen = new Map<string, SeenEvent>();
  #following: Promise<void> | null = null;

  constructor({ config, store, log, records, now }: Options) {
    this.#records = records;
    this.#clone = records.clone;
    this.branch = config.pads.branch;
    const { repo } = config.pads;
    this.#repoSetting = repo;
    this.#checkout = !records.clone && repo ? new Checkout(repo, this.branch) : null;
    // A server that is set apart stays out of the checkout, also to look.
    if (records.clone && !config.pads.apart) this.#leftAt = repo ?? (store.meta(CHECKOUT) || null);
    this.#zone = config.timeZone;
    this.#dayOf = dayIn(config.timeZone);
    this.#store = store;
    this.#log = log;
    this.#bot = { name: config.botName, email: "bot@localhost" };
    this.#why = this.#clone || this.#checkout ? null : NOT_SET;
    this.locks = new PadLocks(
      (key) => {
        this.#store.notePad("pad.lock", key);
        void this.#addWaiting(key);
      },
      now ? { now } : {},
    );
  }

  /** Whether there are pads here, after a look at the repository. */
  async state(): Promise<PadsState> {
    await this.#open().catch(() => {});
    return {
      on: this.#why === null,
      wanted: this.#clone !== null || this.#checkout !== null,
      why: this.#why,
      branch: this.branch,
      time_zone: this.#zone,
      ...(this.#checkout ? { in_checkout: true as const } : {}),
    };
  }

  /** What waited when the server ended, where no clone says when it can be written. */
  start(): void {
    if (this.#checkout) void this.#addAllWaiting();
    void this.follow([]);
  }

  /** Throws when there are no pads here. */
  async needed(): Promise<void> {
    await this.#open();
  }

  async close(): Promise<void> {
    this.#isClosed = true;
    this.locks.close();
    await this.#checkout?.inTurn(async () => {});
  }

  /** One pad. One that was never saved is empty. */
  async read(name: PadName): Promise<Pad> {
    const commit = await this.#head();
    const found = commit && (await this.#find(commit, name));
    if (!found) return this.#empty(name);
    const [pad] = await this.#whole(commit, [found]);
    return pad as Pad;
  }

  /** The pads with a record of some days, whole: the earliest day first, and its own pad before events. */
  async between(from: string, to: string): Promise<Pad[]> {
    const commit = await this.#head();
    if (!commit) return [];
    const kept = (await this.#everything(commit)).filter(({ day }) => day >= from && day <= to);
    return this.#whole(
      commit,
      kept.toSorted((a, b) => a.day.localeCompare(b.day)),
    );
  }

  /** The pads of events. Null where there are no pads, or they cannot be read. */
  async ofEvents(): Promise<EventPad[] | null> {
    return this.#clone || this.#checkout ? this.#ofEvents().catch(() => null) : null;
  }

  async #ofEvents(): Promise<EventPad[]> {
    const commit = await this.#head();
    if (!commit) return [];
    if (this.#events?.commit === commit) return this.#events.pads;
    const all = await this.#everything(commit);
    const pads = all.flatMap(({ name: { key }, day, title = "", body, record }): EventPad[] => {
      const { calendar, event, start, cancelled = false } = record;
      if (!calendar || !event || !start) return [];
      const { lines } = countLines(body);
      const says = lines > 0 || annotationsIn(record.annotations).length > 0;
      return [{ key, calendar, event, day, start, title, cancelled, lines, says }];
    });
    this.#events = { commit, pads };
    return pads;
  }

  /**
   * Brings the pads of these events up to what the calendar says of them: their start, their title and
   * whether they were cancelled. Their text stays as it is. What cannot be written now is tried again.
   * Never throws.
   */
  follow(seen: SeenEvent[]): Promise<void> {
    if (!this.#clone && !this.#checkout) return Promise.resolve();
    for (const event of seen) this.#seen.set(eventKey(event.calendar, event.id), event);
    this.#following ??= this.#followAll()
      .catch((error: unknown) => {
        // That pads are off was said where it was found out.
        if (!(error instanceof PadRefused)) this.#log.error(error, "pads did not follow events");
      })
      .finally(() => {
        this.#following = null;
      });
    return this.#following;
  }

  async #followAll(): Promise<void> {
    while (this.#seen.size > 0 && !this.#isClosed) {
      const seen = new Map(this.#seen);
      const isBehind = (pad: EventPad) => {
        const now = seen.get(eventKey(pad.calendar, pad.event));
        return now !== undefined && asSeen({ ...pad, first_start: "" }, now) !== null;
      };
      if ((await this.#ofEvents()).some(isBehind)) {
        await this.#inTurn(async () => {
          for (const pad of (await this.#ofEvents()).filter(isBehind)) {
            if (this.#isClosed) return;
            await this.#followOne(padName(pad.key), seen);
          }
        });
      }
      for (const [key, event] of seen) if (this.#seen.get(key) === event) this.#seen.delete(key);
    }
  }

  async #followOne(name: PadName, seen: Map<string, SeenEvent>): Promise<void> {
    const { event, body } = await this.read(name);
    const found = event && seen.get(eventKey(event.calendar, event.event));
    const now = found && asSeen(event, found);
    if (!now) return;
    const what = now.cancelled
      ? "cancelled"
      : now.start === event.start
        ? "renamed"
        : `now on ${this.#dayOf(now.start)}`;
    await this.#commit(name, { id: name.of, ...now }, body, what, DESK);
  }

  /**
   * Sets annotations of an event's pad and takes some off, as one commit of the bot's. It needs no lock,
   * because it changes no line. Without a record it makes one, when the calendar has the event.
   * `event`: its id at Google, or the key or the id of its pad.
   */
  annotate(
    { event: given, calendar }: { event: string; calendar?: string | undefined },
    { set, unset }: { set: Annotation[]; unset: string[] },
  ): Promise<PadAnnotated> {
    return this.#inTurn(async () => {
      const { name, event, body, made } = await this.#toAnnotate(given, calendar);
      const had = event.annotations ?? [];
      const annotations = annotated(had, set, unset);
      if (annotations.length > LIMITS.annotations) {
        throw new StoreError(
          "invalid",
          `The pad of an event can have ${LIMITS.annotations} annotations at most, and this would be ${annotations.length}. Take some off.`,
        );
      }
      const isNew = JSON.stringify(annotations) !== JSON.stringify(had);
      if (isNew) {
        const { annotations: _, ...rest } = event;
        const record = { id: name.of, ...rest, ...(annotations.length ? { annotations } : {}) };
        await this.#commit(name, record, body, "annotations", this.#bot);
      }
      return { key: name.key, day: this.#dayOf(event.start), annotations, made: made && isNew };
    });
  }

  /** The pad that is meant, or the one that its event in the calendar's mirror would get. */
  async #toAnnotate(
    given: string,
    calendar: string | undefined,
  ): Promise<{ name: PadName; event: PadEvent; body: string; made: boolean }> {
    const pads = await this.#ofEvents();
    const named = pads.find(({ key }) => key === given || key === `event:${given}`);
    const isMeant = (one: string) => calendar === undefined || one === calendar;
    const there = named
      ? [named]
      : pads.filter((pad) => pad.event === given && isMeant(pad.calendar));
    const seen = named
      ? []
      : this.#store.calendar
          .latest(given)
          .filter(
            (one) => isMeant(one.calendar) && !there.some((pad) => pad.calendar === one.calendar),
          );
    const calendars = new Set([...there, ...seen].map((one) => one.calendar));
    if (calendars.size > 1) {
      throw new StoreError(
        "invalid",
        `That event is in several calendars: ${[...calendars].toSorted().join(", ")}. Say which one.`,
      );
    }
    const [pad] = there;
    if (pad) {
      const name = padName(pad.key);
      const { event, body } = await this.read(name);
      if (event) return { name, event, body, made: false };
    }
    const [found] = seen;
    if (!found || found.cancelled) {
      throw new PadRefused(
        "event_unknown",
        found
          ? "That event was cancelled, and it has no pad."
          : "The Desk knows no such event. It reads today and the next 7 days, and any other day once the person opens it.",
      );
    }
    const start = withSeconds(found.start);
    const id = newPadId(found, this.#dayOf);
    const { title } = found;
    const event = { calendar: found.calendar, event: found.id, first_start: start, start, title };
    return { name: padName(`event:${id}`), event, body: "", made: true };
  }

  /** The days whose own pad says something. */
  async daysWithNotes(from: string, to: string): Promise<string[]> {
    const commit = await this.#head();
    if (!commit) return [];
    return (await this.#everything(commit))
      .filter(
        ({ name, day, body }) =>
          name.kind === "day" && day >= from && day <= to && writtenLines(body).length > 0,
      )
      .map(({ day }) => day)
      .toReversed();
  }

  async openTodos(): Promise<PadTodo[]> {
    const commit = await this.#head();
    if (!commit) return [];
    return (await this.#everything(commit)).flatMap(({ name: { key, kind }, day, title, body }) =>
      writtenLines(body)
        .filter((line) => line.kind === "open")
        .map(({ line, depth, text }) => ({
          key,
          kind,
          day,
          ...(title === undefined ? {} : { title }),
          line,
          depth,
          text,
        })),
    );
  }

  /** The lines that have all the words, and the event pads whose title alone has them. */
  async search(query: string, limit = 30): Promise<PadHit[]> {
    const words = searchWords(query).map(folded);
    const commit = words.length ? await this.#head() : null;
    if (!commit) return [];
    const hits: PadHit[] = [];
    for (const { name, day, title, body } of await this.#everything(commit)) {
      const of = {
        kind: "pad" as const,
        key: name.key,
        day,
        ...(title === undefined ? {} : { title }),
      };
      const lines = writtenLines(body).filter(({ text }) => hasWords(text, words));
      hits.push(...lines.map(({ line, text }) => ({ ...of, line, text })));
      if (!lines.length && title && hasWords(title, words)) {
        hits.push({ ...of, line: null, text: "" });
      }
      if (hits.length >= limit) break;
    }
    return hits.slice(0, limit);
  }

  /** What a device is told of who edits a pad. */
  lockOf(name: PadName, device?: string): PadLock | null {
    return this.locks.of(name.key, device);
  }

  /** Takes the lock of a pad, or renews it. */
  lock(name: PadName, device: string, called: string, take: boolean): PadLock | null {
    if (!this.locks.take(name.key, device, called, take)) {
      const lock = this.locks.of(name.key, device);
      throw new PadRefused("locked", `This pad is being edited in ${lock?.name}.`, { lock });
    }
    return this.locks.of(name.key, device);
  }

  /** Writes the whole body of a pad as one commit, unless it is the text it has. It is pushed after. */
  async save(
    name: PadName,
    author: Author,
    sent: { body: string; base: string | null; device: string; event?: NewPadEvent | undefined },
  ): Promise<PadSaved> {
    return this.#inTurn(() => this.#save(name, author, sent));
  }

  /** In the turn of the clone or the checkout, where nothing else moves the branch. */
  async #inTurn<T>(work: () => Promise<T>): Promise<T> {
    await this.#open();
    return (this.#checkout ?? this.#clone!).inTurn(work);
  }

  /** What is to be done once the branch is in line with the remote's, in the clone's turn. */
  async settle(): Promise<void> {
    await this.#join();
    // What waited when the server ended, which ended every lock, or when the clone could not be read.
    // It has a turn of its own, after this one.
    if (!(await this.#clone?.theirs(this.#clone.branch))) return;
    // So that the page hears of it when they are on again.
    await this.#open().catch(() => {});
    void this.#addAllWaiting();
    void this.follow([]);
  }

  /**
   * Brings the branch of the clone together with the remote's. Only the server writes to it, so they
   * part only where there were two servers. Then both are kept, and where both have the same pad, this
   * one's counts.
   */
  async #join(): Promise<void> {
    const clone = this.#clone;
    const theirs = await clone?.theirs(this.branch);
    if (!clone || !theirs) return;
    const ours = await clone.ours(this.branch);
    if (ours && (await clone.isAncestor(theirs, ours))) return;
    if (!ours || (await clone.isAncestor(ours, theirs))) {
      await clone.move(this.branch, theirs);
      return;
    }
    await this.#checkBranch(await this.#opening(), theirs);
    await (
      await this.#opening()
    ).merge({
      ours: this.branch,
      theirs,
      prefer: "ours",
      message: "pads: bring two Desks together",
      author: DESK,
      committer: DESK,
    });
  }

  /**
   * Sends lines as a message: `post` makes it, and then each line gets its mark, as a save. The message
   * is first, so a mark never leads to one that is not there. Marks that cannot be written wait for the
   * next save.
   */
  send(
    name: PadName,
    author: Author,
    given: { lines: number[]; base: string; device: string },
    post: (text: string, pad: NewSentLines) => { message: Message; repeated: boolean },
  ): Promise<Message> {
    return this.#inTurn(async () => {
      await this.#open();
      this.#mine(name, given.device, "sent");
      const pad = await this.read(name);
      if (pad.version !== given.base) throw stale(pad.version, "sent");
      const chosen = chosenFrom(pad.body, given.lines);
      const { key, kind, day, event } = pad;
      const { message, repeated } = post(chosen.text, {
        from: {
          key,
          kind,
          day: day ?? "",
          ...(event ? { title: event.title } : {}),
          lines: chosen.lines,
        },
        unmarked: sentFrom(pad.body, chosen.marked),
      });
      if (!repeated) {
        await this.#write(name, author, pad, pad.body).catch((error: unknown) =>
          this.#log.error(error, "the lines that were sent were not marked"),
        );
      }
      return message;
    });
  }

  /**
   * Puts lines of the bot's at the end of a pad. While a device edits it they wait, for its next save or
   * for the end of its lock.
   */
  add(name: PadName, lines: BotLine[]): Promise<PadAdded> {
    return this.#inTurn(async () => {
      const now = await this.read(name);
      if (name.kind === "event" && !now.event) {
        throw new PadRefused(
          "event_required",
          "That event has no pad yet, so no lines can be added to it.",
        );
      }
      const waiting = this.#store.padPending.of(name.key);
      if (withBotLines(now.body, [...waiting, ...lines]).length > LIMITS.pad) {
        throw new StoreError("invalid", "That pad has no room for these lines.");
      }
      const lock = this.locks.of(name.key);
      if (lock) this.#store.padPending.keep(name.key, lines);
      else await this.#write(name, this.#bot, now, now.body, { more: lines });
      return { key: name.key, lines: lines.length, waits_for: lock?.name ?? null };
    });
  }

  async #addAllWaiting(): Promise<void> {
    await Promise.all(this.#store.padPending.pads().map((key) => this.#addWaiting(key)));
  }

  /** Adds the lines that wait for a pad, unless somebody edits it. Those that cannot be wait on. */
  async #addWaiting(key: string): Promise<void> {
    const isDue = () =>
      !this.#isClosed && !this.locks.of(key) && this.#store.padPending.of(key).length > 0;
    if (!isDue()) return;
    await this.#inTurn(async () => {
      if (!isDue()) return;
      const name = padName(key);
      const now = await this.read(name);
      await this.#write(name, this.#bot, now, now.body);
    }).catch((error: unknown) => this.#log.error(error, "the bot's lines were not added to a pad"));
  }

  /** Refuses whoever does not hold the pad. */
  #mine(name: PadName, device: string, what: "saved" | "sent"): void {
    const lock = this.locks.of(name.key, device);
    if (lock?.mine) return;
    throw new PadRefused(
      "lock_lost",
      lock
        ? `This pad is being edited in ${lock.name} now. Nothing was ${what}.`
        : `This device no longer holds this pad. Nothing was ${what}.`,
      { lock },
    );
  }

  async #save(
    name: PadName,
    author: Author,
    { body: typed, base, device, event }: Parameters<Pads["save"]>[2],
  ): Promise<PadSaved> {
    await this.#open();
    this.#mine(name, device, "saved");
    const now = await this.read(name);
    // The bot can make the record of a blank pad, to annotate it, while somebody types there.
    const isBlank = base === null && name.kind === "event" && now.body === "";
    if (now.version !== base && !isBlank) throw stale(now.version, "saved");
    const body = typed.replace(/^\n+|\n+$/g, "");
    const saved = await this.#write(name, author, now, body, { event });
    if (event && !now.event) {
      // What was read of it since the page had it.
      const latest = this.#store.calendar.latest(event.event);
      void this.follow(latest.filter(({ calendar }) => calendar === event.calendar));
    }
    return savedFrom(saved, body);
  }

  /**
   * One commit with a whole body, and with the marks and the lines of the bot's that waited for it. None
   * when nothing is new. `more`: lines of the bot's that did not have to wait.
   */
  async #write(
    name: PadName,
    author: Author,
    now: Pad,
    typed: string,
    { event, more = [] }: { event?: NewPadEvent | undefined; more?: BotLine[] } = {},
  ): Promise<Pad> {
    const waiting = this.#store.padPending.of(name.key);
    const due = this.#store.messagePads.unmarked(name.key);
    const marked = due.reduce((text, { sent, thread }) => withSentMark(text, sent, thread), typed);
    const body = withBotLines(marked, [...waiting, ...more]);
    const done = () => {
      this.#store.messagePads.marked(due.map(({ message }) => message));
      this.#store.padPending.added(waiting);
    };
    if (body === now.body) {
      done();
      return now;
    }
    let record: PadRecord;
    if (name.kind === "day") {
      record = { date: name.of };
    } else if (now.event) {
      record = { id: name.of, ...now.event };
    } else if (event) {
      const { calendar, event: id, title } = event;
      const start = withSeconds(event.start);
      const ids = [null, this.#dayOf(start)].map((day) => eventPadId(calendar, id, day));
      if (!ids.includes(name.of)) {
        throw new StoreError("invalid", "This is not the pad of that event.");
      }
      record = { id: name.of, calendar, event: id, first_start: start, start, title };
    } else {
      throw new PadRefused("event_required", "The first save of an event's pad names the event.");
    }
    await this.#commit(name, record, body, `${countLines(body).lines} lines`, author, done);
    return this.read(name);
  }

  /** One commit with the whole record of a pad. `what` stands in its message. `done`: once it is there. */
  async #commit(
    name: PadName,
    record: PadRecord,
    body: string,
    what: string,
    author: Author,
    done = () => {},
  ): Promise<void> {
    const called =
      name.kind === "day" ? name.of : plainLineFrom(record.title ?? "", 200) || "An event";
    const repo = await this.#define();
    await repo.transact({ message: `pads: ${called} (${what})`, author, committer: DESK }, (tx) =>
      tx
        .sheet(name.kind === "day" ? DAYS : EVENTS)
        .upsert({ ...record, ...countLines(body), body }),
    );
    done();
    this.#store.notePad("pad.saved", name.key);
    if (this.#clone) await this.#records.padSaved();
  }

  // ------------------------------------------------------------------------- the repository

  /** Opens the repository the first time, and looks each time whether it can be written to. */
  async #open(): Promise<Repository> {
    if (!this.#clone && !this.#checkout) throw new PadRefused("pads_off", NOT_SET);
    try {
      const repo = this.#checkout ? await this.#inCheckout(this.#checkout) : await this.#inClone();
      if (this.#why !== null) {
        this.#why = null;
        this.#store.noteRecords();
      }
      return repo;
    } catch (error) {
      const why =
        error instanceof PadRefused || error instanceof CheckoutProblem
          ? error.message
          : "The repository cannot be read.";
      // Said in the log when it begins, and not at each request.
      if (this.#why !== why) this.#log.error(error, "pads are off");
      this.#why = why;
      throw new PadRefused("pads_off", why);
    }
  }

  async #inCheckout(checkout: Checkout): Promise<Repository> {
    const repo = await checkout.open();
    this.#repo = repo;
    const head = await repo.resolveRef(`refs/heads/${this.branch}`);
    if (head) await this.#checkBranch(repo, head);
    // For the day when a remote is named, also when this setting is gone by then.
    const path = this.#repoSetting!;
    if (head && this.#store.meta(CHECKOUT) !== path) this.#store.setMeta(CHECKOUT, path);
    return repo;
  }

  async #inClone(): Promise<Repository> {
    const clone = this.#clone!;
    // Before the remote was read, a branch of pads made here could part from the one it has.
    if (!(await clone.theirs(clone.branch).catch(() => null))) {
      throw new PadRefused("pads_off", this.#records.state().why ?? NOT_READ);
    }
    await this.#checkLeft(clone);
    const repo = await this.#opening();
    const head = await clone.ours(this.branch);
    if (head) await this.#checkBranch(repo, head);
    return repo;
  }

  /** Pads that an earlier server saved in the checkout have to be at the remote first, or they part. */
  async #checkLeft(clone: Clone): Promise<void> {
    if (!this.#leftAt) return;
    const head = await headIn(this.#leftAt, this.branch);
    const theirs = head && (await clone.theirs(this.branch));
    if (head && !(theirs && (await clone.isAncestor(head, theirs)))) {
      throw new PadRefused(
        "pads_off",
        `Pads that were saved before are in the bot's checkout and not at its remote yet. Nothing of them is lost. They are back once the bot has pushed the branch ${this.branch}.`,
      );
    }
    this.#leftAt = null;
    if (this.#store.meta(CHECKOUT)) this.#store.setMeta(CHECKOUT, "");
  }

  async #opening(): Promise<Repository> {
    this.#repo ??= await openRepo({
      gitDir: this.#clone!.dir,
      branch: this.branch,
      submodule: null,
    });
    return this.#repo;
  }

  /** The branch has to be for pads alone. What defines its sheets may have nothing in it to run. */
  async #checkBranch(repo: Repository, commit: string): Promise<void> {
    if (this.#checked === commit) return;
    const sheets = await repo.listTree(commit, ".gitsheets").catch(() => null);
    if (!sheets?.some(({ name }) => name === `${DAYS}.toml`)) {
      throw new PadRefused(
        "pads_off",
        `The branch ${this.branch} holds something other than pads. Name another one in DESK_PADS_BRANCH.`,
      );
    }
    for (const { name } of sheets) {
      const text = await (await repo.readBlob(commit, `.gitsheets/${name}`)).read();
      if (Object.values<string>(SHEETS).includes(text.toString())) continue;
      try {
        readDefinition(text.toString());
      } catch {
        throw new PadRefused(
          "pads_off",
          `Something other than the Desk changed what defines the pads on the branch ${this.branch}, so they are not read.`,
        );
      }
    }
    this.#checked = commit;
  }

  /** Makes the branch on first use, and writes the definition of each sheet that is not as it is here. */
  async #define(): Promise<Repository> {
    const repo = await this.#open();
    const ref = `refs/heads/${this.branch}`;
    const head = await repo.resolveRef(ref);
    const sheets = head ? await repo.listTree(head, ".gitsheets") : null;
    const due: [string, string][] = [];
    for (const [sheet, text] of Object.entries(SHEETS)) {
      const path = `.gitsheets/${sheet}.toml`;
      const isThere = head && sheets?.some(({ name }) => name === `${sheet}.toml`);
      const there = isThere ? await (await repo.readBlob(head, path)).read() : null;
      if (there?.toString() !== text) due.push([path, text]);
    }
    if (due.length) {
      await repo.transact(
        {
          message: "feat(desk): define the pad sheets",
          author: DESK,
          committer: DESK,
          // No parent: it has no history in common with the bot's own branches.
          ...(head ? {} : { parent: null, branch: ref }),
        },
        async (tx) => {
          for (const [path, text] of due) await tx.writeFile(path, text);
        },
      );
    }
    return repo;
  }

  /** The commit everything of one answer is read from. Null: there are no pads yet. */
  async #head(): Promise<string | null> {
    return (await this.#open()).resolveRef(`refs/heads/${this.branch}`);
  }

  /** The repository, once `#head` has looked at it for the same answer. */
  get #opened(): Repository {
    if (!this.#repo) throw new Error("The repository of the pads is not open.");
    return this.#repo;
  }

  async #find(commit: string, name: PadName): Promise<Kept | undefined> {
    const repo = this.#opened;
    const isDay = name.kind === "day";
    const sheet = await repo.openSheet(isDay ? DAYS : EVENTS, { ref: commit });
    const record = isDay
      ? await sheet.get(`${name.of.slice(0, 7).replace("-", "/")}/${name.of}`)
      : await sheet.queryFirst({ id: name.of });
    return record && this.#kept(record as PadRecord);
  }

  /** All pads, the newest day first, and events of a day by their start after its own pad. */
  #everything(commit: string): Promise<Kept[]> {
    if (this.#all?.commit === commit) return this.#all.pads;
    const read = async () => {
      const repo = this.#opened;
      const records = await Promise.all(
        [DAYS, EVENTS].map(async (sheet) =>
          (await repo.openSheet(sheet, { ref: commit })).queryAll(),
        ),
      );
      const order = ({ day, record: { start } }: Kept) =>
        `${day} ${start ? `1 ${new Date(start).toISOString()}` : "0"}`;
      return records
        .flat()
        .map((record) => this.#kept(record as PadRecord))
        .toSorted((a, b) => b.day.localeCompare(a.day) || order(a).localeCompare(order(b)));
    };
    const pads = read();
    this.#all = { commit, pads };
    pads.catch(() => {
      if (this.#all?.pads === pads) this.#all = null;
    });
    return pads;
  }

  #kept(record: PadRecord): Kept {
    const { date, id, start = "", title, body = "" } = record;
    return date === undefined
      ? {
          name: { key: `event:${id}`, kind: "event", of: id ?? "" },
          day: this.#dayOf(start),
          title: title ?? "",
          record,
          body,
        }
      : { name: { key: `day:${date}`, kind: "day", of: date }, day: date, record, body };
  }

  #empty({ key, kind, of }: PadName): Pad {
    return {
      key,
      kind,
      day: kind === "day" ? of : null,
      ...(kind === "day" ? { date: of } : {}),
      body: "",
      version: null,
      lines: 0,
      open_todos: 0,
      saved_at: null,
    };
  }

  /** The pads as the page gets them, with what only git knows: the version, and when it was saved. */
  async #whole(commit: string, kept: Kept[]): Promise<Pad[]> {
    const repo = this.#opened;
    const pathOf = ({ name, record: { first_start: first } }: Kept) =>
      name.kind === "day"
        ? `pads/days/${name.of.slice(0, 7).replace("-", "/")}/${name.of}.md`
        : `pads/events/${new Date(first ?? "").toISOString().slice(0, 7).replace("-", "/")}/${name.of}.md`;
    const times = await this.#savedAt(commit, kept.map(pathOf));
    return Promise.all(
      kept.map(async (one) => {
        const { name, day, body, record } = one;
        const { calendar, event, first_start, start, title, cancelled } = record;
        const annotations = annotationsIn(record.annotations);
        return {
          ...this.#empty(name),
          day,
          ...(name.kind === "event"
            ? {
                event: {
                  calendar: calendar ?? "",
                  event: event ?? "",
                  first_start: first_start ?? "",
                  start: start ?? "",
                  title: title ?? "",
                  ...(cancelled ? { cancelled } : {}),
                  ...(annotations.length ? { annotations } : {}),
                },
              }
            : {}),
          body,
          version:
            name.kind === "event"
              ? createHash("sha256").update(body).digest("hex").slice(0, 40)
              : (await repo.readBlob(commit, pathOf(one))).hash,
          // Counted and not taken from the record, which another editor may have left behind.
          ...countLines(body),
          saved_at: times.get(pathOf(one)) ?? null,
        };
      }),
    );
  }

  /** When each record was last written, by its latest commit. */
  async #savedAt(commit: string, paths: string[]): Promise<Map<string, string>> {
    const times = new Map<string, string>();
    if (!paths.length) return times;
    const one = paths.length === 1 ? ["--max-count=1"] : [];
    const place = this.#checkout ?? this.#clone!.git;
    const out = await place.ask(
      "log",
      ...one,
      "--format=@%cI",
      "--name-only",
      commit,
      "--",
      ...paths,
    );
    let at = "";
    for (const line of (out ?? "").split("\n")) {
      if (line.startsWith("@")) at = new Date(line.slice(1)).toISOString();
      else if (line && !times.has(line)) times.set(line, at);
    }
    return times;
  }
}

/** `typed`: what was sent, which the one who sent it has already. */
const savedFrom = (
  { version, lines, open_todos, saved_at, body }: Pad,
  typed: string,
): PadSaved => ({
  version,
  lines,
  open_todos,
  saved_at,
  ...(body === typed ? {} : { body }),
});

const stale = (version: string | null, what: "saved" | "sent") =>
  new PadRefused(
    "stale_version",
    `This pad was changed since it was opened. Nothing was ${what}.`,
    { version },
  );

function chosenFrom(body: string, numbers: number[]): Chosen {
  const chosen = chooseLines(body, numbers);
  if (!chosen) throw new StoreError("invalid", "This pad has no such line.");
  if (!chosen.lines.length) {
    throw new StoreError(
      "invalid",
      "There is nothing in this line yet, so there is nothing to send.",
    );
  }
  if (chosen.text.length > LIMITS.text) {
    throw new StoreError("invalid", "This is too much for one message. Send fewer lines at once.");
  }
  return chosen;
}
