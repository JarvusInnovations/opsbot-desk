import { readFileSync, statSync } from "node:fs";
import type { Looked, Merged, Reference, YourStep } from "./api.ts";
import type { Approvals } from "./approvals.ts";
import { type Config, isToken, type MergeToken } from "./config.ts";
import { plainLineFrom } from "./plain.ts";
import { itemAt, type Item } from "./references/address.ts";
import { nameOfToken, type ReferenceFollower } from "./references/follow.ts";
import { type Commits, GITHUB_API, GitHubRefusal } from "./references/github.ts";
import { inTheWay, mergeName } from "./references/in-the-way.ts";
import { KNOWN } from "./secrets.ts";
import { StoreError } from "./store/errors.ts";
import type { Store } from "./store/store.ts";

/*
 * Merges a pull request, when the person taps the button for it: on a step that leads to it, or on its
 * own card under a message. Nothing else in the server changes anything at GitHub, and only this file
 * opens a token that could. Both ways go through the same checks, in `#checkAndMerge`.
 */

/** A merge makes commits and may run hooks, so it takes longer than a read. */
const TIMEOUT_MS = 30_000;
const MINUTE = 60_000;
/** How many merges the person can ask for in any one minute. */
export const MERGES_PER_MINUTE = 10;

/** What the page sends with the tap. */
export interface MergeAsked {
  /** The commit the person was shown, and the branch they were told it goes into. */
  sha: string;
  base: string;
  /** What they were told speaks against it, when they said to merge all the same. */
  over?: string[];
}

/** The same on a step, with what goes along with its Done. */
export interface StepMergeAsked extends MergeAsked {
  words?: string;
  /** The text the bot asked for with a Done. */
  value?: string;
}

/** Where a merge is asked for, and what becomes of it there. */
interface Place<T> {
  /** For the log: which step, or which item whose own card it was. */
  from: { step: string } | { reference: string };
  item: Item;
  known: Reference | null;
  /** What the person said they saw there. */
  looked: Looked | null;
  /** `merge` is null when it had been merged already, and not by this tap. */
  done: (commit: string | null, merge: Omit<Merged, "commit"> | null) => T;
}

const STATUS = {
  merge_off: 409,
  no_pull_request: 409,
  not_mergeable: 409,
  /** The person did not say that they saw this. */
  not_looked: 409,
  head_moved: 409,
  base_moved: 409,
  checks_in_the_way: 409,
  already_merged: 409,
  too_many_merges: 429,
  /** GitHub said no. */
  merge_refused: 502,
  /** It could not be read how it stands, so nothing was asked. */
  not_read: 502,
  /** GitHub was asked, and it is not known what came of it. */
  merge_unclear: 502,
} as const;

/** Why nothing was merged, in words for the person. No token is in it, and nothing that was sent. */
export class MergeRefused extends Error {
  readonly status: number;
  constructor(
    readonly code: keyof typeof STATUS,
    message: string,
  ) {
    super(message);
    this.status = STATUS[code];
  }
}

/** The token for a repository: its own, or else its owner's. There is no default. */
const tokenFor = (tokens: MergeToken[], repo: string): MergeToken | undefined => {
  const key = repo.toLowerCase();
  const owner = key.split("/")[0];
  return tokens.find((one) => one.for === key) ?? tokens.find((one) => one.for === owner);
};

/** Whether there is a button at all. In development mode nobody is identified, so there is none. */
export const mayMergeIn =
  ({ auth, github }: Pick<Config, "auth" | "github">) =>
  (repo: string): boolean =>
    auth.kind === "proxy" && tokenFor(github.mergeTokens, repo) !== undefined;

const fileProblem = (file: string): string | null => {
  try {
    const about = statSync(file);
    if (!about.isFile()) return "It is not a file.";
    return about.mode & 0o077 ? "Others can open the file. Give it mode 600." : null;
  } catch (error) {
    return `The file cannot be found (${(error as NodeJS.ErrnoException).code}).`;
  }
};

/** For the health answer. The files are looked at and not opened. */
export interface MergingState {
  on: boolean;
  tokens: { of: string; problem: string | null }[];
}

const WHY_NOT: Record<Exclude<NonNullable<Reference["merge"]>["state"], "ready">, string> = {
  conflicts: "It has conflicts with the branch it goes into.",
  blocked: "The rules of the branch it goes into are not met yet.",
  behind: "Its branch has to be brought up to date first.",
  draft: "It is a draft.",
  working_out: "GitHub is still working out whether it can be merged. Try again in a moment.",
};

const STATES: Partial<Record<Reference["state"], string>> = {
  closed: "It was closed without merging.",
  unknown: "It cannot be read any more.",
};

interface Log {
  info: (line: object, message: string) => void;
  warn: (line: object, message: string) => void;
}

/** A name that GitHub sent could hold anything. */
const withoutTokens = (text: string) => text.replaceAll(KNOWN, "[token]");

const short = (sha: string) => sha.slice(0, 7);

/** What GitHub answered to a merge. `said` is its own message, when there was one. */
type Answer = { status: number; said: string; sha: string | null } | null;

export class Merges {
  readonly #config: Config;
  readonly #store: Store;
  readonly #references: ReferenceFollower;
  readonly #approvals: Approvals;
  readonly #api: string;
  readonly #log: Log;
  readonly #now: () => number;
  /** By step or by item. A second tap while the first is under way is the same one. */
  readonly #steps = new Map<string, Promise<YourStep>>();
  readonly #items = new Map<string, Promise<Reference>>();
  /** The last merge of each item, wherever it was asked for. The next one waits to see what came of it. */
  readonly #last = new Map<string, Promise<unknown>>();
  #asked: number[] = [];

  constructor(options: {
    config: Config;
    store: Store;
    references: ReferenceFollower;
    approvals: Approvals;
    api?: string | undefined;
    log: Log;
    now?: (() => Date) | undefined;
  }) {
    const { now } = options;
    this.#config = options.config;
    this.#store = options.store;
    this.#references = options.references;
    this.#approvals = options.approvals;
    this.#api = options.api ?? GITHUB_API;
    this.#log = options.log;
    this.#now = () => (now ? now().getTime() : Date.now());
  }

  state(): MergingState {
    const { auth, github } = this.#config;
    return {
      on: auth.kind === "proxy" && github.mergeTokens.length > 0,
      tokens: github.mergeTokens.map(({ for: key, file }) => ({
        of: nameOfToken(key),
        problem: fileProblem(file),
      })),
    };
  }

  /** A merge that was asked for is seen to its end, or nothing would say what came of it. */
  async close(): Promise<void> {
    await Promise.allSettled([...this.#steps.values(), ...this.#items.values()]);
  }

  #once<T>(running: Map<string, Promise<T>>, id: string, merge: () => Promise<T>): Promise<T> {
    const same = running.get(id);
    if (same) return same;
    const merging = merge().finally(() => running.delete(id));
    running.set(id, merging);
    return merging;
  }

  /** One merge of an item after another, so that two cards of it cannot both ask GitHub. */
  async #inTurn<T>(id: string, merge: () => Promise<T>): Promise<T> {
    const before = this.#last.get(id);
    const merging = (async () => {
      await before?.catch(() => {});
      return merge();
    })();
    this.#last.set(id, merging);
    try {
      return await merging;
    } finally {
      if (this.#last.get(id) === merging) this.#last.delete(id);
    }
  }

  /**
   * Merges the pull request of a step and marks the step as done. `onDone` tells the bot. A step that
   * is done already is returned as it is, so a tap too many changes nothing.
   */
  merge(
    id: string,
    by: string,
    asked: StepMergeAsked,
    onDone: (step: YourStep) => void,
  ): Promise<YourStep> {
    return this.#once(this.#steps, id, () => this.#mergeOfStep(id, by, asked, onDone));
  }

  /**
   * Merges a pull request that a message names, from its own card. It answers no step: one that leads
   * to the same pull request shows that it was merged, and stays the person's to answer.
   */
  mergeNamed(id: string, by: string, asked: MergeAsked): Promise<Reference> {
    return this.#once(this.#items, id, async () => {
      const { references } = this.#store;
      const now = () => {
        const known = references.get(id);
        if (!known) throw new StoreError("not_found", "There is no such reference.");
        return known;
      };
      const known = now();
      if (known.type !== "pr") {
        throw new MergeRefused("no_pull_request", "This is not a pull request.");
      }
      const from = { reference: id };
      const { repo, number, type } = known;
      const looked = references.lookedAt(id);
      const item = { repo, number, type };
      return this.#checkAndMerge(by, asked, { from, item, known, looked, done: now });
    });
  }

  async #mergeOfStep(
    id: string,
    by: string,
    { words, value, ...asked }: StepMergeAsked,
    onDone: (step: YourStep) => void,
  ): Promise<YourStep> {
    const store = this.#store;
    const step = store.step(id);
    const last = step.answers.at(-1);
    if (last?.answer === "done" && last.check?.ok !== false) return step;
    const answer = { answer: "done", words, value } as const;
    // All that could stop the answer is looked at first, so that no merge is left without one.
    store.checkMergedStep(id, answer);

    const item = itemAt(step.link ?? "");
    if (item?.type !== "pr") {
      throw new MergeRefused("no_pull_request", "This step does not lead to a pull request.");
    }
    const done = (commit: string | null, merge: Omit<Merged, "commit"> | null): YourStep => {
      const name = `${item.repo} pull request ${item.number}`;
      const as = commit ? ` as ${short(commit)}` : "";
      const line = merge ? `Merged ${name}${as}` : `${name} was merged already${as}`;
      try {
        const now = store.mergedStep(id, by, answer, {
          line,
          merge: merge && { ...merge, commit },
        });
        onDone(now);
        return now;
      } catch (error) {
        // The bot took the step back meanwhile, say. The pull request is merged all the same.
        if (error instanceof StoreError) return store.step(id);
        throw error;
      }
    };
    const known = store.references.find(item);
    const { looked } = step;
    return this.#checkAndMerge(by, asked, { from: { step: id }, item, known, looked, done });
  }

  /** All that a merge has to pass, and the merge. Whoever calls it has the person's own tap. */
  async #checkAndMerge<T>(by: string, asked: MergeAsked, place: Place<T>): Promise<T> {
    const { item, known, looked } = place;
    const notApart = this.#approvals.whyNotApart();
    if (notApart) throw new MergeRefused("merge_off", notApart);
    const source = tokenFor(this.#config.github.mergeTokens, item.repo);
    if (!source || !known || !mayMergeIn(this.#config)(item.repo)) {
      throw new MergeRefused("merge_off", "The Desk has no token to merge this with.");
    }
    // The tap is for what the person said they saw, which outlasts the page and is the same everywhere.
    if (looked?.head !== asked.sha || looked.base !== asked.base) {
      throw new MergeRefused(
        "not_looked",
        "The card shows something else than what you last looked at. Look at it, and then tap again.",
      );
    }
    this.#count();
    return this.#inTurn(known.id, () => this.#mergeNow(by, asked, place, { known, source }));
  }

  async #mergeNow<T>(
    by: string,
    { sha, base, over = [] }: MergeAsked,
    { from, item, done }: Place<T>,
    { known, source }: { known: Reference; source: MergeToken },
  ): Promise<T> {
    const isSame = (commits: Commits | null) => commits?.head === sha && commits.base === base;
    const finish: Place<T>["done"] = (commit, merge) => {
      // Every row of it, also where only one of them was read.
      this.#store.references.merged(known.id, commit);
      return done(commit, merge);
    };
    const before = await this.#read(known.id);
    if (before.reference.state === "merged") {
      // Also when the answer to an earlier tap was lost.
      if (isSame(before.commits)) return finish(before.commits?.merged_as ?? null, null);
      throw new MergeRefused(
        "already_merged",
        "It was merged already, with other commits or into another branch than you were shown.",
      );
    }
    const accepted = this.#mayMerge(before.reference, { head: sha, base }, over);
    const token = this.#open(source);
    const merge = {
      // As GitHub calls it, and not as the address on the card was written.
      repo: before.reference.merge?.repo ?? item.repo,
      number: item.number,
      head: sha,
      base,
      over: accepted.map(withoutTokens),
    };
    // Before it is asked as well, so that a server that ends in between has left a trace.
    const facts = { ...from, by, ...merge };
    this.#log.info(facts, "github: the person asked for a merge");

    const reply = await this.#ask(item, sha, token);
    if (reply?.status === 200) {
      // At once, so that every card says so. What GitHub says next only adds to it.
      this.#store.references.merged(known.id, reply.sha);
      // GitHub cannot be told the branch, so it is asked which one it was.
      const now = await this.#references.readNow(known.id, 1).catch(() => null);
      const into = now?.commits?.base || base;
      this.#log.info({ ...facts, base: into, commit: reply.sha }, "github: merged");
      return finish(reply.sha, {
        ...merge,
        base: into,
        over: into === base ? merge.over : [...merge.over, `It was to go into ${base}`],
      });
    }
    this.#log.warn({ ...facts, status: reply?.status ?? null }, "github: no merge was confirmed");
    // Whatever it said, how it stands now is what counts, and what the card shows.
    const after = await this.#read(known.id).catch((error: unknown) => {
      if (error instanceof MergeRefused) return null;
      throw error;
    });
    if (after?.reference.state === "merged" && isSame(after.commits)) {
      const commit = after.commits?.merged_as ?? null;
      const isOurs = reply === null || reply.status >= 500;
      if (isOurs) this.#log.info({ ...facts, commit }, "github: merged, as a later look said");
      return finish(commit, isOurs ? merge : null);
    }
    throw this.#refusal(reply);
  }

  /** So that nothing that runs away, on the page or before it, merges one after another. */
  #count(): void {
    const now = this.#now();
    this.#asked = this.#asked.filter((at) => at > now - MINUTE);
    if (this.#asked.length >= MERGES_PER_MINUTE) {
      throw new MergeRefused(
        "too_many_merges",
        `That was ${MERGES_PER_MINUTE} merges in a minute. Wait a moment, and try again.`,
      );
    }
    this.#asked.push(now);
  }

  async #read(id: string): ReturnType<ReferenceFollower["readNow"]> {
    try {
      return await this.#references.readNow(id);
    } catch (error) {
      if (!(error instanceof GitHubRefusal)) throw error;
      throw new MergeRefused("not_read", `It could not be read how it stands. ${error.message}`);
    }
  }

  /**
   * Throws when the pull request is not what the person was shown, or cannot be merged. Returns what
   * speaks against it, all of which they were told.
   */
  #mayMerge(reference: Reference, { head, base }: Looked, over: string[]): string[] {
    const { merge, state } = reference;
    if (!merge) {
      throw new MergeRefused("not_mergeable", STATES[state] ?? "It cannot be merged now.");
    }
    if (merge.base !== base) {
      throw new MergeRefused(
        "base_moved",
        `It now goes into ${merge.base}, and not into ${base}. Look at it, and then tap again.`,
      );
    }
    if (merge.head !== head) {
      throw new MergeRefused(
        "head_moved",
        "It has new commits since you looked. Look at them, and then tap again.",
      );
    }
    if (merge.state !== "ready") throw new MergeRefused("not_mergeable", WHY_NOT[merge.state]);
    const against = inTheWay(reference);
    const news = against.filter((line) => !over.includes(line));
    if (news.length > 0) {
      const name = mergeName(merge);
      throw new MergeRefused(
        "checks_in_the_way",
        `Look at this before you merge ${name}: ${news.join("; ")}.`,
      );
    }
    return against;
  }

  /** The token, read for this one merge and kept nowhere. */
  #open({ for: key, file }: MergeToken): string {
    const refuse = (why: string) =>
      new MergeRefused("merge_off", `The token to merge with for ${key} is of no use. ${why}`);
    const problem = fileProblem(file);
    if (problem) throw refuse(problem);
    let token: string;
    try {
      token = readFileSync(file, "utf8").trim();
    } catch (error) {
      throw refuse(`The file cannot be read (${(error as NodeJS.ErrnoException).code}).`);
    }
    if (!isToken(token)) throw refuse("The file must hold one token and nothing else.");
    if (this.#config.github.tokens.some((other) => other.token === token)) {
      throw refuse("It is the token that the Desk reads with. Make one of its own.");
    }
    return token;
  }

  /** Asks GitHub once. Null: no answer came, so it may have been merged or not. */
  async #ask({ repo, number }: Item, sha: string, token: string): Promise<Answer> {
    let reply: Response;
    try {
      reply = await fetch(`${this.#api}/repos/${repo}/pulls/${number}/merge`, {
        method: "PUT",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "user-agent": "opsbot-desk",
          "x-github-api-version": "2022-11-28",
        },
        // A merge commit, always. The branch stays: what becomes of it is the repository's to say.
        body: JSON.stringify({ sha, merge_method: "merge" }),
        // The token goes to this address and to no other.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return null;
    }
    const body = (await reply.json().catch(() => null)) as {
      message?: unknown;
      sha?: unknown;
    } | null;
    const said = typeof body?.message === "string" ? body.message : "";
    const made = typeof body?.sha === "string" && /^[0-9a-f]{40,64}$/.test(body.sha);
    return {
      status: reply.status,
      said: plainLineFrom(withoutTokens(said.replaceAll(token, "[token]")), 300),
      sha: made ? (body?.sha as string) : null,
    };
  }

  #refusal(reply: Answer): MergeRefused {
    if (!reply || reply.status >= 500) {
      return new MergeRefused(
        "merge_unclear",
        "GitHub did not say whether it was merged. Look at it there before you tap again.",
      );
    }
    const { status, said } = reply;
    const quote = said ? ` GitHub says: ${said}` : ` GitHub answered ${status}.`;
    const why =
      status === 401
        ? "GitHub does not take the token to merge with. It may have ended."
        : status === 403
          ? "GitHub does not allow it. The token needs Contents: read and write for this repository."
          : status === 404
            ? "GitHub does not show this pull request to the token to merge with."
            : status === 405
              ? "GitHub cannot merge it as it is."
              : status === 409
                ? "It changed while you tapped. Look at it, and then tap again."
                : status >= 300 && status < 400
                  ? "The repository has moved, so this has to be merged at GitHub."
                  : "GitHub did not merge it.";
    return new MergeRefused("merge_refused", why + quote);
  }
}
