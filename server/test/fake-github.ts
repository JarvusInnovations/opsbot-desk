import { createHash } from "node:crypto";
import { cleanUp } from "./helpers.ts";

/*
 * A stand-in for GitHub's REST API. It answers with an ETag and takes If-None-Match, counts only
 * what it had to answer in full against its limit, and can be told to refuse.
 */

export const TOKEN = "made-up-token-0123456789";
export const SHA = "a1".repeat(20);

export interface FakePull {
  title: string;
  state?: "open" | "closed";
  draft?: boolean;
  merged?: boolean;
  awaited?: boolean;
  /** Null while it is being worked out. It can be merged when nothing is said. */
  mergeable?: boolean | null;
  /** GitHub's word for the same. Worked out from the rest when nothing is said. */
  mergeable_state?: string;
  /** The branch it goes into. */
  base?: string;
  /** The branch it comes from, and the repository of that, when it is a fork. */
  head?: string;
  fork?: string;
  merged_at?: string;
  /** How many commits were pushed since the first. Each makes another head. */
  pushed?: number;
  merge_commit_sha?: string;
  runs?: { status: string; conclusion: string | null; name?: string; html_url?: string }[];
  /** The workflow runs of its commit, the newest first as GitHub has them. */
  workflows?: {
    status: string | null;
    conclusion: string | null;
    name?: string;
    workflow_id?: number;
    event?: string;
    run_attempt?: number;
    created_at?: string;
    run_started_at?: string;
  }[];
  statuses?: string;
  /** Each status by its context, in the place of one that `statuses` stands for. */
  contexts?: { context: string; state: string; target_url?: string | null }[];
  reviews?: { user: { id: number }; state: string }[];
  /** Who wrote it, what they wrote, and the rest of its details. */
  author?: string;
  body?: string | null;
  branch?: string;
  /** The repository its branch is in, when that is another. */
  fork?: string;
  labels?: string[];
  files?: number;
}
export interface FakeIssue {
  title: string;
  state?: "open" | "closed";
  state_reason?: string;
  body?: string;
  user?: { login: string };
  labels?: { name: string }[];
}

/** The latest commit of a pull request, after so many pushes. It says which one it is. */
export const headOf = (number: number | string, pushed = 0) =>
  (pushed ? pushed.toString(16).padStart(2, "0") : SHA.slice(0, 2)) +
  SHA.slice(2, -4) +
  String(number).padStart(4, "0");
/** The commit every branch is at that a pull request goes into. It has no checks. */
export const BASE_SHA = "ba5e".padEnd(40, "0");
export const MERGE_SHA = "c0ffee5".padEnd(40, "0");

export interface Asked {
  path: string;
  status: number;
  authorization: string | null;
}

export function fakeGitHub() {
  const pulls = new Map<string, FakePull>();
  const issues = new Map<string, FakeIssue>();
  /** Every request, in order. */
  const asked: Asked[] = [];
  const github = {
    api: "",
    pulls,
    issues,
    asked,
    /** Every merge that was asked for, with what was sent and the token it came with. */
    merges: [] as { path: string; body: Record<string, unknown>; token: string }[],
    /** The token that may merge. Any other may only read. */
    mergeToken: null as string | null,
    /** Is called when a merge arrives, and may answer it in the place of what is here. */
    onMerge: null as (() => Response | Promise<Response | undefined> | undefined) | null,
    limit: 5000,
    remaining: 5000,
    /** In milliseconds. */
    reset: Date.now() + 3_600_000,
    /** Answers the next requests in the place of what is here. */
    refusals: [] as Response[],
    /** The repositories where a workflow ran at some time. */
    past: new Set<string>(),
    /** What a repository was renamed to. */
    moved: new Map<string, string>(),
    /** The paths this token may not read. */
    closed: /^$/,
    /** With several tokens: the paths each may read. Any other token is not taken. */
    tokens: null as Map<string, RegExp> | null,
    /** The paths it is refused, as a fine-grained token is the check runs of a private repository. */
    forbidden: /^$/,
    /** The requests since the last time this was asked, as `200 /repos/…`. */
    lately(): string[] {
      return asked.splice(0).map(({ path, status }) => `${status} ${path}`);
    },
  };

  /** The pull requests from a branch, as `head=<owner>:<branch>` asks for them, the newest first. */
  const fromBranch = (repo: string, head: string | null) =>
    [...pulls]
      .filter(([key, pull]) => {
        const owner = (pull.fork ?? repo).split("/")[0];
        return key.startsWith(`${repo}#`) && pull.head && head === `${owner}:${pull.head}`;
      })
      .map(([key, pull]) => ({
        number: Number(key.split("#")[1]),
        title: pull.title,
        state: pull.state ?? "open",
        merged_at: pull.merged_at ?? null,
        head: { ref: pull.head, repo: { full_name: pull.fork ?? repo } },
        base: { repo: { full_name: repo } },
      }))
      .toSorted((a, b) => b.number - a.number);

  const answer = (path: string, search: URLSearchParams): unknown => {
    const [, listed] = /^\/repos\/([^/]+\/[^/]+)\/pulls$/.exec(path) ?? [];
    if (listed) return fromBranch(listed, search.get("head"));
    const [, repo, kind, rest = ""] = /^\/repos\/([^/]+\/[^/]+)\/(\w+)\/(.*)$/.exec(path) ?? [];
    const number = rest.split("/")[0];
    const pull = pulls.get(`${repo}#${number}`);
    if (kind === "pulls" && pull) {
      if (rest.endsWith("/reviews")) return pull.reviews ?? [];
      return {
        title: pull.title,
        state: pull.state ?? "open",
        draft: pull.draft ?? false,
        merged: pull.merged ?? false,
        mergeable: pull.mergeable === undefined ? true : pull.mergeable,
        created_at: "2026-01-02T08:00:00Z",
        // The commit says which pull request it is, so its checks can be found again.
        head: {
          sha: headOf(number ?? "", pull.pushed ?? 0),
          ref: pull.branch ?? "feat/night",
          repo: { full_name: pull.fork ?? repo },
        },
        body: pull.body ?? null,
        user: { login: pull.author ?? "kim-example" },
        updated_at: "2026-01-04T09:30:00Z",
        labels: (pull.labels ?? []).map((name) => ({ name })),
        changed_files: pull.files ?? 3,
        additions: 42,
        deletions: 7,
        number: Number(number),
        base: { ref: pull.base ?? "develop", sha: BASE_SHA, repo: { full_name: repo } },
        mergeable_state: pull.mergeable_state ?? (pull.mergeable === null ? "unknown" : "clean"),
        merge_commit_sha: pull.merge_commit_sha ?? null,
        requested_reviewers: pull.awaited ? [{ id: 9 }] : [],
      };
    }
    if (kind === "issues") {
      const issue = issues.get(`${repo}#${number}`);
      if (issue) return { state: "open", created_at: "2026-01-02T08:00:00Z", ...issue };
      if (pull) return { title: pull.title, state: "open", pull_request: {} };
    }
    if (kind === "commits") {
      const of = pulls.get(`${repo}#${Number(rest.split("/")[0]?.slice(-4))}`);
      const runs = (of?.runs ?? []).map((run, i) => ({ name: `Check ${i + 1}`, ...run }));
      if (rest.endsWith("/check-runs")) return { total_count: runs.length, check_runs: runs };
      const one = of?.statuses ? [{ context: "ci/trail", state: of.statuses }] : [];
      const statuses = of?.contexts ?? one;
      const has = (...states: string[]) => statuses.some(({ state }) => states.includes(state));
      const otherwise = has("pending") || statuses.length === 0 ? "pending" : "success";
      const state = has("failure", "error") ? "failure" : otherwise;
      return { total_count: statuses.length, state, statuses };
    }
    if (kind === "actions" && rest === "runs" && !search.has("head_sha")) {
      return { total_count: github.past.has(repo ?? "") ? 9 : 0, workflow_runs: [] };
    }
    if (kind === "actions" && rest === "runs") {
      const of = pulls.get(`${repo}#${Number(search.get("head_sha")?.slice(-4))}`);
      const runs = (of?.workflows ?? []).map((run, i) => ({
        name: `Workflow ${i + 1}`,
        workflow_id: i + 1,
        event: "pull_request",
        run_attempt: 1,
        created_at: "2026-01-05T11:00:00Z",
        html_url: `https://github.com/${repo}/actions/runs/${i + 1}`,
        ...run,
      }));
      return { total_count: runs.length, workflow_runs: runs };
    }
    return null;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname, origin, searchParams } = new URL(request.url);
      const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) => {
        if (status === 200) github.remaining -= 1;
        return new Response(body === undefined ? null : JSON.stringify(body), {
          status,
          headers: {
            "x-ratelimit-limit": String(github.limit),
            "x-ratelimit-remaining": String(github.remaining),
            "x-ratelimit-reset": String(Math.ceil(github.reset / 1000)),
            ...headers,
          },
        });
      };
      const merge = async () => {
        const token = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
        const body = (await request.json()) as Record<string, unknown>;
        github.merges.push({ path: pathname, body, token });
        const instead = await github.onMerge?.();
        if (instead) return instead;
        const [, repo, number] =
          /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/merge$/.exec(pathname) ?? [];
        const pull = pulls.get(`${repo}#${number}`);
        if (token !== github.mergeToken) {
          return reply(403, { message: "Resource not accessible by personal access token" });
        }
        if (!pull) return reply(404, { message: "Not Found" });
        if (pull.merged || pull.state === "closed" || pull.mergeable === false) {
          return reply(405, { message: "Pull Request is not mergeable" });
        }
        if (body.sha !== headOf(number ?? "", pull.pushed ?? 0)) {
          return reply(409, {
            message: "Head branch was modified. Review and try the merge again.",
          });
        }
        Object.assign(pull, { state: "closed", merged: true, merge_commit_sha: MERGE_SHA });
        return reply(200, {
          sha: MERGE_SHA,
          merged: true,
          message: "Pull Request successfully merged",
        });
      };
      const respond = () => {
        const refusal = github.refusals.shift();
        if (refusal) return refusal;
        const given = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
        const mine = github.tokens ? github.tokens.get(given) : /^/;
        if (!mine) return reply(401, { message: `Bad credentials: ${given}` });
        if (!mine.test(pathname)) return reply(404, { message: `Not for ${given}` });
        const [repo = ""] = /(?<=^\/repos\/)[^/]+\/[^/]+/.exec(pathname) ?? [];
        const to = github.moved.get(repo);
        if (to) {
          const location = to.startsWith("http") ? to : origin + pathname.replace(repo, to);
          return reply(301, {}, { location });
        }
        if (github.forbidden.test(pathname)) {
          return reply(403, { message: "Resource not accessible by personal access token" });
        }
        const body = github.closed.test(pathname) ? null : answer(pathname, searchParams);
        if (body === null) return reply(404, { message: "Not Found" });
        const etag = `W/"${createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
        return request.headers.get("if-none-match") === etag
          ? reply(304, undefined, { etag })
          : reply(200, body, { etag });
      };
      const answered = request.method === "PUT" ? await merge() : respond();
      const authorization = request.headers.get("authorization");
      asked.push({ path: pathname, status: answered.status, authorization });
      return answered;
    },
  });
  github.api = `http://127.0.0.1:${server.port}`;
  return { github, stop: () => server.stop(true) };
}

/** One for a test, which is gone after it. */
export function testGitHub() {
  const { github, stop } = fakeGitHub();
  cleanUp(stop);
  return github;
}
