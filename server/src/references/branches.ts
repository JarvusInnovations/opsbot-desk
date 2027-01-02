import type { Store } from "../store/store.ts";
import type { LookedFor } from "../store/work-references.ts";
import { type ReferenceFollower, pace } from "./follow.ts";
import type { FromBranch, Seen } from "./github.ts";

/*
 * Finds the pull request a worker opened from its branch, so that it is on the worker's card without
 * anyone naming it. It asks as often as the Desk asks for what is open, and stops once it found one.
 */

const LOOK_EVERY_MS = 1000;
/** How long nothing is looked at once the store would not do something. */
const PAUSE_MS = 60_000;
/** How long after the end of a worker its pull request is still looked for. */
export const AFTER_MS = 30 * 60_000;

/** The one that is open, or else the one that was merged last since the worker began. */
function pullOf(pulls: FromBranch[], began: string): FromBranch | undefined {
  // Two forms of a time, so they are compared as times.
  const merged = pulls
    .flatMap((pull) => (pull.merged_at ? [{ pull, at: Date.parse(pull.merged_at) }] : []))
    .filter(({ at }) => at >= Date.parse(began))
    .toSorted((a, b) => b.at - a.at);
  return pulls.find(({ state }) => state === "open") ?? merged[0]?.pull;
}

export class BranchFollower {
  readonly #store: Store;
  readonly #references: ReferenceFollower;
  readonly #now: () => number;
  readonly #onError: (error: unknown) => void;
  readonly #timer: ReturnType<typeof setInterval>;
  /** When each was looked at last, and what GitHub answered then. */
  readonly #looked = new Map<string, { at: number; seen: Seen }>();
  #looking: Promise<void> | null = null;
  #stopped = false;
  #pausedUntil = 0;

  constructor(options: {
    store: Store;
    references: ReferenceFollower;
    now?: (() => Date) | undefined;
    onError: (error: unknown) => void;
  }) {
    this.#store = options.store;
    this.#references = options.references;
    const { now } = options;
    this.#now = () => (now ? now().getTime() : Date.now());
    this.#onError = options.onError;
    this.#timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
    this.#timer.unref();
  }

  /** Looks at every branch whose turn it is. Never throws. */
  look(): Promise<void> {
    if (this.#now() < this.#pausedUntil) return Promise.resolve();
    this.#looking ??= this.#look()
      .catch((error: unknown) => {
        this.#pausedUntil = this.#now() + PAUSE_MS;
        this.#onError(error);
      })
      .finally(() => {
        this.#looking = null;
      });
    return this.#looking;
  }

  /** Asks for nothing new. */
  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#timer);
  }

  /** Waits for what was asked last. The reader of GitHub gives that up when it closes. */
  async close(): Promise<void> {
    await this.stop();
    await this.#looking;
  }

  /** At its end a worker is looked at once more right away, because that is when it has one. */
  #isDue({ branch_at: since, ended_at: ended }: LookedFor, last: number | undefined): boolean {
    if (last === undefined) return true;
    const end = ended ? Date.parse(ended) : 0;
    const from = Math.max(Date.parse(since), end);
    return last < end || this.#now() >= last + pace(this.#now() - from);
  }

  async #look(): Promise<void> {
    const works = this.#store.branchesOfWork(new Date(this.#now() - AFTER_MS));
    const keyed = works.map((work) => ({ work, key: `${work.id} ${work.repo} ${work.branch}` }));
    const keys = new Set(keyed.map(({ key }) => key));
    for (const key of this.#looked.keys()) if (!keys.has(key)) this.#looked.delete(key);
    for (const { work, key } of keyed) {
      if (this.#stopped) return;
      const last = this.#looked.get(key);
      if (!this.#isDue(work, last?.at)) continue;
      const at = this.#now();
      const found = await this.#references.fromBranch(work.repo, work.branch, last?.seen ?? {});
      if (!found) continue;
      this.#looked.set(key, { at, seen: found.seen });
      const pull = pullOf(found.pulls, work.started_at);
      if (pull) {
        this.#store.foundByBranch(work, { repo: work.repo, number: pull.number, type: "pr" });
      }
    }
  }
}
