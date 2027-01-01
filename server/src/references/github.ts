import type { Reference } from "../api.ts";
import type { Item } from "./address.ts";

/*
 * Reads how one pull request or issue stands from GitHub's REST API. It only reads, one request
 * after another, and each request names the version it has, so an item that did not change costs
 * nothing of the limit. The token goes into one header and into nothing else.
 */

export const GITHUB_API = "https://api.github.com";
const TIMEOUT_MS = 10_000;
/** The most requests one item takes: itself, its check runs, its statuses and its reviews. */
export const MOST_REQUESTS = 4;

/** What GitHub says of an item. */
export type Facts = Pick<Reference, "type" | "state" | "title" | "checks" | "review" | "opened_at">;

/** What each address answered last, cut down to what is used, with the version it was. */
export type Seen = Record<string, { url: string; etag: string; value: unknown }>;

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
  ) {
    super(message);
  }
}

interface Pull {
  title: string;
  state: "open" | "closed";
  draft?: boolean;
  merged?: boolean;
  created_at: string;
  head: { sha: string };
  requested_reviewers?: unknown[];
  requested_teams?: unknown[];
}
interface Issue {
  title: string;
  state: "open" | "closed";
  state_reason?: string | null;
  created_at: string;
  pull_request?: unknown;
}
interface Runs {
  total_count: number;
  check_runs: { status: string; conclusion: string | null }[];
}
interface Statuses {
  total_count: number;
  state: string;
}
type Reviews = { user: { id: number } | null; state: string }[];

type Checks = Reference["checks"];
/** `none`: there are none. `unclear`: what was read is not all there is. */
type Part = NonNullable<Checks> | "none" | "unclear";

const GOOD = new Set(["success", "neutral", "skipped"]);

export function checksOf(runs: Runs): Part {
  if (
    runs.check_runs.some((run) => run.status === "completed" && !GOOD.has(run.conclusion ?? ""))
  ) {
    return "failing";
  }
  if (runs.check_runs.some((run) => run.status !== "completed")) return "pending";
  if (runs.total_count > runs.check_runs.length) return "unclear";
  return runs.total_count ? "passing" : "none";
}

export function statusOf({ total_count: count, state }: Statuses): Part {
  if (!count) return "none";
  if (state === "success") return "passing";
  return state === "pending" ? "pending" : "failing";
}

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

export interface Limit {
  limit: number;
  remaining: number;
  /** In milliseconds. */
  reset: number;
}

export class GitHub {
  readonly #token: string;
  readonly #api: string;
  readonly #signal: AbortSignal;
  readonly #onRequest: () => void;
  readonly #now: () => number;
  /** How much of the limit is left, as the latest answer said. */
  limit: Limit | null = null;

  constructor(options: {
    token: string;
    api?: string | undefined;
    signal: AbortSignal;
    now: () => number;
    onRequest: () => void;
  }) {
    this.#token = options.token;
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
      ? new GitHubRefusal("not_found", `GitHub answered ${status}.`)
      : new GitHubRefusal("trouble", `GitHub answered ${status}.`);
  }

  /** One answer, cut down by `take`. One that did not change is the one from before. */
  async #get<B, T>(path: string, before: Seen, next: Seen, take: (body: B, all: boolean) => T) {
    const known = before[path];
    let url = known?.url ?? this.#api + path;
    for (let moves = 0; moves < 3; moves++) {
      const reply = await this.#fetch(url, known?.etag);
      if (reply.status === 304 && known) {
        next[path] = known;
        return known.value as T;
      }
      if ([301, 302, 307, 308].includes(reply.status)) {
        // A repository that was renamed. Anywhere but GitHub, the token has no business.
        const to = reply.headers.get("location") ?? "";
        if (!URL.canParse(to, url) || new URL(to, url).origin !== new URL(this.#api).origin) break;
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
      next[path] = { url, etag: reply.headers.get("etag") ?? "", value };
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

  async read({ repo, number, type }: Item, before: Seen): Promise<{ facts: Facts; seen: Seen }> {
    const seen: Seen = {};
    const at = `/repos/${repo}`;
    if (type === "issue") {
      const { isPull, ...facts } = await this.#get(
        `${at}/issues/${number}`,
        before,
        seen,
        (issue: Issue) => ({
          isPull: Boolean(issue.pull_request),
          type: "issue" as const,
          state: issueState(issue),
          title: titleOf(issue.title),
          opened_at: issue.created_at,
          checks: null,
          review: null,
        }),
      );
      // An address can say issue and lead to a pull request.
      return isPull ? this.read({ repo, number, type: "pr" }, before) : { facts, seen };
    }
    const { sha, awaited, ...facts } = await this.#get(
      `${at}/pulls/${number}`,
      before,
      seen,
      (pull: Pull) => ({
        sha: pull.head.sha,
        awaited: Boolean(pull.requested_reviewers?.length || pull.requested_teams?.length),
        type: "pr" as const,
        state: pullState(pull),
        title: titleOf(pull.title),
        opened_at: pull.created_at,
      }),
    );
    if ((facts.state !== "open" && facts.state !== "draft") || !/^[0-9a-f]{40,64}$/.test(sha)) {
      return { facts: { ...facts, checks: null, review: null }, seen };
    }
    const runs = await this.#part(
      this.#get(`${at}/commits/${sha}/check-runs?per_page=100`, before, seen, checksOf),
      "unclear" as Part,
    );
    const status = await this.#part(
      this.#get(`${at}/commits/${sha}/status?per_page=1`, before, seen, statusOf),
      "unclear" as Part,
    );
    const review = await this.#part(
      this.#get(
        `${at}/pulls/${number}/reviews?per_page=100`,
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
        checks: together([runs, status]),
        review:
          review === "none" ? (awaited ? "waiting" : null) : review === "unclear" ? null : review,
      },
      seen,
    };
  }
}
