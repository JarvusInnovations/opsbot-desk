import { createHash } from "node:crypto";
import { cleanUp } from "./helpers.ts";

/*
 * A stand-in for Google: its sign-in, the list of calendars and the events of one. It answers with an
 * ETag and takes If-None-Match, expands nothing by itself, and can be told to refuse. Everything in it
 * is made up. It answers with more than it is asked for, as if `fields` were not there, unless told
 * not to, so a test can see what the Desk keeps.
 */

export const CLIENT = {
  client_id: "made-up-app.example.com",
  client_secret: "made-up-secret-0123",
};
export const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];

export interface FakeEvent {
  id: string;
  summary?: string;
  status?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  recurringEventId?: string;
  [other: string]: unknown;
}
interface FakeAccount {
  calendars: Map<string, FakeEvent[]>;
  /** Google ended the sign-in. */
  ended?: boolean;
}

export interface Asked {
  method: string;
  path: string;
  query: URLSearchParams;
  status: number;
  authorization: string | null;
  /** What was sent to the address for tokens. */
  form: URLSearchParams;
}

export function fakeGoogle() {
  /** By the sign-in, which is the refresh token. */
  const accounts = new Map<string, FakeAccount>();
  /** Whose each access token is. */
  const access = new Map<string, string>();
  const asked: Asked[] = [];
  /** What a person allowed, by the code the browser brought back. */
  const codes = new Map<
    string,
    { signIn: string; challenge: string; redirect: string; scope: string }
  >();
  let made = 0;
  const google = {
    api: "",
    token: "",
    accounts,
    asked,
    codes,
    /** How many events a page has. */
    pageSize: 250,
    /** Answers the next requests for events in the place of what is here. */
    refusals: [] as Response[],
    /** The same for the address for tokens. */
    tokenRefusals: [] as Response[],
    /** The same for one account, for as long as it is there. */
    refuses: new Map<string, () => Response>(),
    account(signIn: string, calendars: Record<string, FakeEvent[]>): FakeAccount {
      const account = { calendars: new Map(Object.entries(calendars)) };
      accounts.set(signIn, account);
      return account;
    },
    /** What the person does with a link: allows it, and comes back with the address it led to. */
    allow(link: string, signIn: string, scope = SCOPES.join(" ")): string {
      const asks = new URL(link).searchParams;
      const code = `4/made-up-code-${String(++made).padStart(4, "0")}`;
      const redirect = asks.get("redirect_uri") ?? "";
      codes.set(code, { signIn, redirect, scope, challenge: asks.get("code_challenge") ?? "" });
      const back = new URLSearchParams({ state: asks.get("state") ?? "", code, scope });
      return `${redirect}/?${back}`;
    },
    /** No access token is taken any more. */
    endAccess: () => access.clear(),
    /** The requests for events since this was last asked, as `200 <calendar>`. */
    lately: (): string[] =>
      asked
        .splice(0)
        .filter(({ path }) => path.endsWith("/events"))
        .map(({ path, status }) => `${status} ${decodeURIComponent(path.split("/").at(-2) ?? "")}`),
  };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers });

  const trade = (form: URLSearchParams): Response => {
    const refusal = google.tokenRefusals.shift();
    if (refusal) return refusal;
    if (
      form.get("client_id") !== CLIENT.client_id ||
      form.get("client_secret") !== CLIENT.client_secret
    ) {
      return json(401, { error: "invalid_client", error_description: String(form) });
    }
    let signIn = form.get("refresh_token") ?? "";
    let scope = SCOPES.join(" ");
    if (form.get("grant_type") === "authorization_code") {
      const code = form.get("code") ?? "";
      const allowed = codes.get(code);
      codes.delete(code);
      const proof = createHash("sha256").update(form.get("code_verifier") ?? "");
      if (
        !allowed ||
        allowed.challenge !== proof.digest("base64url") ||
        allowed.redirect !== form.get("redirect_uri")
      ) {
        return json(400, { error: "invalid_grant", error_description: `Bad ${code}` });
      }
      ({ signIn, scope } = allowed);
    }
    const account = accounts.get(signIn);
    if (!account || account.ended) {
      return json(400, { error: "invalid_grant", error_description: `Ended: ${signIn}` });
    }
    const token = `made-up-access-${String(++made).padStart(4, "0")}`;
    access.set(token, signIn);
    return json(200, {
      access_token: token,
      expires_in: 3599,
      scope,
      token_type: "Bearer",
      ...(form.get("grant_type") === "authorization_code" ? { refresh_token: signIn } : {}),
    });
  };

  const events = (found: FakeEvent[], query: URLSearchParams, match: string | null): Response => {
    const at = (when: FakeEvent["start"]) => Date.parse(when?.dateTime ?? when?.date ?? "");
    const [from, to] = [
      Date.parse(query.get("timeMin") ?? ""),
      Date.parse(query.get("timeMax") ?? ""),
    ];
    const all = found.filter(
      ({ start, end, status }) =>
        (status !== "cancelled" || query.get("showDeleted") === "true") &&
        (!start || (at(start) < to && at(end) > from)),
    );
    const first = Number(query.get("pageToken") ?? 0);
    const items = all.slice(first, first + google.pageSize);
    const next = first + google.pageSize;
    const body = {
      kind: "calendar#events",
      summary: "The calendar",
      ...(next < all.length ? { nextPageToken: String(next) } : {}),
      items,
    };
    const etag = `"${createHash("sha256").update(JSON.stringify(body)).digest("hex")}"`;
    return match === etag
      ? new Response(null, { status: 304, headers: { etag } })
      : json(200, { ...body, etag }, { etag });
  };

  const respond = (request: Request, url: URL, form: URLSearchParams): Response => {
    if (url.pathname === "/token") return trade(form);
    const given = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
    const signIn = access.get(given) ?? "";
    const refusal = google.refuses.get(signIn)?.() ?? google.refusals.shift();
    if (refusal) return refusal;
    const account = accounts.get(signIn);
    if (!account || account.ended) {
      return json(401, { error: { code: 401, message: `Invalid Credentials: ${given}` } });
    }
    if (url.pathname === "/api/users/me/calendarList") {
      const items = [...account.calendars.keys()].map((id, i) => ({
        id,
        summary: `Calendar ${i + 1}`,
        // Google calls the first one by the account's address, and takes "primary" for it as well.
        ...(i === 0 ? { primary: true } : {}),
      }));
      const first = Number(url.searchParams.get("pageToken") ?? 0);
      const isMore = first + 2 < items.length;
      return json(200, {
        items: items.slice(first, first + 2),
        ...(isMore ? { nextPageToken: String(first + 2) } : {}),
      });
    }
    const [, id] = /^\/api\/calendars\/([^/]+)\/events$/.exec(url.pathname) ?? [];
    const found = account.calendars.get(decodeURIComponent(id ?? ""));
    if (!found) return json(404, { error: { code: 404, message: "Not Found" } });
    return events(found, url.searchParams, request.headers.get("if-none-match"));
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const form = new URLSearchParams(request.method === "POST" ? await request.text() : "");
      const answered = respond(request, url, form);
      asked.push({
        method: request.method,
        path: url.pathname,
        query: url.searchParams,
        status: answered.status,
        authorization: request.headers.get("authorization"),
        form,
      });
      return answered;
    },
  });
  google.api = `http://127.0.0.1:${server.port}/api`;
  google.token = `http://127.0.0.1:${server.port}/token`;
  return { google, stop: () => server.stop(true) };
}

/** One for a test, which is gone after it. */
export function testGoogle() {
  const { google, stop } = fakeGoogle();
  cleanUp(stop);
  return google;
}
