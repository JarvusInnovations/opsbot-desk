import { isOpenReference } from "../cards.ts";
import type { Store } from "../store/store.ts";
import { checksIn, GitHub, GitHubRefusal, MOST_REQUESTS } from "./github.ts";

/*
 * Keeps how the named pull requests and issues stand. Once a second it looks whether one is due,
 * and a mention makes it look at once. One item at a time, and one request after another.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const LOOK_EVERY_MS = SECOND;
/** All requests together in any one minute. */
export const PER_MINUTE = 60;
/** What is left to others of the token's limit. */
const LEAVE = 0.1;
const LONGEST_PAUSE_MS = 30 * MINUTE;

/** How long until an open item is asked for again, by how long nothing came of it. */
export function pace(idleMs: number): number {
  if (idleMs < 15 * MINUTE) return MINUTE;
  return idleMs < 24 * HOUR ? 5 * MINUTE : 30 * MINUTE;
}

interface Log {
  warn: (line: object, message: string) => void;
  info: (line: object, message: string) => void;
}

export class ReferenceFollower {
  readonly #store: Store;
  readonly #log: Log;
  readonly #now: () => number;
  readonly #stop = new AbortController();
  readonly #github: GitHub | null;
  readonly #timer: ReturnType<typeof setInterval> | undefined;
  readonly #forget: () => void = () => {};
  #looking: Promise<void> | null = null;
  /** When each request of the last minute was made. */
  #made: number[] = [];
  #pausedUntil = 0;
  #failures = 0;
  #problem: string | null = null;

  constructor(options: {
    store: Store;
    token: string | null;
    /** For tests: where a stand-in for GitHub is. */
    api?: string | undefined;
    log: Log;
    now?: (() => Date) | undefined;
  }) {
    this.#store = options.store;
    this.#log = options.log;
    const { now } = options;
    this.#now = () => (now ? now().getTime() : Date.now());
    this.#github = options.token
      ? new GitHub({
          token: options.token,
          api: options.api,
          signal: this.#stop.signal,
          now: this.#now,
          onRequest: () => void this.#made.push(this.#now()),
        })
      : null;
    if (!this.#github) return;
    this.#timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.#timer.unref();
    this.#forget = this.#store.onChange(() => void this.look());
    void this.look();
  }

  /** For the health answer. It never says more of the token than whether there is one. */
  state(): { reading: boolean; problem: string | null; checks: string | null } {
    return {
      reading: this.#github !== null,
      problem: this.#problem,
      checks: this.#github?.checks ?? null,
    };
  }

  /** The person opened a thread. What ended or was not found there is asked for once more. */
  opened(thread: string): void {
    if (!this.#github) return;
    this.#store.references.reopenIn(thread, new Date(this.#now() - 10 * MINUTE));
    void this.look();
  }

  /** Reads all that is due. Resolves when there is nothing left to do now. Never throws. */
  look(): Promise<void> {
    this.#looking ??= this.#read().finally(() => {
      this.#looking = null;
    });
    return this.#looking;
  }

  async close(): Promise<void> {
    clearInterval(this.#timer);
    this.#forget();
    this.#stop.abort();
    await this.#looking;
  }

  async #read(): Promise<void> {
    // After the commit that woke it is over.
    await Promise.resolve();
    const github = this.#github;
    while (github && !this.#stop.signal.aborted && this.#mayAsk()) {
      try {
        const due = this.#store.references.due(new Date(this.#now()));
        if (!due) return;
        const { seen: before, ...item } = due;
        try {
          const { facts, seen } = await github.read(item, before);
          const isRunning = checksIn(seen).check_list.some(({ state }) => state === "running");
          this.#store.references.record(item.id, facts, seen, (idle) =>
            // Only what is open goes on. The rest waits for a mention or for its thread to be opened.
            isOpenReference(facts) ? pace(isRunning ? 0 : idle) : null,
          );
          this.#well();
        } catch (error) {
          if (!(error instanceof GitHubRefusal)) throw error;
          if (this.#stop.signal.aborted) return;
          if (error.kind === "not_found") {
            this.#store.references.lose(item.id);
            this.#well();
          } else this.#pause(error);
        }
        this.#spare(github);
      } catch (error) {
        // The store would not take it. It is the store's to say what is wrong with it.
        if (this.#stop.signal.aborted) return;
        this.#failures += 1;
        this.#pausedUntil = this.#now() + this.#backOff();
        this.#log.warn({ err: error }, "how a reference stands was not kept");
      }
    }
  }

  #mayAsk(): boolean {
    const now = this.#now();
    this.#made = this.#made.filter((at) => at > now - MINUTE);
    // Twice, because each request of a repository that was renamed is two the first time.
    return now >= this.#pausedUntil && this.#made.length + 2 * MOST_REQUESTS <= PER_MINUTE;
  }

  #well(): void {
    if (this.#problem) this.#log.info({}, "github: reading again");
    this.#problem = null;
    this.#failures = 0;
  }

  #backOff = (): number => Math.min(LONGEST_PAUSE_MS, MINUTE * 2 ** (this.#failures - 1));

  /** Nothing is asked for a while, because what went wrong would go wrong for every item. */
  #pause({ kind, message, until }: GitHubRefusal): void {
    this.#failures += 1;
    const wait = kind === "token" ? LONGEST_PAUSE_MS : this.#backOff();
    this.#pausedUntil = until ?? this.#now() + wait;
    if (this.#problem !== message) this.#log.warn({ kind }, `github: ${message}`);
    this.#problem = message;
  }

  /** Leaves a share of the limit to whatever else uses the token. */
  #spare({ limit }: GitHub): void {
    if (limit && limit.reset > this.#now() && limit.remaining < limit.limit * LEAVE) {
      this.#pausedUntil = Math.max(this.#pausedUntil, limit.reset);
    }
  }
}
