import { type BotWork, LIMITS, type WorkState } from "./api.ts";
import { type Item, keyOf } from "./references/address.ts";
import type { Clock, NewWork, SessionReport, Store, WorkChange, WorkEvent } from "./store/store.ts";

/** The pages hear of one work at most this often. The store has every event. */
const GAP_MS = 1000;
/** Work that was not heard from for this long is over. */
const SILENT_MS = 24 * 60 * 60 * 1000;
/** How many workers that are on no thread the last word is kept of. */
const UNKNOWN = 500;
const LOOK_EVERY_MS = 10 * 60 * 1000;

/** In the time of the host, as the nightly work is, and it says which time that is. */
const silence = (since: Date) =>
  `no word from it since ${since
    .toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    })
    .replaceAll("\u202f", " ")
    .replace(/ ([AP]M)\b/, (half) => half.toLowerCase())}`;

/**
 * What the bot's harness says of the work it started. Its events come as fast as tools are called,
 * so here they are gathered before they are announced.
 */
export class WorkDesk {
  readonly #store: Store;
  readonly #now: Clock;
  /** The work announced a moment ago, and what came since. */
  readonly #lately = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; work: BotWork; change: WorkChange | null }
  >();
  /**
   * The last that was heard of workers that are on no thread. The bot announces one a moment after it
   * started, and by then it can be waiting, or done.
   */
  readonly #unknown = new Map<string, WorkEvent & { at: string }>();
  readonly #looking: ReturnType<typeof setInterval>;

  constructor(options: {
    store: Store;
    now?: Clock | undefined;
    onError: (error: unknown) => void;
  }) {
    this.#store = options.store;
    this.#now = options.now ?? (() => new Date());
    const look = () => {
      try {
        this.endSilent();
      } catch (error) {
        options.onError(error);
      }
    };
    look();
    this.#looking = setInterval(look, LOOK_EVERY_MS);
    this.#looking.unref();
  }

  /** Attaches work to a thread, as it stands by what was heard of it so far. */
  start(thread: string, work: NewWork): ReturnType<Store["startWork"]> {
    const started = this.#store.startWork(thread, work);
    const heard = this.#unknown.get(work.ref);
    this.#unknown.delete(work.ref);
    return { ...started, work: (heard && this.event(heard)) ?? started.work };
  }

  /** Steps from before are not counted, but they say that it runs. */
  #remember({ ref, at, step, references = [], branch, ...event }: WorkEvent): void {
    const before = this.#unknown.get(ref);
    if (at === undefined) return;
    const isLater = !before || at > before.at;
    const seen = step === undefined ? event.seen : "started";
    // What was found says nothing of how it stands, and is kept however late it comes.
    const last = before && (!isLater || !seen) ? before : { ...event, ref, at, seen };
    const found = new Map<string, Item>();
    for (const item of [...(before?.references ?? []), ...references]) {
      if (found.size < LIMITS.workReferences) found.set(keyOf(item), item);
    }
    this.#unknown.delete(ref);
    this.#unknown.set(ref, {
      ...last,
      references: [...found.values()],
      branch: (isLater ? branch : undefined) ?? before?.branch ?? branch,
    });
    const [oldest] = this.#unknown.keys();
    if (this.#unknown.size > UNKNOWN && oldest !== undefined) this.#unknown.delete(oldest);
  }

  event(event: WorkEvent): BotWork | null {
    const found = this.#store.foundByWork(event.ref, event);
    const taken = this.#store.workEvent(event);
    if (!taken) {
      if (!this.#store.hasWork(event.ref)) this.#remember(event);
      return found;
    }
    const { work, change } = taken;
    const lately = this.#lately.get(work.id);
    if (!lately) this.#announce(work, change);
    else if (lately.change !== "work.changed") lately.change = change;
    return work;
  }

  end(ref: string, state: Exclude<WorkState, "running" | "waiting">, outcome?: string): BotWork {
    const work = this.#store.endWork(ref, state, outcome);
    this.#forget(work.id);
    return work;
  }

  /** What of a session is still alive. The work that is not has ended. */
  session(report: SessionReport): BotWork[] {
    const gone = this.#store.endGoneWork(report);
    for (const { id } of gone) this.#forget(id);
    return gone;
  }

  /** Ends the work that was not heard from for a day. Nothing else ends by itself. */
  endSilent(): void {
    const before = new Date(this.#now().getTime() - SILENT_MS);
    for (const { id } of this.#store.endSilentWork(before, silence)) this.#forget(id);
  }

  #announce(work: BotWork, change: WorkChange): void {
    this.#store.announceWork(work, change);
    const timer = setTimeout(() => this.#pass(work.id), GAP_MS);
    timer.unref();
    this.#lately.set(work.id, { timer, work, change: null });
  }

  #pass(id: string): void {
    const lately = this.#lately.get(id);
    this.#lately.delete(id);
    if (lately?.change) this.#announce(lately.work, lately.change);
  }

  #forget(id: string): void {
    clearTimeout(this.#lately.get(id)?.timer);
    this.#lately.delete(id);
  }

  /** Announces what is held, so a page that comes back after a restart knows of it. */
  close(): void {
    clearInterval(this.#looking);
    for (const [id, { work, change }] of this.#lately) {
      this.#forget(id);
      if (change) this.#store.announceWork(work, change);
    }
  }
}
