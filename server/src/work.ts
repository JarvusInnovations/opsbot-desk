import type { BotWork, WorkState } from "./api.ts";
import type { Clock, Store, WorkChange, WorkEvent } from "./store/store.ts";

/** The pages hear of one work at most this often. The store has every event. */
const GAP_MS = 1000;
/** Work that was not heard from for this long is over. */
const SILENT_MS = 24 * 60 * 60 * 1000;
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

  event(event: WorkEvent): BotWork | null {
    const taken = this.#store.workEvent(event);
    if (!taken) return null;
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
