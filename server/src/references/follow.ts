import type { DetailedReference, Reference } from "../api.ts";
import type { GitHubToken } from "../config.ts";
import { isOpenReference } from "../cards.ts";
import type { Store } from "../store/store.ts";
import {
  type Commits,
  commitsIn,
  checksIn,
  checksNote,
  type Facts,
  type FromBranch,
  GitHub,
  GitHubRefusal,
  isWorkingOut,
  MOST_REQUESTS,
  type Seen,
} from "./github.ts";

/*
 * Keeps how the named pull requests and issues stand. Once a second it looks whether one is due,
 * and a mention makes it look at once. One item at a time, and one request after another.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const LOOK_EVERY_MS = SECOND;
/** All requests with one token in any one minute. */
export const PER_MINUTE = 60;
/** What is left to others of the token's limit. */
const LEAVE = 0.1;
const LONGEST_PAUSE_MS = 30 * MINUTE;
/** How often it is asked at once, and how long between, while GitHub works out a merge. */
const WORKING_OUT_LOOKS = 3;
/** How old the details of an item can be when the person asks for them. */
const DETAIL_MS = MINUTE;

/** How long until an open item is asked for again, by how long nothing came of it. */
export function pace(idleMs: number): number {
  if (idleMs < 15 * MINUTE) return MINUTE;
  return idleMs < 24 * HOUR ? 5 * MINUTE : 30 * MINUTE;
}

interface Log {
  warn: (line: object, message: string) => void;
  info: (line: object, message: string) => void;
}

const backOff = (failures: number): number =>
  Math.min(LONGEST_PAUSE_MS, MINUTE * 2 ** (failures - 1));

/** One token: what it may still ask, and how GitHub takes it. Nothing of it is another's. */
class Reader {
  readonly github: GitHub;
  /** Whose it is, as the health answer says it. */
  readonly names: string[] = [];
  isAccepted: boolean | null = null;
  problem: string | null = null;
  readonly #log: Log;
  readonly #now: () => number;
  /** When each request of the last minute was made. */
  #made: number[] = [];
  #pausedUntil = 0;
  #failures = 0;

  constructor(options: {
    token: string;
    isFor: (repo: string | null) => boolean;
    api: string | undefined;
    signal: AbortSignal;
    log: Log;
    now: () => number;
  }) {
    this.#log = options.log;
    this.#now = options.now;
    this.github = new GitHub({ ...options, onRequest: () => void this.#made.push(this.#now()) });
  }

  /** GitHub refused something for all items, and it is not time to go on yet. */
  get isPaused(): boolean {
    return this.#now() < this.#pausedUntil;
  }

  mayAsk(): boolean {
    const now = this.#now();
    this.#made = this.#made.filter((at) => at > now - MINUTE);
    // Twice, because each request of a repository that was renamed is two the first time.
    return now >= this.#pausedUntil && this.#made.length + 2 * MOST_REQUESTS <= PER_MINUTE;
  }

  well(): void {
    if (this.problem) this.#log.info({ token: this.names }, "github: reading again");
    this.problem = null;
    this.isAccepted = true;
    this.#failures = 0;
  }

  /** Nothing is asked for a while, because what went wrong would go wrong for every item. */
  pause({ kind, message, until }: GitHubRefusal): void {
    this.#failures += 1;
    if (kind === "token") this.isAccepted = false;
    const wait = kind === "token" ? LONGEST_PAUSE_MS : backOff(this.#failures);
    this.#pausedUntil = until ?? this.#now() + wait;
    if (this.problem !== message) {
      this.#log.warn({ kind, token: this.names }, `github: ${message}`);
    }
    this.problem = message;
  }

  /** Leaves a share of the limit to whatever else uses the token. */
  spare(): void {
    const { limit } = this.github;
    if (limit && limit.reset > this.#now() && limit.remaining < limit.limit * LEAVE) {
      this.#pausedUntil = Math.max(this.#pausedUntil, limit.reset);
    }
  }
}

/** Whose a token is, without the name of a repository. */
export const nameOfToken = (key: string): string => {
  if (key === "*") return "the default";
  return key.includes("/") ? `a repository of ${key.split("/")[0]}` : key;
};

/** For the health answer. It never says more of a token than whose it is and how it does. */
export interface ReadingState {
  reading: boolean;
  problem: string | null;
  checks: string | null;
  tokens: { of: string; state: "accepted" | "refused" | "unused" | "unreadable" }[];
}

export class ReferenceFollower {
  readonly #store: Store;
  readonly #log: Log;
  readonly #now: () => number;
  readonly #stop = new AbortController();
  /** By whose it is. One whose file is no use has no reader, and no other token takes its place. */
  readonly #tokens = new Map<string, { reader: Reader | null; problem: string | null }>();
  readonly #readers: Reader[];
  readonly #timer: ReturnType<typeof setInterval> | undefined;
  readonly #forget: () => void = () => {};
  readonly #mayMerge: (repo: string) => boolean;
  #looking: Promise<void> | null = null;
  /** The details that are being read, by item. */
  readonly #detailing = new Map<string, Promise<string | null>>();
  /** When the store would not take something. */
  #pausedUntil = 0;
  #failures = 0;

  constructor(options: {
    store: Store;
    tokens: GitHubToken[];
    /** For tests: where a stand-in for GitHub is. */
    api?: string | undefined;
    log: Log;
    now?: (() => Date) | undefined;
    /** Whether the person can merge what is in a repository, so that more of it matters. */
    mayMerge?: (repo: string) => boolean;
  }) {
    this.#store = options.store;
    this.#log = options.log;
    this.#mayMerge = options.mayMerge ?? (() => false);
    const { now } = options;
    this.#now = () => (now ? now().getTime() : Date.now());
    // The same token for two owners is one, and has one limit.
    const readers = new Map<string, Reader>();
    for (const { for: key, token, problem } of options.tokens) {
      let reader = token === null ? null : (readers.get(token) ?? null);
      if (token !== null && !reader) {
        const made: Reader = new Reader({
          token,
          isFor: (repo) => this.#isFor(made, repo),
          api: options.api,
          signal: this.#stop.signal,
          log: this.#log,
          now: this.#now,
        });
        reader = made;
        readers.set(token, made);
      }
      reader?.names.push(nameOfToken(key));
      this.#tokens.set(key, { reader, problem });
      if (problem) this.#log.warn({ token: nameOfToken(key) }, `github: ${problem}`);
    }
    this.#readers = [...readers.values()];
    if (this.#readers.length === 0) return;
    this.#store.references.loseWhere((repo) => this.#tokenOf(repo) === undefined);
    this.#timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.#timer.unref();
    this.#forget = this.#store.onChange(() => void this.look());
    void this.look();
  }

  /** The token of a repository: its own, or else its owner's, or else the default. */
  #tokenOf(repo: string) {
    const key = repo.toLowerCase();
    return (
      this.#tokens.get(key) ?? this.#tokens.get(key.split("/")[0] ?? "") ?? this.#tokens.get("*")
    );
  }

  #isFor(reader: Reader, repo: string | null): boolean {
    return repo === null
      ? [...this.#tokens.values()].every((token) => token.reader === reader) &&
          this.#tokens.has("*")
      : this.#tokenOf(repo)?.reader === reader;
  }

  state(): ReadingState {
    const tokens = [...this.#tokens].map(([key, { reader, problem }]) => ({
      of: nameOfToken(key),
      problem,
      reader,
    }));
    const isOne = tokens.length === 1 && this.#tokens.has("*");
    const say = (names: string[], problem: string | null) =>
      problem === null ? [] : [isOne ? problem : `${names.join(", ")}: ${problem}`];
    const problems = [
      ...tokens.flatMap(({ of, problem }) => say([of], problem)),
      ...this.#readers.flatMap(({ names, problem }) => say(names, problem)),
    ];
    return {
      reading: this.#readers.length > 0,
      problem: problems.join(" ") || null,
      checks: checksNote(this.#readers.flatMap(({ github }) => github.instead)),
      tokens: tokens.map(({ of, reader }) => {
        if (!reader) return { of, state: "unreadable" };
        if (reader.isAccepted === null) return { of, state: "unused" };
        return { of, state: reader.isAccepted ? "accepted" : "refused" };
      }),
    };
  }

  /** The person opened a thread. What ended or was not found there is asked for once more. */
  opened(thread: string): void {
    if (this.#readers.length === 0) return;
    this.#store.references.reopenIn(thread, new Date(this.#now() - 10 * MINUTE));
    void this.look();
  }

  /**
   * Reads one pull request now, because the person is about to merge it. Apart from what is due, and
   * again for a few seconds while GitHub works out whether it can be merged. Throws a GitHubRefusal.
   */
  async readNow(
    id: string,
    looks = WORKING_OUT_LOOKS,
  ): Promise<{ reference: Reference; commits: Commits | null }> {
    for (let look = 1; ; look++) {
      const kept = this.#store.references.kept(id);
      const reader = kept && this.#tokenOf(kept.repo)?.reader;
      if (!kept || !reader) {
        throw new GitHubRefusal("not_found", "The Desk has no token to read it with.");
      }
      if (reader.isPaused) {
        throw new GitHubRefusal("limit", reader.problem ?? "GitHub's limit is nearly used up.");
      }
      const { seen: before, ...item } = kept;
      const asked = this.#store.references.ask();
      const { facts, seen } = await reader.github.read(item, before, this.#mayMerge(item.repo));
      this.#keep(id, facts, before, seen, asked);
      const reference = this.#store.references.get(id);
      if (!reference) throw new GitHubRefusal("not_found", "It is not known any more.");
      if (reference.merge?.state !== "working_out" || look >= looks) {
        return { reference, commits: commitsIn(seen) };
      }
      await Bun.sleep(SECOND);
    }
  }

  /**
   * The pull requests from a branch, by the same tokens, limits and pauses as all else. Null when it
   * is not asked now: there is no token for the repository, or it is not its time.
   */
  async fromBranch(
    repo: string,
    branch: string,
    before: Seen,
  ): Promise<{ pulls: FromBranch[]; seen: Seen } | null> {
    // One request after another.
    await this.#looking;
    const reader = this.#tokenOf(repo)?.reader;
    if (!reader?.mayAsk()) return null;
    try {
      const found = await reader.github.fromBranch(repo, branch, before);
      reader.well();
      return found;
    } catch (error) {
      if (!(error instanceof GitHubRefusal)) throw error;
      if (this.#stop.signal.aborted) return null;
      if (error.kind !== "not_found") {
        reader.pause(error);
        return null;
      }
      reader.well();
      return { pulls: [], seen: {} };
    } finally {
      reader.spare();
    }
  }

  /**
   * All that is known of an item, for the person who asks for it. What was read a moment ago is used
   * again, and where GitHub cannot be asked, what is kept is still shown. Null: there is no such item.
   */
  async detail(id: string): Promise<DetailedReference | null> {
    const rows = this.#store.references;
    const kept = rows.detail(id);
    if (!kept) return null;
    const age = kept.read_at === null ? Infinity : this.#now() - Date.parse(kept.read_at);
    let problem: string | null = null;
    if (!kept.detail || age >= DETAIL_MS) {
      const reading = this.#detailing.get(id) ?? this.#readDetail(id);
      this.#detailing.set(id, reading);
      problem = await reading.finally(() => this.#detailing.delete(id));
    }
    const reference = rows.get(id);
    return reference && { reference, detail: rows.detail(id)?.detail ?? null, problem };
  }

  /** Returns why it could not be read, in words. It takes its share of the minute as every look does. */
  async #readDetail(id: string): Promise<string | null> {
    const repo = this.#store.references.get(id)?.repo ?? "";
    const reader = this.#tokenOf(repo)?.reader;
    if (reader && !reader.isPaused && !reader.mayAsk()) {
      return "The Desk has asked GitHub for a lot just now. Try again in a minute.";
    }
    try {
      await this.readNow(id, 1);
      reader?.spare();
      return null;
    } catch (error) {
      if (!(error instanceof GitHubRefusal)) throw error;
      // One that is paused already has said so, and is not paused for longer.
      if (error.kind !== "not_found" && reader && !reader.isPaused) reader.pause(error);
      return error.message;
    }
  }

  #keep(id: string, facts: Facts, before: Seen, seen: Seen, asked: number): void {
    const isSoon =
      isWorkingOut(before, seen) ||
      checksIn(seen).check_list.some(({ state }) => state === "running");
    this.#store.references.record(
      id,
      facts,
      seen,
      // Only what is open goes on. The rest waits for a mention or for its thread to be opened.
      (idle) => (isOpenReference(facts) ? pace(isSoon ? 0 : idle) : null),
      asked,
    );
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
    if (this.#readers.length === 0) return;
    while (!this.#stop.signal.aborted && this.#now() >= this.#pausedUntil) {
      try {
        const due = this.#store.references.due(
          new Date(this.#now()),
          (repo) => this.#tokenOf(repo)?.reader?.mayAsk() ?? false,
        );
        const reader = due && this.#tokenOf(due.repo)?.reader;
        if (!due || !reader) return;
        const { seen: before, ...item } = due;
        const asked = this.#store.references.ask();
        try {
          const asksPast = this.#mayMerge(item.repo);
          const { facts, seen } = await reader.github.read(item, before, asksPast);
          this.#keep(item.id, facts, before, seen, asked);
          reader.well();
        } catch (error) {
          if (!(error instanceof GitHubRefusal)) throw error;
          if (this.#stop.signal.aborted) return;
          if (error.kind === "not_found") {
            this.#store.references.lose(item.id, asked);
            reader.well();
          } else reader.pause(error);
        }
        reader.spare();
        this.#failures = 0;
      } catch (error) {
        // The store would not take it. It is the store's to say what is wrong with it.
        if (this.#stop.signal.aborted) return;
        this.#failures += 1;
        this.#pausedUntil = this.#now() + backOff(this.#failures);
        this.#log.warn({ err: error }, "how a reference stands was not kept");
      }
    }
  }
}
