import { homedir } from "node:os";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ApprovalsMode } from "./api.ts";
import type { CalendarName } from "./calendar/google.ts";
import { type GoogleClient, readClient, readSignIn } from "./calendar/token.ts";

/** How a request proves who it is from. Exactly one is chosen at boot. */
export type AuthMode =
  | { kind: "proxy"; identityHeader: string; nameHeader: string; allowed: string; hosts: string[] }
  | { kind: "dev" };

/** One token for GitHub, and whose repositories it is for. */
export interface GitHubToken {
  /** An owner or an `owner/repository`, in lower case, or `*` for every owner without one. */
  for: string;
  /** Never sent anywhere but to GitHub. Null: its file is no use, and `problem` says why. */
  token: string | null;
  problem: string | null;
}

/** Where a token is that the person gave to merge with. It is not read before a merge. */
export interface MergeToken {
  /** An owner or an `owner/repository`, in lower case. */
  for: string;
  file: string;
}

/** One Google account, and which of its calendars are shown. */
export interface CalendarAccount {
  key: string;
  calendars: CalendarName[];
  /** Never sent anywhere but to Google. Null: a file is no use, and `problem` says why. */
  signIn: string | null;
  problem: string | null;
}

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  clientDir: string;
  /** What the person sees the app called. */
  name: string;
  /** What the person sees the bot called. */
  botName: string;
  auth: AuthMode;
  /** Where a line goes when the person writes. Null: the loop finds it at its next check. */
  wakeFile: string | null;
  maxAttachmentBytes: number;
  /** What all attachments together may take up. */
  maxStorageBytes: number;
  /** Local time of the nightly work, as minutes after midnight. */
  nightlyAt: number;
  backupDir: string | null;
  backupKeep: number;
  /** Who a push service may contact about this sender: a mailto: or https: address. */
  pushContact: string;
  logLevel: string;
  /** Where the bot's credential goes, when the bot runs as another user. Null: the data directory. */
  tokenFile: string | null;
  /** For reading how the pull requests and issues that messages name stand. */
  github: {
    /** None: nothing is asked. */
    tokens: GitHubToken[];
    /** What each repository is called for short, by its name in lower case. */
    tags: ReadonlyMap<string, string>;
    /** For merging, on the person's tap alone. None: nothing at GitHub is ever changed. */
    mergeTokens: MergeToken[];
  };
  /** The person's Google calendars. Without an account nothing is asked. */
  calendar: { client: GoogleClient | null; accounts: CalendarAccount[] };
  /** How long what the bot owes in a thread stands before it is stale. */
  owedStaleMinutes: number;
  /** How many chats the bot may start in any 24 hours. */
  botThreadsPerDay: number;
  /** The person's time zone. Which day is today is decided in it. */
  timeZone: string;
  /** The bot's repository, which the server has a clone of its own of. */
  records: {
    /** Null: there is no clone. */
    remote: string | null;
    branch: string;
    /** Holds the token to pull and push with, and is read each time it is used. */
    tokenFile: string | null;
  };
  pads: {
    branch: string;
    /**
     * The bot's own checkout. Pads are kept there for as long as no remote is named, and it goes with the
     * next release. With one, it only says where pads were kept before.
     */
    repo: string | null;
    /** Whether the server is set apart from the bot, which keeps it out of that checkout. */
    apart: boolean;
  };
  /** Whether approvals can be on, what sets the server apart from the bot, and where they are kept. */
  approvals: {
    mode: ApprovalsMode | "off";
    /** The user the bot runs as. */
    botUser: string | null;
    /** A Unix socket for the person's requests. With the bot's, and then there is no port. */
    socket: string | null;
    /** A Unix socket for the bot's, in a directory of the server's that the bot may only read. */
    botSocket: string | null;
    /** The server's own git repository for the records, as its git directory. */
    repo: string | null;
    /** No repository was named, so the server makes this one for itself. In plain mode only. */
    makesRepo: boolean;
    /** A remote of that repository to push each record to. */
    remote: string | null;
    /** How long a request stands when it does not say. */
    hours: number;
  };
}

type Env = Record<string, string | undefined>;

const TRUE = new Set(["1", "true", "yes"]);
const FALSE = new Set(["", "0", "false", "no"]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const LOG_LEVELS = new Set(["fatal", "error", "warn", "info", "debug", "trace", "silent"]);
const HEADER_NAME = /^[a-z0-9-]+$/;

function text(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim();
  return value ? value : fallback;
}

function bool(env: Env, name: string): boolean {
  const value = (env[name] ?? "").trim().toLowerCase();
  if (TRUE.has(value)) return true;
  if (FALSE.has(value)) return false;
  throw new Error(`${name} must be 1/true/yes or 0/false/no (got "${env[name]}")`);
}

function int(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = text(env, name, String(fallback));
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(value >= min && value <= max)) {
    throw new Error(`${name} must be a whole number from ${min} to ${max} (got "${raw}")`);
  }
  return value;
}

function path(value: string): string {
  return resolve(value.startsWith("~/") ? join(homedir(), value.slice(2)) : value);
}

function header(env: Env, name: string, fallback: string): string {
  const value = text(env, name, fallback).toLowerCase();
  if (!HEADER_NAME.test(value)) throw new Error(`${name} is not a header name (got "${value}")`);
  return value;
}

/** A path, or null when the setting is empty. */
function optionalPath(env: Env, name: string): string | null {
  const value = text(env, name, "");
  return value ? path(value) : null;
}

/** The sockets of a Desk that is set apart. Both or neither, each in a directory of its own. */
function sockets(env: Env): { socket: string | null; botSocket: string | null } {
  const socket = optionalPath(env, "DESK_SOCKET");
  const botSocket = optionalPath(env, "DESK_BOT_SOCKET");
  if (Boolean(socket) !== Boolean(botSocket)) {
    throw new Error(
      "DESK_SOCKET and DESK_BOT_SOCKET go together: one is the person's way in and the other the bot's. Set both, or neither.",
    );
  }
  if (socket && botSocket && dirname(socket) === dirname(botSocket)) {
    throw new Error(
      "DESK_SOCKET and DESK_BOT_SOCKET must be in different directories: the bot may open only its own.",
    );
  }
  return { socket, botSocket };
}

/** The git directory of a repository, whether its checkout was named or a bare one. */
function gitDir(repo: string | null): string | null {
  return repo && existsSync(join(repo, ".git")) ? join(repo, ".git") : repo;
}

/**
 * Whether approvals are on, and where their records go. Without DESK_APPROVALS they are off, but for a
 * Desk that has one of the settings that set it apart: those turned them on before there was a choice.
 */
function records(
  env: Env,
  dataDir: string,
): Pick<Config["approvals"], "mode" | "repo" | "makesRepo"> {
  const named = gitDir(optionalPath(env, "DESK_REPO"));
  const given = text(env, "DESK_APPROVALS", "").toLowerCase();
  const isApart = named ?? (text(env, "DESK_BOT_USER", "") || text(env, "DESK_SOCKET", ""));
  const mode = given || (isApart ? "separate" : "off");
  if (mode !== "off" && mode !== "plain" && mode !== "separate") {
    throw new Error(
      `DESK_APPROVALS must be off, plain or separate (got "${env.DESK_APPROVALS}"). Plain records the person's answers. Separate also needs the server set apart from the bot.`,
    );
  }
  const makesRepo = mode === "plain" && !named;
  // Beside the data and not in it, so that it stays as it is when a backup of the data is restored.
  return { mode, repo: makesRepo ? `${dataDir}-approvals` : named, makesRepo };
}

/** A branch's name that git takes, with nothing in it that means more than a name somewhere. */
const BRANCH = /^(?!.*(?:\.lock(?:\/|$)|\.\.|\/\/|\/\.))[A-Za-z0-9][\w./-]{0,198}[A-Za-z0-9_-]$/;

function branch(env: Env, name: string, fallback: string): string {
  const value = text(env, name, fallback);
  if (!BRANCH.test(value)) {
    throw new Error(`${name} must be the name of a branch (got "${value}")`);
  }
  return value;
}

/** An address of a repository that git reaches over https, with nothing of a credential in it. */
function isRemote(value: string): boolean {
  if (!/^https:\/\/[^\s@?#]+$/.test(value) || !URL.canParse(value)) return false;
  const { username, password, pathname } = new URL(value);
  return !username && !password && pathname.length > 1;
}

/** The remote of the bot's repository, and the two branches of it that the server works on. */
function botsRepository(
  env: Env,
  { mode }: Pick<Config["approvals"], "mode">,
): Pick<Config, "records" | "pads"> {
  const remote = text(env, "DESK_RECORDS_REMOTE", "") || null;
  const tokenFile = optionalPath(env, "DESK_RECORDS_TOKEN_FILE");
  // Not repeated, because a token could be in it. A place on this host is refused, because git would
  // run that repository's hooks as the server's user.
  if (remote && !isRemote(remote)) {
    throw new Error(
      "DESK_RECORDS_REMOTE must be the https address of the bot's repository, such as https://git.example.com/example/bot.git, without a name or a token in it.",
    );
  }
  if (Boolean(remote) !== Boolean(tokenFile)) {
    throw new Error(
      "DESK_RECORDS_REMOTE and DESK_RECORDS_TOKEN_FILE go together: the remote of the bot's repository, and the file with the token to pull and push with. Set both, or neither.",
    );
  }
  const main = branch(env, "DESK_RECORDS_BRANCH", "main");
  const pads = branch(env, "DESK_PADS_BRANCH", "desk/pads");
  if (remote && (main === pads || main.startsWith(`${pads}/`) || pads.startsWith(`${main}/`))) {
    throw new Error(
      `DESK_RECORDS_BRANCH and DESK_PADS_BRANCH must be two branches that git can have side by side (got "${main}" and "${pads}")`,
    );
  }
  const repo = optionalPath(env, "DESK_PADS_REPO");
  const isApart =
    mode === "separate" || Boolean(text(env, "DESK_BOT_USER", "") || text(env, "DESK_SOCKET", ""));
  if (repo && isApart && !remote) {
    throw new Error(
      "DESK_PADS_REPO is set on a server that is set apart from the bot. Such a server stays out of the bot's checkout. Name the remote of the bot's repository in DESK_RECORDS_REMOTE in its place, or unset it.",
    );
  }
  return {
    records: { remote, branch: main, tokenFile },
    pads: { branch: pads, repo: isApart ? null : repo, apart: isApart },
  };
}

function timeZone(env: Env): string {
  const own = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = text(env, "DESK_TIME_ZONE", own);
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch (error) {
    throw new Error(`DESK_TIME_ZONE must be a time zone such as Europe/Zurich (got "${zone}")`, {
      cause: error,
    });
  }
}

/** The names the Desk is served at, as a browser sends them: no scheme, no path. */
function hostNames(env: Env): string[] {
  const hosts = text(env, "DESK_ALLOWED_HOSTS", "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (hosts.length === 0) {
    throw new Error(
      "DESK_ALLOWED_HOSTS is not set. Set it to the host name the person opens the Desk at, such as desk.example.com, with the port when it is not the usual one. Separate several with commas.",
    );
  }
  for (const host of hosts) {
    const asSent = ["http", "https"].every(
      (scheme) =>
        URL.canParse(`${scheme}://${host}`) && new URL(`${scheme}://${host}`).host === host,
    );
    if (!asSent || host.includes("*")) {
      throw new Error(
        `DESK_ALLOWED_HOSTS must be host names, such as desk.example.com or desk.example.com:8443 (got "${host}")`,
      );
    }
  }
  return hosts;
}

export const isToken = (value: string) => /^[!-~]{8,500}$/.test(value);

/** The default token for GitHub, from a file or the environment. No message about it repeats it. */
function githubToken(env: Env): string | null {
  const given = text(env, "DESK_GITHUB_TOKEN", "");
  const file = optionalPath(env, "DESK_GITHUB_TOKEN_FILE");
  if (given && file) {
    throw new Error("DESK_GITHUB_TOKEN and DESK_GITHUB_TOKEN_FILE are both set. Choose one.");
  }
  let token = given;
  if (file) {
    try {
      token = readFileSync(file, "utf8").trim();
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      throw new Error(`DESK_GITHUB_TOKEN_FILE cannot be read: ${file} (${code})`, { cause: error });
    }
  }
  if (!token && !file) return null;
  if (!isToken(token)) {
    throw new Error(
      `${file ? "DESK_GITHUB_TOKEN_FILE must hold" : "DESK_GITHUB_TOKEN must be"} one token and nothing else.`,
    );
  }
  return token;
}

/**
 * The tokens of `owner=path` pairs, with commas between, and the default one. Whose a token is comes
 * from the pair alone. A file that is no use is kept as that, so the other owners are still read. No
 * message repeats what stands after the `=`, since a token could be there by mistake.
 */
function githubTokens(env: Env): GitHubToken[] {
  const tokens: GitHubToken[] = [];
  for (const { for: key, file } of pairsOf(env, "DESK_GITHUB_TOKEN_FILES", true)) {
    let token: string | null = null;
    let problem: string | null = null;
    try {
      const held = readFileSync(file, "utf8").trim();
      if (isToken(held)) token = held;
      else problem = "The file must hold one token and nothing else.";
    } catch (error) {
      problem = `The file cannot be read (${(error as NodeJS.ErrnoException).code}).`;
    }
    tokens.push({ for: key, token, problem });
  }
  const token = githubToken(env);
  if (token && tokens.some((other) => other.for === "*")) {
    const name = text(env, "DESK_GITHUB_TOKEN", "")
      ? "DESK_GITHUB_TOKEN"
      : "DESK_GITHUB_TOKEN_FILE";
    throw new Error(
      `DESK_GITHUB_TOKEN_FILES has an entry for * and ${name} is set. Both are the default. Choose one.`,
    );
  }
  return token ? [...tokens, { for: "*", token, problem: null }] : tokens;
}

/** The entries of an `owner=path` setting, with whose each is in lower case, and its file. */
function pairsOf(env: Env, name: string, isDefault: boolean): MergeToken[] {
  const found: MergeToken[] = [];
  for (const [i, pair] of text(env, name, "").split(",").entries()) {
    if (!pair.trim()) continue;
    const [, whose, file] =
      /^\s*(\*|[A-Za-z\d][A-Za-z\d-]{0,38}(?:\/[\w.-]{1,100})?)\s*=\s*(\S.*?)\s*$/.exec(pair) ?? [];
    if (!whose || !file || (whose === "*" && !isDefault)) {
      const forms = isDefault
        ? "owner=path, owner/repository=path or *=path"
        : "owner=path or owner/repository=path";
      throw new Error(`${name} must be ${forms}, with commas between (entry ${i + 1} is not)`);
    }
    const key = whose.toLowerCase();
    if (found.some((other) => other.for === key)) throw new Error(`${name} names ${whose} twice.`);
    found.push({ for: key, file: path(file) });
  }
  return found;
}

/**
 * Where the tokens to merge with are. None of the files is opened here, and none may be one that the
 * Desk reads with. There is no default: each owner is named.
 */
function mergeTokens(env: Env): MergeToken[] {
  const tokens = pairsOf(env, "DESK_GITHUB_MERGE_TOKEN_FILES", false);
  const readers = new Set(pairsOf(env, "DESK_GITHUB_TOKEN_FILES", true).map(({ file }) => file));
  const other = optionalPath(env, "DESK_GITHUB_TOKEN_FILE");
  if (other) readers.add(other);
  for (const { for: key, file } of tokens) {
    if (readers.has(file)) {
      throw new Error(
        `DESK_GITHUB_MERGE_TOKEN_FILES has the same file for ${key} that the Desk reads GitHub with. A token that can merge is one of its own.`,
      );
    }
  }
  return tokens;
}

/** `owner/repository=TAG`, with commas between. */
function repoTags(env: Env): Map<string, string> {
  const tags = new Map<string, string>();
  for (const pair of text(env, "DESK_REPO_TAGS", "").split(",")) {
    if (!pair.trim()) continue;
    const [, repo, tag] =
      /^\s*([A-Za-z\d-]+\/[\w.-]+)\s*=\s*([\p{L}\p{N}](?:[\p{L}\p{N} ._-]{0,22}[\p{L}\p{N}])?)\s*$/u.exec(
        pair,
      ) ?? [];
    if (!repo || !tag) {
      throw new Error(
        `DESK_REPO_TAGS must be owner/repository=TAG, with commas between, and a tag of at most 24 letters and digits (got "${pair.trim()}")`,
      );
    }
    tags.set(repo.toLowerCase(), tag);
  }
  return tags;
}

const MOST_CALENDARS = 20;

/**
 * `key=path;calendar;calendar`, with commas between. A calendar is its id at Google, or a name for it
 * and its id. One without a name goes by the account's key, and another by that and its name. A file
 * that is no use stops only its account. No message repeats what stands after the `=`, as above.
 */
function googleCalendars(env: Env): Config["calendar"] {
  const accounts: CalendarAccount[] = [];
  const entries = text(env, "DESK_GOOGLE_ACCOUNTS", "").split(",");
  const clientFile = optionalPath(env, "DESK_GOOGLE_CLIENT_FILE");
  const named = new Set<string>();
  const registered = clientFile ? readClient(clientFile) : null;
  for (const [i, entry] of entries.entries()) {
    if (!entry.trim()) continue;
    const [, key, file, list] =
      /^\s*([A-Za-z\d][\w.@+-]{0,63})\s*=\s*([^;\s][^;]*?)\s*;(.*)$/s.exec(entry) ?? [];
    const calendars = (list ?? "").split(";").map((one) => {
      const [, name, id] =
        /^\s*(?:([A-Za-z\d][\w.-]{0,31})\s*:\s*)?([^\s:;,]{1,256})\s*$/.exec(one) ?? [];
      return key && id ? { key: name ? `${key}-${name}` : key, id } : null;
    });
    if (!key || !file || calendars.includes(null) || calendars.length > MOST_CALENDARS) {
      throw new Error(
        `DESK_GOOGLE_ACCOUNTS must be key=path;calendar, with more calendars after a semicolon each, as calendar or name:calendar, ${MOST_CALENDARS} at most, and commas between accounts (entry ${i + 1} is not)`,
      );
    }
    const mine = calendars.filter((calendar) => calendar !== null);
    for (const one of new Set([key, ...mine.map((calendar) => calendar.key)])) {
      if (named.has(one.toLowerCase())) {
        throw new Error(`DESK_GOOGLE_ACCOUNTS has ${one} twice.`);
      }
      named.add(one.toLowerCase());
    }
    if (new Set(mine.map((calendar) => calendar.key.toLowerCase())).size < mine.length) {
      throw new Error(
        `DESK_GOOGLE_ACCOUNTS has two calendars of ${key} under one name. Give each but one a name of its own: name:calendar.`,
      );
    }
    const { signIn, problem } = readSignIn(path(file));
    accounts.push({ key, calendars: mine, signIn, problem: registered?.problem ?? problem });
  }
  if (accounts.length && !registered) {
    throw new Error(
      "DESK_GOOGLE_ACCOUNTS is set and DESK_GOOGLE_CLIENT_FILE is not. The two go together: `calendar setup` of the skill writes both.",
    );
  }
  return { client: registered?.client ?? null, accounts };
}

function resolveAuth(env: Env): AuthMode {
  const allowed = text(env, "DESK_ALLOWED_IDENTITY", "");
  if (bool(env, "DESK_DEV")) {
    if (allowed) {
      throw new Error(
        "DESK_DEV and DESK_ALLOWED_IDENTITY are both set. Choose one: DESK_DEV lets every local request in as the person, DESK_ALLOWED_IDENTITY names the one person the proxy may let in.",
      );
    }
    if (env.OPSBOT_HOOK) {
      throw new Error(
        "DESK_DEV is set inside a unit the kit runs (OPSBOT_HOOK is present). It turns sign-in off and is for a development machine only. Unset it and set DESK_ALLOWED_IDENTITY.",
      );
    }
    return { kind: "dev" };
  }
  if (!allowed) {
    throw new Error(
      "DESK_ALLOWED_IDENTITY is not set. Set it to the identity your private network proxy sends for the one person this Desk is for, or set DESK_DEV=1 on a development machine.",
    );
  }
  return {
    kind: "proxy",
    identityHeader: header(env, "DESK_IDENTITY_HEADER", "tailscale-user-login"),
    nameHeader: header(env, "DESK_IDENTITY_NAME_HEADER", "tailscale-user-name"),
    allowed: allowed.toLowerCase(),
    hosts: hostNames(env),
  };
}

/** Reads and checks every setting once, at boot. A wrong value stops the server with the fix. */
export function resolveConfig(env: Env): Config {
  const host = text(env, "DESK_HOST", "127.0.0.1");
  if (!LOOPBACK.has(host)) {
    throw new Error(
      `DESK_HOST must be a loopback address (got "${host}"). The server trusts the proxy's identity headers, so nothing but the proxy on this host may reach it.`,
    );
  }
  const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text(env, "DESK_NIGHTLY_AT", "03:30"));
  if (!clock) throw new Error(`DESK_NIGHTLY_AT must be HH:MM (got "${env.DESK_NIGHTLY_AT}")`);
  const pushContact = text(
    env,
    "DESK_PUSH_CONTACT",
    "https://github.com/JarvusInnovations/opsbot-desk",
  );
  if (!/^(mailto:|https:\/\/)/.test(pushContact)) {
    throw new Error(`DESK_PUSH_CONTACT must start with mailto: or https:// (got "${pushContact}")`);
  }
  const logLevel = text(env, "DESK_LOG_LEVEL", "info");
  if (!LOG_LEVELS.has(logLevel)) {
    throw new Error(
      `DESK_LOG_LEVEL must be one of ${[...LOG_LEVELS].join(", ")} (got "${logLevel}")`,
    );
  }
  const wakeFile = text(env, "DESK_WAKE_FILE", "");
  const backupDir = text(env, "DESK_BACKUP_DIR", "");
  const dataDir = path(text(env, "DESK_DATA_DIR", "~/.local/share/opsbot-desk"));
  const recording = records(env, dataDir);
  return {
    host,
    port: int(env, "DESK_PORT", 4380, 0, 65535),
    dataDir,
    clientDir: path(
      text(env, "DESK_CLIENT_DIR", join(import.meta.dir, "..", "..", "client", "dist")),
    ),
    name: text(env, "DESK_NAME", "Desk"),
    botName: text(env, "DESK_BOT_NAME", "Assistant"),
    auth: resolveAuth(env),
    wakeFile: wakeFile ? path(wakeFile) : null,
    maxAttachmentBytes: int(env, "DESK_MAX_ATTACHMENT_MB", 25, 1, 500) * 1024 * 1024,
    maxStorageBytes: int(env, "DESK_MAX_STORAGE_MB", 10_240, 1, 10_000_000) * 1024 * 1024,
    nightlyAt: Number(clock[1]) * 60 + Number(clock[2]),
    backupDir: backupDir ? path(backupDir) : null,
    backupKeep: int(env, "DESK_BACKUP_KEEP", 14, 1, 365),
    pushContact,
    logLevel,
    tokenFile: optionalPath(env, "DESK_TOKEN_FILE"),
    github: { tokens: githubTokens(env), tags: repoTags(env), mergeTokens: mergeTokens(env) },
    calendar: googleCalendars(env),
    owedStaleMinutes: int(env, "DESK_OWED_STALE_MINUTES", 120, 1, 10_080),
    botThreadsPerDay: int(env, "DESK_BOT_THREADS_PER_DAY", 6, 0, 1000),
    timeZone: timeZone(env),
    ...botsRepository(env, recording),
    approvals: {
      botUser: text(env, "DESK_BOT_USER", "") || null,
      ...sockets(env),
      ...recording,
      remote: text(env, "DESK_REPO_REMOTE", "") || null,
      hours: int(env, "DESK_APPROVAL_HOURS", 72, 1, 8760),
    },
  };
}
