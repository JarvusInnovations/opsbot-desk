// What `calendar setup` does at Google and on this disk: the link the person opens, the trade of what
// comes back for a sign-in, and the files the Desk's server reads. Node 22, no dependencies.
//
// The Desk has a sign-in of its own, which can only read calendars. Of the deployment's Google tooling
// this takes the application's id and secret, from the one file it is given, and nothing else. No
// message here repeats a code, a token or the secret, or anything that Google wrote.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { DeskError } from "./desk-lib.mjs";

/** Google's own addresses. No setting moves them, since a secret goes there. */
const GOOGLE = {
  consent: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  calendars: "https://www.googleapis.com/calendar/v3/users/me/calendarList",
};
/** The narrowest two that let it list the calendars and read events. Neither can change anything. */
export const SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];
const TIMEOUT_MS = 20_000;

/** Puts a private file in place whole. Its directory is made private when it is not there yet. */
export function writePrivate(path, words) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const partial = `${path}.${process.pid}.partial`;
  try {
    writeFileSync(partial, words, { mode: 0o600, flag: "wx" });
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { force: true });
    throw new DeskError("NOT_WRITTEN", `cannot write ${path} (${error.code})`);
  }
}

/** Reads a file this command wrote. Null when it is not there. */
function readPrivate(path) {
  try {
    if (statSync(path).mode & 0o077) {
      throw new DeskError("NOT_PRIVATE", `other users can open ${path}: give it mode 600`);
    }
    return readFileSync(path, "utf8").trim();
  } catch (error) {
    if (error instanceof DeskError) throw error;
    if (error.code === "ENOENT") return null;
    throw new DeskError("NOT_READ", `cannot read ${path} (${error.code})`);
  }
}

/** Copies what the application is registered as, and nothing else of the file. */
export function copyClient(from, to) {
  const refuse = (why) => new DeskError("NO_APPLICATION", `${from} is no use here: ${why}`);
  let given;
  try {
    given = JSON.parse(readFileSync(from, "utf8"));
  } catch (error) {
    // The parser's own words can repeat what is in the file.
    throw refuse(error.code ? `it cannot be read (${error.code})` : "it is not JSON");
  }
  if (given?.web) {
    throw refuse(
      "it is for a web application. Google sends a sign-in back here only for a desktop one",
    );
  }
  const { client_id: id, client_secret: secret } = given?.installed ?? given ?? {};
  if (typeof id !== "string" || typeof secret !== "string" || !id || !secret) {
    throw refuse("it has no client_id and client_secret of a desktop application");
  }
  writePrivate(to, `${JSON.stringify({ client_id: id, client_secret: secret })}\n`);
}

function clientOf(files) {
  const held = readPrivate(files.client);
  if (held === null) {
    throw new DeskError("NO_APPLICATION", "the application is not set: add --client <path>");
  }
  try {
    const { client_id: id, client_secret: secret } = JSON.parse(held);
    if (id && secret) return { id, secret };
  } catch {
    // Said below, without what is in it.
  }
  throw new DeskError("NO_APPLICATION", `${files.client} is no use: give --client <path> again`);
}

/** Makes the link for one account, and keeps what proves later that the answer is to it. */
export function makeLink(files, account, port) {
  const { id } = clientOf(files);
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const redirect = `http://127.0.0.1:${port}`;
  writePrivate(files.pending, `${JSON.stringify({ verifier, state, redirect })}\n`);
  const query = new URLSearchParams({
    client_id: id,
    redirect_uri: redirect,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    // A sign-in that lasts, also when the person allowed the application before.
    access_type: "offline",
    prompt: "consent",
    ...(account.includes("@") ? { login_hint: account } : {}),
  });
  return `${GOOGLE.consent}?${query}`;
}

/** A port nobody is asked for: the address is only where the browser ends up. */
export const somePort = () => 49_152 + (randomBytes(2).readUInt16BE() % 16_384);

/** The code in what the person pasted: the whole address, the part after the `?`, or the code. */
function codeIn(pasted, state) {
  const text = pasted.trim();
  const isAddress = /^https?:\/\//i.test(text) && URL.canParse(text);
  if (!isAddress && !/(^|[?&])(code|error)=/.test(text)) {
    // As it stands in the address, where a slash is %2F.
    return text.replaceAll(/%2f/gi, "/");
  }
  const query = isAddress
    ? new URL(text).searchParams
    : new URLSearchParams(text.slice(text.indexOf("?") + 1));
  if (query.has("error")) {
    throw new DeskError("NOT_ALLOWED", "the person did not allow it, or Google did not");
  }
  if (query.has("state") && query.get("state") !== state) {
    throw new DeskError("OTHER_LINK", "that is the answer to another link: use the newest one");
  }
  return query.get("code") ?? "";
}

async function ask(url, init = {}) {
  let reply;
  try {
    reply = await fetch(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new DeskError("NO_ANSWER", "Google did not answer");
  }
  return { status: reply.status, said: (await reply.json().catch(() => null)) ?? {} };
}

async function trade(files, form) {
  const { id, secret } = clientOf(files);
  const { status, said } = await ask(GOOGLE.token, {
    method: "POST",
    body: new URLSearchParams({ ...form, client_id: id, client_secret: secret }),
  });
  if (status === 200 && typeof said.access_token === "string") return said;
  throw new DeskError(
    said.error === "invalid_grant" ? "SIGN_IN_ENDED" : "GOOGLE_REFUSED",
    said.error === "invalid_grant"
      ? "Google does not take that any more: make a new link and have it allowed again"
      : `Google did not take the application or its request (${status})`,
  );
}

/** The calendars of an account, with the ids the settings take. */
async function calendarsWith(access) {
  const calendars = [];
  let page = "";
  for (let n = 0; n < 20; n++) {
    const query = new URLSearchParams({
      maxResults: "250",
      fields: "nextPageToken,items(id,summary,summaryOverride,primary)",
      ...(page ? { pageToken: page } : {}),
    });
    const { status, said } = await ask(`${GOOGLE.calendars}?${query}`, {
      headers: { authorization: `Bearer ${access}` },
    });
    if (status !== 200) {
      throw new DeskError("GOOGLE_REFUSED", `Google did not list the calendars (${status})`);
    }
    for (const { id, summary, summaryOverride, primary } of said.items ?? []) {
      calendars.push({ id, name: summaryOverride ?? summary ?? "", primary: primary === true });
    }
    page = said.nextPageToken ?? "";
    if (!page) break;
  }
  return calendars;
}

/** The calendars of an account that is signed in. */
export async function listCalendars(files) {
  const signIn = readPrivate(files.signIn);
  if (!signIn) throw new DeskError("NO_SIGN_IN", "this account has no sign-in yet: make a link");
  const { access_token: access } = await trade(files, {
    grant_type: "refresh_token",
    refresh_token: signIn,
  });
  return calendarsWith(access);
}

/** Trades what came back for a sign-in, looks at what it can do, and keeps it. */
export async function signIn(files, account, pasted) {
  const held = readPrivate(files.pending);
  if (!held) throw new DeskError("NO_LINK", "no link is open for this account: make one first");
  const { verifier, state, redirect } = JSON.parse(held);
  const code = codeIn(pasted, state);
  if (!code) throw new DeskError("NO_CODE", "there is no code in that: paste the whole address");
  // A code counts once, and so does its link.
  rmSync(files.pending, { force: true });
  const {
    access_token: access,
    refresh_token: refresh,
    scope,
  } = await trade(files, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: redirect,
  });
  const given = String(scope ?? "")
    .split(" ")
    .filter(Boolean);
  if (SCOPES.some((one) => !given.includes(one))) {
    throw new DeskError(
      "NOT_ALLOWED",
      "the person left out a part: both boxes, the list of calendars and the events, have to be ticked. Nothing was kept",
    );
  }
  if (given.some((one) => !SCOPES.includes(one))) {
    throw new DeskError(
      "TOO_MUCH",
      "that sign-in can do more than read calendars, so it was not kept",
    );
  }
  if (typeof refresh !== "string" || !/^[!-~]{8,2000}$/.test(refresh)) {
    throw new DeskError("GOOGLE_REFUSED", "Google gave no sign-in that lasts. Nothing was kept");
  }
  const calendars = await calendarsWith(access);
  const primary = calendars.find((calendar) => calendar.primary)?.id ?? "";
  if (account.includes("@") && primary.toLowerCase() !== account.toLowerCase()) {
    throw new DeskError(
      "OTHER_ACCOUNT",
      `the person allowed it as ${primary || "another account"}, and not as ${account}. Nothing was kept`,
    );
  }
  writePrivate(files.signIn, `${refresh}\n`);
  return calendars;
}

/**
 * Waits for the browser on this host to come back. `onPort` is called once it can. Resolves to the
 * address it came to, or to null when nobody did in time.
 */
export function waitForBrowser(onPort, ms) {
  return new Promise((resolve, reject) => {
    const server = createServer((request, reply) => {
      const address = new URL(request.url, "http://127.0.0.1");
      const isIt = address.searchParams.has("code") || address.searchParams.has("error");
      reply.writeHead(isIt ? 200 : 404, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        connection: "close",
      });
      if (!isIt) return reply.end();
      // Once the page was sent, since this ends every connection.
      return reply.end("This came back to the Desk. You can close this page.\n", () =>
        end(address.href),
      );
    });
    const end = (address) => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      resolve(address);
    };
    const timer = setTimeout(() => end(null), ms);
    server.on("error", (error) => {
      clearTimeout(timer);
      reject(new DeskError("NO_PORT", `cannot wait for the browser here (${error.code})`));
    });
    server.listen(0, "127.0.0.1", () => {
      try {
        onPort(server.address().port);
      } catch (error) {
        clearTimeout(timer);
        server.close();
        reject(error);
      }
    });
  });
}
