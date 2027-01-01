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
  runs?: { status: string; conclusion: string | null }[];
  statuses?: string;
  reviews?: { user: { id: number }; state: string }[];
}
export interface FakeIssue {
  title: string;
  state?: "open" | "closed";
  state_reason?: string;
}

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
    limit: 5000,
    remaining: 5000,
    /** In milliseconds. */
    reset: Date.now() + 3_600_000,
    /** Answers the next requests in the place of what is here. */
    refusals: [] as Response[],
    /** What a repository was renamed to. */
    moved: new Map<string, string>(),
    /** The paths this token may not read. */
    closed: /^$/,
    /** The requests since the last time this was asked, as `200 /repos/…`. */
    lately(): string[] {
      return asked.splice(0).map(({ path, status }) => `${status} ${path}`);
    },
  };

  const answer = (path: string): unknown => {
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
        created_at: "2026-01-02T08:00:00Z",
        // The commit says which pull request it is, so its checks can be found again.
        head: { sha: SHA.slice(0, -4) + String(number).padStart(4, "0") },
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
      const runs = of?.runs ?? [];
      if (rest.endsWith("/check-runs")) return { total_count: runs.length, check_runs: runs };
      return { total_count: of?.statuses ? 1 : 0, state: of?.statuses ?? "pending" };
    }
    return null;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname, origin } = new URL(request.url);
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
      const respond = () => {
        const refusal = github.refusals.shift();
        if (refusal) return refusal;
        const [repo = ""] = /(?<=^\/repos\/)[^/]+\/[^/]+/.exec(pathname) ?? [];
        const to = github.moved.get(repo);
        if (to) {
          const location = to.startsWith("http") ? to : origin + pathname.replace(repo, to);
          return reply(301, {}, { location });
        }
        const body = github.closed.test(pathname) ? null : answer(pathname);
        if (body === null) return reply(404, { message: "Not Found" });
        const etag = `W/"${createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
        return request.headers.get("if-none-match") === etag
          ? reply(304, undefined, { etag })
          : reply(200, body, { etag });
      };
      const answered = respond();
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
