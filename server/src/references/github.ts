import { createHash } from "node:crypto";
import {
  CHECK_STATES,
  type Mergeable,
  type Reference,
  type ReferenceCheck,
  type ReferenceDetail,
} from "../api.ts";
import { plainLineFrom } from "../plain.ts";
import { type Item, keyOf } from "./address.ts";

/*
 * Reads how one pull request or issue stands from GitHub's REST API. It only reads, one request
 * after another, and each request names the version it has, so an item that did not change costs
 * nothing of the limit. The token goes into one header and into nothing else.
 */

export const GITHUB_API = "https://api.github.com";
const TIMEOUT_MS = 10_000;
/**
 * The most one item takes: itself, its check runs, its workflow runs, its statuses, its reviews, and
 * three to learn whether its repository ever had a check.
 */
export const MOST_REQUESTS = 8;
const HOUR = 3_600_000;
/** How long workflow runs stand in for check runs before those are tried again. */
const TRY_CHECK_RUNS_MS = 24 * HOUR;
/** The same when neither can be read. Sooner, because the person may have changed the token. */
const TRY_BOTH_MS = HOUR;
const MOST_CHECKS = 30;
/** How much is kept of a description, which GitHub lets be 65,536 characters long. */
export const LONGEST_BODY = 20_000;
const MOST_LABELS = 20;

/** What GitHub says of an item. */
export type Facts = Pick<Reference, "type" | "state" | "title" | "checks" | "review" | "opened_at">;

/**
 * What each address answered last, cut down to what is used, with the version it was. `by` is the
 * mark of the token it was asked with: what one token was told is never used with another.
 */
export type Seen = Record<string, { url: string; etag: string; by?: string; value: unknown }>;

/** Why nothing came back. None of these holds the token, or anything GitHub wrote. */
export class GitHubRefusal extends Error {
  constructor(
    readonly kind:
      /** It is not there, or not for this token. */
      | "not_found"
      /** The token is not taken. */
      | "token"
      /** Too many requests. `until` says when to go on, if GitHub did. */
      | "limit"
      /** GitHub did not answer, or not in a way that can be read. */
      | "trouble",
    message: string,
    readonly until: number | null = null,
    /** What GitHub answered, when that is the reason. */
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

/** What a pull request and an issue have in common, besides their title and their state. */
interface Described {
  body?: string | null;
  user?: { login: string } | null;
  updated_at?: string;
  labels?: (string | { name?: string })[];
}
interface Pull extends Described {
  title: string;
  state: "open" | "closed";
  draft?: boolean;
  merged?: boolean;
  /** Null while GitHub works it out, which a request makes it do. Left out of what has ended. */
  mergeable?: boolean | null;
  /** More on the same. `blocked` and `behind` are the rules of the branch, `unstable` a check. */
  mergeable_state?: string;
  merge_commit_sha?: string | null;
  created_at: string;
  number?: number;
  head: { sha: string; ref?: string; repo?: { full_name: string } | null };
  changed_files?: number;
  additions?: number;
  deletions?: number;
  base?: { ref: string; sha: string; repo: { full_name: string } };
  requested_reviewers?: unknown[];
  requested_teams?: unknown[];
}
/** A pull request as it is in a list. */
interface Listed {
  number: number;
  state: "open" | "closed";
  merged_at: string | null;
  head: { ref: string; repo: { full_name: string } | null };
  base: { repo: { full_name: string } };
}
/** One that came from a branch. */
export type FromBranch = Pick<Listed, "number" | "state" | "merged_at">;
interface Issue extends Described {
  title: string;
  state: "open" | "closed";
  state_reason?: string | null;
  created_at: string;
  pull_request?: unknown;
}
interface Runs {
  total_count: number;
  check_runs: {
    name: string;
    status: string;
    conclusion: string | null;
    html_url?: string | null;
    details_url?: string | null;
  }[];
}
interface WorkflowRun {
  name?: string | null;
  workflow_id: number;
  event: string;
  status: string | null;
  conclusion: string | null;
  run_attempt?: number;
  created_at: string;
  /** Of its latest attempt. */
  run_started_at?: string;
  html_url: string;
}
interface WorkflowRuns {
  total_count: number;
  workflow_runs: WorkflowRun[];
}
interface Statuses {
  total_count: number;
  state: string;
  statuses: { context: string; state: string; target_url?: string | null }[];
}
type Reviews = { user: { id: number } | null; state: string }[];

type Checks = Reference["checks"];
/** `none`: there are none. `unclear`: what was read is not all there is. */
type Part = NonNullable<Checks> | "none" | "unclear";

/** What one address said of the checks: a word for all of them, and each. */
interface Checked {
  part: Part;
  /** The most pressing first, and no more than are kept. */
  list: ReferenceCheck[];
  count: number;
}
const NOT_READ: Checked = { part: "unclear", list: [], count: 0 };

type CheckState = ReferenceCheck["state"];
const ENDED: Record<string, CheckState> = {
  success: "passed",
  neutral: "skipped",
  skipped: "skipped",
  cancelled: "cancelled",
};

/** Every other way to end is a failure, also one that GitHub does not have yet. */
const stateOf = (status: string | null, conclusion: string | null): CheckState => {
  if (status === "completed") return ENDED[conclusion ?? ""] ?? "failed";
  return status === "in_progress" ? "running" : "queued";
};

/** A run that ends so has not begun: someone has to allow it first, as with one from a fork. */
const stateOfWorkflow = ({ status, conclusion }: WorkflowRun): CheckState =>
  status === "completed" && conclusion === "action_required"
    ? "queued"
    : stateOf(status, conclusion);

const byPress = (a: ReferenceCheck, b: ReferenceCheck) =>
  CHECK_STATES.indexOf(a.state) - CHECK_STATES.indexOf(b.state);

const addressOf = (url: string | null | undefined): string | null =>
  url && url.length <= 1000 && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null;

const checked = (part: Part, list: ReferenceCheck[], count: number): Checked => ({
  part,
  list: list
    .toSorted(byPress)
    .slice(0, MOST_CHECKS)
    .map(({ name, state, url }) => ({
      name: plainLineFrom(name, 100) || "Without a name",
      state,
      url: addressOf(url),
    })),
  count,
});

/** The worst of them. Null when nothing is wrong and nothing is awaited. */
function worstOf(list: ReferenceCheck[]): "failing" | "pending" | null {
  const has = (...states: CheckState[]) => list.some(({ state }) => states.includes(state));
  if (has("failed", "cancelled")) return "failing";
  return has("running", "queued") ? "pending" : null;
}

export function checksOf({ total_count: count, check_runs: runs }: Runs): Checked {
  const list = runs.map((run) => ({
    name: run.name,
    state: stateOf(run.status, run.conclusion),
    url: run.html_url ?? run.details_url ?? null,
  }));
  const rest = count > list.length ? "unclear" : count ? "passing" : "none";
  return checked(worstOf(list) ?? rest, list, count);
}

const begun = (run: WorkflowRun) => Date.parse(run.run_started_at ?? run.created_at);

/**
 * The same from the workflow runs of a commit, for a token that may not read its check runs. Only
 * the latest run of a workflow counts. One that runs for a push and for the pull request has a run
 * for each, and both count, as both have check runs.
 */
export function workflowsOf({ total_count: count, workflow_runs: runs }: WorkflowRuns): Checked {
  const latest = new Map<string, WorkflowRun>();
  for (const run of runs) {
    const key = `${run.workflow_id} ${run.event}`;
    const other = latest.get(key);
    const later = other
      ? begun(run) - begun(other) || (run.run_attempt ?? 1) - (other.run_attempt ?? 1)
      : 1;
    if (later > 0) latest.set(key, run);
  }
  const all = [...latest.values()];
  const list = all.map((run) => {
    const name = run.name ?? "";
    const isTwice = all.filter((other) => other.name === run.name).length > 1;
    return {
      name: isTwice ? `${name} (${run.event})` : name,
      state: stateOfWorkflow(run),
      url: run.html_url,
    };
  });
  const isPassing = list.some(({ state }) => state === "passed");
  const rest = count > runs.length ? "unclear" : isPassing ? "passing" : "none";
  return checked(worstOf(list) ?? rest, list, list.length);
}

const STATUS_STATES: Record<string, CheckState> = { success: "passed", pending: "running" };

export function statusOf({ total_count: count, state, statuses }: Statuses): Checked {
  const list = statuses.map((status) => ({
    name: status.context,
    state: STATUS_STATES[status.state] ?? "failed",
    url: status.target_url ?? null,
  }));
  const word = state === "success" ? "passing" : state === "pending" ? "pending" : "failing";
  return checked(count ? word : "none", list, count);
}

/** The checks of an item, from what its addresses answered last. */
export function checksIn(seen: Seen): Pick<Reference, "check_list" | "check_count"> {
  const found = Object.values(seen).flatMap(({ value }) =>
    value && typeof value === "object" && "list" in value ? [value as Checked] : [],
  );
  return {
    check_list: found
      .flatMap(({ list }) => list)
      .toSorted(byPress)
      .slice(0, MOST_CHECKS),
    check_count: found.reduce((sum, { count }) => sum + count, 0),
  };
}

/** Whether a pull request has conflicts, from the same answers. Null when GitHub did not know yet. */
function conflictsIn(seen: Seen): boolean | null | undefined {
  for (const { value } of Object.values(seen)) {
    if (value && typeof value === "object" && "conflicts" in value) {
      return value.conflicts as boolean | null;
    }
  }
  return undefined;
}

/** What a pull request itself says of a merge. */
interface Merging {
  head: string;
  base: string;
  repo: string;
  number: number;
  /** Null once it has ended. */
  state: Mergeable["state"] | null;
  /** GitHub says that it can be merged and that a check has not passed. */
  unstable: boolean;
  /** The commit that merged it. */
  merged_as: string | null;
}

function mergingOf(pull: Pull): Merging {
  const { mergeable, mergeable_state: word, head } = pull;
  const state = pullState(pull);
  const open = (): Mergeable["state"] => {
    if (state === "draft") return "draft";
    if (mergeable == null || word === "unknown") return "working_out";
    if (!mergeable || word === "dirty") return "conflicts";
    return word === "blocked" || word === "behind" ? word : "ready";
  };
  return {
    head: head.sha,
    base: plainLineFrom(pull.base?.ref ?? "", 300),
    repo: plainLineFrom(pull.base?.repo.full_name ?? "", 200),
    number: pull.number ?? 0,
    state: isOpenPull(state) ? open() : null,
    unstable: word === "unstable",
    merged_as: state === "merged" ? (pull.merge_commit_sha ?? null) : null,
  };
}

function detailOf({ body, user, updated_at, labels }: Described, pull?: Pull): ReferenceDetail {
  const text = (body ?? "").replaceAll("\r\n", "\n").toWellFormed();
  const { head, base } = pull ?? {};
  const from = plainLineFrom(head?.ref ?? "", 300);
  const fork = head?.repo?.full_name;
  const isApart = fork !== undefined && fork !== base?.repo.full_name;
  return {
    author: plainLineFrom(user?.login ?? "", 100) || null,
    from: (isApart && from ? `${plainLineFrom(fork, 200)}:${from}` : from) || null,
    into: plainLineFrom(base?.ref ?? "", 300) || null,
    updated_at: updated_at ?? null,
    labels: (labels ?? [])
      .map((label) => plainLineFrom(typeof label === "string" ? label : (label.name ?? ""), 60))
      .filter(Boolean)
      .slice(0, MOST_LABELS),
    body: text.slice(0, LONGEST_BODY).toWellFormed(),
    is_cut: text.length > LONGEST_BODY,
    changes:
      pull?.changed_files === undefined
        ? null
        : {
            files: pull.changed_files,
            added: pull.additions ?? 0,
            removed: pull.deletions ?? 0,
          },
  };
}

/** The same, from what the item's own address answered last. Null when that was not kept. */
export function detailIn(seen: Seen): ReferenceDetail | null {
  for (const { value } of Object.values(seen)) {
    if (value && typeof value === "object" && "detail" in value) {
      return value.detail as ReferenceDetail;
    }
  }
  return null;
}

/** How many places are asked whether a repository ever had a check. */
const PAST_ASKED = 3;

const mergingIn = (seen: Seen): Merging | undefined =>
  Object.values(seen).flatMap(({ value }) =>
    value && typeof value === "object" && "merging" in value ? [value.merging as Merging] : [],
  )[0];

/** What a pull request that was read would merge or has merged, and as what. */
export type Commits = Pick<Merging, "head" | "base" | "merged_as">;
export const commitsIn = (seen: Seen): Commits | null => mergingIn(seen) ?? null;

const REVIEWS_AT = "/reviews?per_page=100";

/** Whether an open pull request can be merged as it is. Null for any other item. */
function mergeIn(seen: Seen): Mergeable | null {
  const { head, base, repo, number, state, unstable } = mergingIn(seen) ?? {};
  if (!head || !base || !repo || !number || !state) return null;
  const values = Object.values(seen).map(({ value }) => value);
  const checks = values.flatMap((value) =>
    value && typeof value === "object" && "part" in value ? [value as Checked] : [],
  );
  const parts = checks.map(({ part }) => part);
  const isWhole = parts.length === 2 && !parts.includes("unclear");
  const isSeen = parts.includes("failing") || parts.includes("pending");
  const past = values.flatMap((value) =>
    value && typeof value === "object" && "past" in value ? [value.past] : [],
  );
  // Only when all three said so is it known that there never was one.
  const isWithout = past.length === PAST_ASKED && !past.includes(true);
  const reviews = Object.entries(seen).find(([path]) => path.endsWith(REVIEWS_AT))?.[1].value;
  return {
    repo,
    number,
    head,
    base,
    state,
    unseen: !isWhole || (unstable === true && !isSeen),
    reviews_unseen: reviews === undefined || reviews === "unclear",
    unchecked: isWhole && checks.every(({ count }) => count === 0) && !isWithout,
  };
}

/** Which pull request it is by GitHub's own name for the repository, whatever address named it. */
export const placeIn = (seen: Seen): string | null => {
  const { repo, number } = mergingIn(seen) ?? {};
  return repo && number ? keyOf({ repo, number }) : null;
};

/**
 * What is left of the answers once the pull request is merged, as GitHub's answer to the merge says
 * it. It has no version, so the next look reads it in full.
 */
export const mergedFrom = (seen: Seen, commit: string | null): Seen =>
  Object.fromEntries(
    Object.entries(seen).flatMap(([path, one]) => {
      const value = one.value as { merging?: Merging } | null;
      if (!value || typeof value !== "object" || !value.merging) return [];
      const merging = { ...value.merging, state: null, unstable: false, merged_as: commit };
      return [[path, { ...one, etag: "", value: { ...value, conflicts: false, merging } }]];
    }),
  );

/** All of an item that is kept only with the answers it came in. */
export const partsIn = (
  seen: Seen,
): Pick<Reference, "check_list" | "check_count" | "conflicts" | "merge"> => ({
  ...checksIn(seen),
  conflicts: conflictsIn(seen) ?? false,
  merge: mergeIn(seen),
});

const isOpenQuestion = (seen: Seen): boolean =>
  conflictsIn(seen) === null || mergingIn(seen)?.state === "working_out";

/** GitHub has just begun to work out whether it can be merged, so the next look soon is worth it. */
export const isWorkingOut = (before: Seen, seen: Seen): boolean =>
  isOpenQuestion(seen) && !isOpenQuestion(before);

/** One word for both. It says passing only when all of both could be read. */
export function together(parts: Part[]): Checks {
  for (const worst of ["failing", "pending"] as const) if (parts.includes(worst)) return worst;
  return parts.includes("unclear") || !parts.includes("passing") ? null : "passing";
}

/** The latest word of each reviewer. A comment takes nothing back. */
export function reviewOf(reviews: Reviews): "approved" | "changes_requested" | null {
  const latest = new Map<number, string>();
  for (const { user, state } of reviews) {
    if (user && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(state)) {
      latest.set(user.id, state);
    }
  }
  const words = [...latest.values()];
  if (words.includes("CHANGES_REQUESTED")) return "changes_requested";
  return words.includes("APPROVED") ? "approved" : null;
}

const isOpenPull = (state: Facts["state"]) => state === "open" || state === "draft";

const pullState = ({ state, merged, draft }: Pull): Facts["state"] => {
  if (merged) return "merged";
  if (state === "closed") return "closed";
  return draft ? "draft" : "open";
};

const issueState = ({ state, state_reason: reason }: Issue): Facts["state"] => {
  if (state === "open") return "open";
  return reason === "not_planned" || reason === "duplicate" ? "not_planned" : "done";
};

const titleOf = (title: string) => title.replaceAll(/\s+/g, " ").trim().slice(0, 300);

type Instead = "workflow runs" | "nothing";

/** What is not as it should be with the checks, in one sentence that names no repository. */
export function checksNote(instead: Instead[]): string | null {
  const isInstead = instead.includes("workflow runs");
  if (instead.includes("nothing")) {
    return isInstead
      ? "The token cannot read check runs everywhere: some checks come from workflow runs, and in other repositories none can be read."
      : "In some repositories the token can read neither check runs nor workflow runs, so checks are not shown there.";
  }
  return isInstead
    ? "Where the token cannot read check runs, checks come from workflow runs."
    : null;
}

export interface Limit {
  limit: number;
  remaining: number;
  /** In milliseconds. */
  reset: number;
}

export class GitHub {
  readonly #token: string;
  /** Tells this token from another, and nothing of it can be found from this. */
  readonly #mark: string;
  readonly #isFor: (repo: string | null) => boolean;
  readonly #api: string;
  readonly #signal: AbortSignal;
  readonly #onRequest: () => void;
  readonly #now: () => number;
  /** The repositories whose check runs were refused, what is read instead, and until when. */
  readonly #instead = new Map<string, { way: Instead; until: number }>();
  /** How much of the limit is left, as the latest answer said. */
  limit: Limit | null = null;

  constructor(options: {
    token: string;
    /** Whether this is the token for a repository, or for every one there is when that is null. */
    isFor: (repo: string | null) => boolean;
    api?: string | undefined;
    signal: AbortSignal;
    now: () => number;
    onRequest: () => void;
  }) {
    this.#token = options.token;
    // The number goes up when more is kept of an answer, so what is open is read in full once more.
    this.#mark = createHash("sha256").update(`desk 5 ${options.token}`).digest("hex").slice(0, 16);
    this.#isFor = options.isFor;
    this.#api = options.api ?? GITHUB_API;
    this.#signal = options.signal;
    this.#now = options.now;
    this.#onRequest = options.onRequest;
  }

  async #fetch(url: string, etag: string | undefined): Promise<Response> {
    this.#onRequest();
    let reply: Response;
    try {
      reply = await fetch(url, {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${this.#token}`,
          "user-agent": "opsbot-desk",
          "x-github-api-version": "2022-11-28",
          ...(etag ? { "if-none-match": etag } : {}),
        },
        redirect: "manual",
        signal: AbortSignal.any([this.#signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
    } catch {
      throw new GitHubRefusal("trouble", "GitHub did not answer.");
    }
    const number = (name: string) => Number(reply.headers.get(name) ?? Number.NaN);
    const [limit, remaining, reset] = ["limit", "remaining", "reset"].map((name) =>
      number(`x-ratelimit-${name}`),
    ) as [number, number, number];
    if (limit >= 0 && remaining >= 0 && reset > 0) {
      this.limit = { limit, remaining, reset: reset * 1000 };
    }
    return reply;
  }

  async #refusal(reply: Response): Promise<GitHubRefusal> {
    const { status } = reply;
    if (status === 401) return new GitHubRefusal("token", "GitHub does not take the token.");
    if (status === 403 || status === 429) {
      const after = Number(reply.headers.get("retry-after") ?? Number.NaN);
      const words = await reply.text().catch(() => "");
      if (after > 0) {
        return new GitHubRefusal("limit", "GitHub said to wait.", this.#now() + after * 1000);
      }
      if (reply.headers.get("x-ratelimit-remaining") === "0" && this.limit) {
        return new GitHubRefusal("limit", "GitHub's limit is used up.", this.limit.reset);
      }
      if (status === 429 || /rate limit/i.test(words)) {
        return new GitHubRefusal("limit", "GitHub said to wait.");
      }
    }
    return status < 500
      ? new GitHubRefusal("not_found", `GitHub answered ${status}.`, null, status)
      : new GitHubRefusal("trouble", `GitHub answered ${status}.`);
  }

  /**
   * Whether this token may be sent to an address: at GitHub, and for a repository that it is for. An
   * address that has only the repository's number does not say whose it is.
   */
  #mayAsk(url: string): boolean {
    const { origin, pathname } = new URL(url);
    if (origin !== new URL(this.#api).origin) return false;
    return this.#isFor(/^\/repos\/([^/]+\/[^/]+)\//.exec(pathname)?.[1] ?? null);
  }

  /** One answer, cut down by `take`. One that did not change is the one from before. */
  async #get<B, T>(path: string, before: Seen, next: Seen, take: (body: B, all: boolean) => T) {
    const last = before[path];
    const known = last?.by === this.#mark && this.#mayAsk(last.url) ? last : undefined;
    let url = known?.url ?? this.#api + path;
    for (let moves = 0; moves < 3; moves++) {
      const reply = await this.#fetch(url, known?.etag);
      if (reply.status === 304 && known) {
        next[path] = known;
        return known.value as T;
      }
      if ([301, 302, 307, 308].includes(reply.status)) {
        // A repository that was renamed, or that has another owner now.
        const to = reply.headers.get("location") ?? "";
        if (!URL.canParse(to, url) || !this.#mayAsk(new URL(to, url).href)) break;
        url = new URL(to, url).href;
        continue;
      }
      if (!reply.ok) throw await this.#refusal(reply);
      let value: T;
      try {
        const all = !/rel="next"/.test(reply.headers.get("link") ?? "");
        value = take((await reply.json()) as B, all);
      } catch {
        throw new GitHubRefusal("trouble", "GitHub's answer could not be read.");
      }
      next[path] = { url, etag: reply.headers.get("etag") ?? "", by: this.#mark, value };
      return value;
    }
    throw new GitHubRefusal("not_found", "GitHub led elsewhere.");
  }

  /** A part of an item that this token may not be allowed to read, without the item being lost. */
  async #part<T>(reading: Promise<T>, otherwise: T): Promise<T> {
    try {
      return await reading;
    } catch (error) {
      if (error instanceof GitHubRefusal && error.kind === "not_found") return otherwise;
      throw error;
    }
  }

  /** Null when this token may not read it. */
  async #ifAllowed<T>(reading: Promise<T>): Promise<T | null> {
    try {
      return await reading;
    } catch (error) {
      if (error instanceof GitHubRefusal && (error.status === 403 || error.status === 404)) {
        return null;
      }
      throw error;
    }
  }

  /**
   * The check runs of a commit, or its workflow runs where those are refused: a fine-grained token
   * cannot be allowed to read check runs of a private repository. What works is kept for each
   * repository, so that not every look costs a request that is refused.
   */
  async #checks(repo: string, sha: string, before: Seen, next: Seen): Promise<Checked> {
    const at = `/repos/${repo}`;
    const key = repo.toLowerCase();
    const known = this.#instead.get(key);
    const isKnown = known !== undefined && this.#now() < known.until;
    if (!isKnown) {
      const path = `${at}/commits/${sha}/check-runs?per_page=100`;
      const runs = await this.#ifAllowed(this.#get(path, before, next, checksOf));
      if (runs) {
        this.#instead.delete(key);
        return runs;
      }
    } else if (known.way === "nothing") return NOT_READ;
    const path = `${at}/actions/runs?head_sha=${sha}&per_page=100`;
    const runs = await this.#ifAllowed(this.#get(path, before, next, workflowsOf));
    if (!runs) this.#instead.set(key, { way: "nothing", until: this.#now() + TRY_BOTH_MS });
    else if (!isKnown) {
      this.#instead.set(key, { way: "workflow runs", until: this.#now() + TRY_CHECK_RUNS_MS });
    }
    return runs ?? NOT_READ;
  }

  /** What stands in for check runs now, for each repository where they were refused. */
  get instead(): Instead[] {
    // One that was not asked for again when it was time has nothing open any more.
    return [...this.#instead.values()]
      .filter(({ until }) => this.#now() < until + HOUR)
      .map(({ way }) => way);
  }

  /**
   * Asks whether a repository ever had a check, when a commit has none: whether a workflow ever ran
   * there, and whether the commit it is based on has a check run or a status. It stops at the first yes.
   */
  async #past(repo: string, base: string, before: Seen, next: Seen): Promise<void> {
    const at = `/repos/${repo}`;
    const places = [
      `${at}/actions/runs?per_page=1`,
      `${at}/commits/${base}/check-runs?per_page=1`,
      `${at}/commits/${base}/status?per_page=1`,
    ];
    for (const path of places) {
      const take = ({ total_count: count }: { total_count: number }) => ({ past: count > 0 });
      const said = await this.#part(this.#get(path, before, next, take), null);
      if (said?.past) return;
    }
  }

  /** The latest pull requests from a branch of the repository itself, the newest first. */
  async fromBranch(
    repo: string,
    branch: string,
    before: Seen,
  ): Promise<{ pulls: FromBranch[]; seen: Seen }> {
    const seen: Seen = {};
    const head = encodeURIComponent(`${repo.split("/")[0]}:${branch}`);
    const path = `/repos/${repo}/pulls?head=${head}&state=all&sort=created&direction=desc&per_page=30`;
    const pulls = await this.#get(path, before, seen, (listed: Listed[]) =>
      listed
        // A fork can have a branch of the same name.
        .filter((pull) => {
          const from = pull.head.repo?.full_name;
          return pull.head.ref === branch && from === pull.base.repo.full_name;
        })
        .map(({ number, state, merged_at }) => ({ number, state, merged_at })),
    );
    return { pulls, seen };
  }

  /** `asksPast`: whether it matters that a commit without checks is in a repository that has them. */
  async read(
    { repo, number, type }: Item,
    before: Seen,
    asksPast = false,
  ): Promise<{ facts: Facts; seen: Seen }> {
    const seen: Seen = {};
    const at = `/repos/${repo}`;
    if (type === "issue") {
      const {
        isPull,
        detail: _,
        ...facts
      } = await this.#get(`${at}/issues/${number}`, before, seen, (issue: Issue) => ({
        isPull: Boolean(issue.pull_request),
        type: "issue" as const,
        state: issueState(issue),
        title: titleOf(issue.title),
        opened_at: issue.created_at,
        checks: null,
        review: null,
        detail: detailOf(issue),
      }));
      // An address can say issue and lead to a pull request.
      return isPull ? this.read({ repo, number, type: "pr" }, before, asksPast) : { facts, seen };
    }
    const {
      sha,
      awaited,
      conflicts: _,
      merging: __,
      detail: ___,
      base,
      ...facts
    } = await this.#get(`${at}/pulls/${number}`, before, seen, (pull: Pull) => ({
      sha: pull.head.sha,
      awaited: Boolean(pull.requested_reviewers?.length || pull.requested_teams?.length),
      conflicts: isOpenPull(pullState(pull)) && (pull.mergeable == null ? null : !pull.mergeable),
      merging: mergingOf(pull),
      detail: detailOf(pull, pull),
      base: pull.base?.sha ?? "",
      type: "pr" as const,
      state: pullState(pull),
      title: titleOf(pull.title),
      opened_at: pull.created_at,
    }));
    if (!isOpenPull(facts.state) || !/^[0-9a-f]{40,64}$/.test(sha)) {
      return { facts: { ...facts, checks: null, review: null }, seen };
    }
    const runs = await this.#part(this.#checks(repo, sha, before, seen), NOT_READ);
    const status = await this.#part(
      this.#get(`${at}/commits/${sha}/status?per_page=100`, before, seen, statusOf),
      NOT_READ,
    );
    if (asksPast && runs.count + status.count === 0 && /^[0-9a-f]{40,64}$/.test(base)) {
      await this.#past(repo, base, before, seen);
    }
    const review = await this.#part(
      this.#get(
        `${at}/pulls/${number}${REVIEWS_AT}`,
        before,
        seen,
        // With more than a page of them, the latest ones are not in it.
        (reviews: Reviews, all: boolean) => (all ? (reviewOf(reviews) ?? "none") : "unclear"),
      ),
      "unclear",
    );
    return {
      facts: {
        ...facts,
        checks: together([runs.part, status.part]),
        review:
          review === "none" ? (awaited ? "waiting" : null) : review === "unclear" ? null : review,
      },
      seen,
    };
  }
}
