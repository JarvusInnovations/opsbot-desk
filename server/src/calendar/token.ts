import { readFileSync, statSync } from "node:fs";

/*
 * The sign-in of one Google account, and what the application is registered as. The server trades the
 * two for access that lasts an hour, which it keeps in memory alone. Each goes to Google's own
 * addresses and into nothing else: no message here repeats any of it, or anything Google wrote.
 */

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 10_000;
/** Access is renewed this long before it ends. */
const EARLY_MS = 60_000;

/** What the application is registered as. */
export interface GoogleClient {
  id: string;
  secret: string;
}

/** Why nothing came back. None of these holds a credential, or anything Google wrote. */
export class GoogleRefusal extends Error {
  constructor(
    readonly kind:
      /** The sign-in or the application is not taken, or may not read calendars. */
      | "refused"
      /** Google ended the sign-in, so the person has to allow it again. */
      | "ended"
      /** Too many requests. `until` says when to go on, if Google did. */
      | "limit"
      /** Google did not answer, or not in a way that can be read. */
      | "trouble"
      /** A calendar is not there, or not for this account. */
      | "not_found",
    message: string,
    readonly until: number | null = null,
  ) {
    super(message);
  }
}

/** What a private file holds, or why it is no use. */
function held(path: string): { text: string } | { problem: string } {
  try {
    if (statSync(path).mode & 0o077) {
      return { problem: "Other users of this host can open the file. Give it mode 600." };
    }
    return { text: readFileSync(path, "utf8").trim() };
  } catch (error) {
    return { problem: `The file cannot be read (${(error as NodeJS.ErrnoException).code}).` };
  }
}

const isSecret = (value: unknown): value is string =>
  typeof value === "string" && /^[!-~]{8,2000}$/.test(value);

/** The sign-in of an account: a file with the refresh token and nothing else. */
export function readSignIn(path: string): { signIn: string | null; problem: string | null } {
  const found = held(path);
  if ("problem" in found) return { signIn: null, problem: found.problem };
  return isSecret(found.text)
    ? { signIn: found.text, problem: null }
    : { signIn: null, problem: "The file must hold one sign-in and nothing else." };
}

/** The application's id and secret, as `calendar setup` writes them. */
export function readClient(path: string): {
  client: GoogleClient | null;
  problem: string | null;
} {
  const found = held(path);
  if ("problem" in found) {
    return { client: null, problem: `The application's file is no use. ${found.problem}` };
  }
  let id: unknown;
  let secret: unknown;
  try {
    ({ client_id: id, client_secret: secret } = JSON.parse(found.text));
  } catch {
    // The parser's own words can repeat what is in the file.
  }
  return isSecret(id) && isSecret(secret)
    ? { client: { id, secret }, problem: null }
    : {
        client: null,
        problem: "The application's file is no use. It must hold client_id and client_secret.",
      };
}

/** When to go on, from a number of seconds or a date. */
function goOnAt(reply: Response, now: number): number | null {
  const given = reply.headers.get("retry-after")?.trim() ?? "";
  const at = /^\d+$/.test(given) ? now + Number(given) * 1000 : Date.parse(given);
  return at > now ? at : null;
}

export const askedTooMuch = (reply: Response, now: number): GoogleRefusal =>
  new GoogleRefusal("limit", "Google said to wait.", goOnAt(reply, now));

/** One request. A redirect is an answer like any other, and is never followed. */
export async function send(url: string, init: RequestInit, stop: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.any([stop, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  } catch {
    throw new GoogleRefusal("trouble", "Google did not answer.");
  }
}

export interface AccessOptions {
  client: GoogleClient;
  signIn: string;
  /** For tests: where a stand-in for Google is. */
  url?: string | undefined;
  stop: AbortSignal;
  now: () => number;
  onRequest: () => void;
}

/** Access to one account, renewed when it is about to end. */
export class Access {
  readonly #options: AccessOptions;
  #held: { token: string; until: number } | null = null;

  constructor(options: AccessOptions) {
    this.#options = options;
  }

  /** Google does not take it any more, so the next one is a new one. */
  drop(): void {
    this.#held = null;
  }

  async token(): Promise<string> {
    const { client, signIn, url = GOOGLE_TOKEN_URL, stop, now, onRequest } = this.#options;
    if (this.#held && now() < this.#held.until) return this.#held.token;
    onRequest();
    const reply = await send(
      url,
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: signIn,
          client_id: client.id,
          client_secret: client.secret,
        }),
      },
      stop,
    );
    if (reply.status === 429) throw askedTooMuch(reply, now());
    const said = (await reply.json().catch(() => ({}))) as Record<string, unknown> | null;
    if (reply.status === 400 || reply.status === 401 || reply.status === 403) {
      throw said?.error === "invalid_grant"
        ? new GoogleRefusal("ended", "Google ended the sign-in. It has to be allowed again.")
        : new GoogleRefusal("refused", "Google does not take the application or its sign-in.");
    }
    if (!reply.ok) throw new GoogleRefusal("trouble", `Google answered ${reply.status}.`);
    const { access_token: token, expires_in: seconds } = said ?? {};
    if (!isSecret(token)) throw new GoogleRefusal("trouble", "Google's answer could not be read.");
    const lasts = typeof seconds === "number" && seconds > 0 ? seconds * 1000 : 0;
    this.#held = { token, until: now() + lasts - EARLY_MS };
    return token;
  }
}
