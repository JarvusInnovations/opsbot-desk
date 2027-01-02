import {
  type Stats,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { FastifyRequest } from "fastify";
import { mayCarryAcl } from "./acl.ts";
import type { Config } from "./config.ts";

/*
 * Whether the bot is kept from answering as the person. Where the deployment chose `separate`,
 * approvals are offered only when every check here passes, and each that fails says what to change. In
 * plain mode nothing here is asked.
 *
 * Three ways have to be closed:
 *   1. The server's own door for the person. It must be a socket the bot's user cannot open.
 *   2. The server itself: its program, its page, its records and its settings. The bot's user must
 *      not be able to change them, nor become a user that can.
 *   3. The front door, through the proxy. A program on the bot's host opens the Desk's address like
 *      any other. The proxy must not say that it is the person. This one is tried and not assumed.
 */

/** The user the bot runs as. */
export interface BotUser {
  name: string;
  uid: number;
  groups: number[];
  groupNames: string[];
}

/** Membership in one of these is as good as being root, or is how a host lets a user become it. */
const AS_GOOD_AS_ROOT = new Set([
  "root",
  "sudo",
  "wheel",
  "admin",
  "google-sudoers",
  "docker",
  "lxd",
  "incus",
  "incus-admin",
  "libvirt",
  "libvirtd",
  "microk8s",
  "disk",
  "kmem",
  "shadow",
]);
/** Whoever asks is the person there, so no answer would say anything. */
export const DEV_MODE =
  "This is development mode, which lets everything on this machine in as you.";
const HOW = "The skill’s SKILL.md says how to set them apart, under “Turn approvals on”.";

/** By its full path. Through PATH, whoever can change a directory on it could answer. */
const ID = ["/usr/bin/id", "/bin/id"];
/** The server answers nothing else meanwhile, so a lookup that hangs is cut off. */
const ID_MS = 2000;

/**
 * Looks a user up. Null: there is no such user. Throws when the user is there and anything about it
 * cannot be read, its groups above all: an unknown group may be one that is as good as root.
 */
export function findUser(
  name: string,
  { program = ID.find((path) => existsSync(path)), timeout = ID_MS } = {},
): BotUser | null {
  // "--" is not known everywhere, so a name that looks like a flag is refused.
  if (name.startsWith("-")) return null;
  if (!program) throw new Error(`there is no ${ID.join(" or ")}`);
  const run = (flag: string) => {
    const done = Bun.spawnSync([program, flag, name], { stderr: "ignore", timeout });
    // A lookup that was cut off has no exit status.
    if (done.exitCode === null) throw new Error(`${program} ${flag} gave no answer in time`);
    return { ok: done.exitCode === 0, words: done.stdout.toString().trim().split(/\s+/) };
  };
  const user = run("-u");
  if (!user.ok) return null;
  const uid = Number(user.words[0] || Number.NaN);
  const ids = run("-G");
  const names = run("-Gn");
  const groups = ids.words.map((word) => Number(word || Number.NaN));
  const known = ids.ok && names.ok && names.words.length === groups.length;
  if (!known || ![uid, ...groups].every(Number.isInteger)) {
    throw new Error(`${program} did not name every group of “${name}”`);
  }
  return { name, uid, groups, groupNames: names.words };
}

/** A lookup that gives the same answer again for a while. A failure is not kept. */
export function remembered(find: (name: string) => BotUser | null, ms: number): typeof find {
  let last: { name: string; user: BotUser; at: number } | undefined;
  return (name) => {
    if (last?.name === name && performance.now() - last.at < ms) return last.user;
    const user = find(name);
    last = user ? { name, user, at: performance.now() } : undefined;
    return user;
  };
}

/** Whether a user may change a file, or what a directory holds. Also true when it cannot be told. */
function mayWrite(path: string, stats: Stats, user: BotUser): boolean {
  if (stats.uid === user.uid) return true;
  if (stats.isSocket()) return false; // To write to one is to talk to it.
  if (stats.mode & 0o002) return true;
  if (!(stats.mode & 0o020)) return false;
  // On a file with an access control list, the group's bits are the most that the list gives anyone.
  // Without them it gives nobody a write, and with them it may give the bot one.
  return user.groups.includes(stats.gid) || mayCarryAcl(path);
}

function* above(path: string): Generator<string> {
  for (let at = path; at !== dirname(at);) {
    at = dirname(at);
    yield at;
  }
}

/** The first directory above a path in which the user could put something else in its place. */
function looseAbove(path: string, user: BotUser): string | null {
  for (const dir of above(path)) {
    const stats = statSync(dir);
    // In a sticky directory such as /tmp, only the owner of an entry can replace it.
    const sticky = Boolean(stats.mode & 0o1000) && stats.uid !== user.uid;
    if (mayWrite(dir, stats, user) && !sticky) return dir;
  }
  return null;
}

/** The first thing at or under a path, or above it, that the user could change. */
export function firstWritable(path: string, user: BotUser, deep = true): string | null {
  const real = realpathSync(path);
  // As it is written too: whoever can change a link on the way decides where it leads.
  const loose = looseAbove(resolve(path), user) ?? looseAbove(real, user);
  if (loose) return loose;
  const stack = [real];
  for (let at = stack.pop(); at; at = stack.pop()) {
    let stats = lstatSync(at);
    if (stats.isSymbolicLink()) {
      // A link's own mode says nothing. What it leads to, when it is not walked anyway, does.
      if (!existsSync(at)) continue;
      const target = realpathSync(at);
      if (target.startsWith(real + sep)) continue;
      const loosely = looseAbove(target, user);
      if (loosely) return loosely;
      stats = statSync(target);
    }
    if (mayWrite(at, stats, user)) return at;
    // Git's objects are many files that run nothing. That nothing can be added is enough.
    const objects = basename(at) === "objects" && isGitDir(dirname(at));
    if (stats.isDirectory() && !objects && (deep || at === real)) {
      // A checkout's git directory is looked at by itself. See gitPlaces.
      for (const name of readdirSync(at)) if (name !== ".git") stack.push(join(at, name));
    }
  }
  return null;
}

const isGitDir = (path: string) => existsSync(join(path, "HEAD")) && existsSync(join(path, "refs"));

/**
 * Where the git directory of a checkout is, and the one it shares with others. Hooks and settings in
 * there run programs as whoever uses git in the checkout.
 */
function gitPlaces(checkout: string): string[] {
  const git = join(checkout, ".git");
  if (!existsSync(git)) return [];
  if (statSync(git).isDirectory()) return [git];
  const to = /^gitdir: (.+)$/m.exec(readFileSync(git, "utf8"))?.[1];
  if (!to) return [git];
  const own = resolve(checkout, to);
  const shared = join(own, "commondir");
  return [
    git,
    own,
    ...(existsSync(shared) ? [resolve(own, readFileSync(shared, "utf8").trim())] : []),
  ];
}

/**
 * The settings that name a place which goes through a link. What the checks look at is where the link
 * leads now, and it can lead elsewhere later, so a setting has to name the real place.
 */
function throughLinks({ approvals, ...config }: Config): string[] {
  const places: [string, string | null][] = [
    ["DESK_SOCKET", approvals.socket],
    ["DESK_BOT_SOCKET", approvals.botSocket],
    ["DESK_CLIENT_DIR", config.clientDir],
    ["DESK_DATA_DIR", config.dataDir],
    ["DESK_REPO", approvals.repo],
    ["DESK_TOKEN_FILE", config.tokenFile],
    ["DESK_RECORDS_TOKEN_FILE", config.records.tokenFile],
    ["DESK_WAKE_FILE", config.wakeFile],
    ["DESK_BACKUP_DIR", config.backupDir],
  ];
  return places.flatMap(([name, path]) => {
    if (!path) return [];
    // What is not there yet is made in its directory. What is missing altogether is said elsewhere.
    const there = [path, dirname(path)].find((at) => lstatSync(at, { throwIfNoEntry: false }));
    if (!there) return [];
    try {
      const real = realpathSync(there);
      if (real === there) return [];
      const instead = there === path ? real : join(real, basename(path));
      return [`${name} goes through a link. Set it to the real path, ${instead}, not ${path}.`];
    } catch (error) {
      return [`Where ${name} leads is not known: ${said(error)}.`];
    }
  });
}

/** Whether a directory above a path is closed to everyone but its owner, who is not the user. */
export function isShutOff(path: string, user: BotUser): boolean {
  for (const dir of above(path)) {
    if (!existsSync(dir)) continue;
    const { uid, mode } = statSync(dir);
    if (uid !== user.uid && (mode & 0o077) === 0) return true;
  }
  return false;
}

/**
 * Everything that can be read off this host without asking the proxy. With `quick`, the files inside
 * the program, the page and the repository are left out, so it can be asked before every answer.
 */
export function problemsHere(
  config: Config,
  options: {
    uid?: number;
    find?: (name: string) => BotUser | null;
    app?: string;
    quick?: boolean;
  } = {},
): string[] {
  const { botUser, socket, botSocket, repo } = config.approvals;
  const deep = !options.quick;
  const uid = options.uid ?? process.getuid?.() ?? -1;
  if (config.auth.kind === "dev") {
    return [DEV_MODE];
  }
  if (!botUser) {
    return [
      `The Desk and the bot run as the same user of this host, so the bot could answer as you. ${HOW}`,
    ];
  }
  let user: BotUser | null;
  try {
    user = (options.find ?? findUser)(botUser);
  } catch (error) {
    return [
      `Which groups the bot’s user “${botUser}” is in could not be read, so it may be able to do anything on this host: ${said(error)}.`,
    ];
  }
  if (!user) return [`DESK_BOT_USER is “${botUser}”, and this host has no such user.`];
  if (user.uid === uid) {
    return [
      `The Desk and the bot both run as “${user.name}”, so the bot could answer as you. ${HOW}`,
    ];
  }
  const problems: string[] = [];
  const root = user.uid === 0 ? "root" : user.groupNames.find((name) => AS_GOOD_AS_ROOT.has(name));
  if (root) {
    problems.push(
      `The bot’s user “${user.name}” can do anything on this host, through “${root}”. Take that away from it.`,
    );
  }
  problems.push(...throughLinks(config));
  const look = (what: string, path: string, inside: boolean) => {
    try {
      const found = firstWritable(path, user, inside);
      if (!found) return;
      const acl = mayCarryAcl(found)
        ? " It has an access control list, which the Desk does not take apart: remove it with setfacl -b."
        : "";
      problems.push(`The bot’s user can change ${what}: ${found}.${acl}`);
    } catch (error) {
      problems.push(`Whether the bot’s user can change ${what} is not known: ${said(error)}.`);
    }
  };
  if (!socket || !botSocket) {
    problems.push(
      "DESK_SOCKET and DESK_BOT_SOCKET are not set, so the Desk listens for you on a port that any program on this host can reach.",
    );
  } else if (!isShutOff(socket, user)) {
    problems.push(
      `The bot’s user can reach the Desk’s socket for you. Put it in a directory that only the Desk’s user can open: ${dirname(socket)}.`,
    );
  } else {
    look("the directory of the Desk’s socket for you", dirname(socket), false);
  }
  if (botSocket) {
    const dir = dirname(botSocket);
    look("the directory of the Desk’s socket for the bot", dir, false);
    if (existsSync(dir) && statSync(dir).uid !== uid) {
      problems.push(
        `The directory of the Desk’s socket for the bot, ${dir}, belongs to another user than the Desk’s.`,
      );
    }
  }
  const app = options.app ?? join(import.meta.dir, "../..");
  look("the Desk’s program", app, deep);
  try {
    for (const place of gitPlaces(app)) look("the git settings of the Desk’s program", place, deep);
  } catch (error) {
    problems.push(`The git settings of the Desk’s program could not be read: ${said(error)}.`);
  }
  look("the program that runs it", process.execPath, false);
  if (existsSync(config.clientDir)) look("the Desk’s page", config.clientDir, deep);
  else {
    problems.push(
      `There is no built page at ${config.clientDir}, so something else could be put there. Build it, and start the Desk again.`,
    );
  }
  look("the Desk’s data", config.dataDir, false);
  if (config.backupDir && existsSync(config.backupDir)) {
    look("the Desk’s backups", config.backupDir, false);
  }
  // A link put there by the bot would have the server write somewhere else.
  for (const file of [config.tokenFile, config.wakeFile]) {
    if (file && existsSync(dirname(file)))
      look("where the Desk writes for the bot", dirname(file), false);
  }
  const { tokenFile } = config.records;
  if (tokenFile && existsSync(tokenFile)) {
    look("the token for its own repository that the Desk uses", tokenFile, false);
  }
  if (!repo) {
    problems.push("DESK_REPO is not set, so there is nowhere to keep an approval’s record.");
  } else if (!existsSync(repo)) {
    problems.push(`There is no repository at ${repo}.`);
  } else if (statSync(repo).uid !== uid) {
    problems.push(
      `The repository for the records, ${repo}, belongs to another user than the Desk’s.`,
    );
  } else {
    look("the repository for the records", repo, deep);
  }
  return [...new Set(problems)];
}

const said = (error: unknown) => (error as Error).message.split("\n")[0];

export const PROBE_HEADER = "x-desk-probe";
const PROBE_MS = 5000;

/**
 * The questions the server puts to itself through the proxy. One that arrives is recognized by its
 * secret, before anything else is looked at, and is told nothing.
 */
export class Probes {
  /** By secret: the identities each request arrived with. */
  readonly #waiting = new Map<string, string[][]>();

  /** Takes note of a probe. False: this is an ordinary request. */
  arrived(request: FastifyRequest, identityHeader: string): boolean {
    const secret = request.headers[PROBE_HEADER];
    const seen = typeof secret === "string" ? this.#waiting.get(secret) : undefined;
    if (!seen) return false;
    const raw = request.raw.rawHeaders;
    seen.push(raw.filter((_, i) => i % 2 === 1 && raw[i - 1]?.toLowerCase() === identityHeader));
    return true;
  }

  /** Opens an address as any program on this host could, and says who the proxy took it for. */
  async #ask(host: string, headers: Record<string, string>): Promise<string[][]> {
    const secret = crypto.randomUUID() + crypto.randomUUID();
    const seen: string[][] = [];
    this.#waiting.set(secret, seen);
    try {
      // Both, since either could be open, and the one that is not fails at once.
      await Promise.all(
        ["https", "http"].map((scheme) =>
          fetch(`${scheme}://${host}/api/me`, {
            headers: { ...headers, [PROBE_HEADER]: secret },
            redirect: "manual",
            signal: AbortSignal.timeout(PROBE_MS),
          }).then(
            (reply) => reply.body?.cancel(),
            () => {},
          ),
        ),
      );
      return seen;
    } finally {
      this.#waiting.delete(secret);
    }
  }

  /** What is wrong at the front door. */
  async problems(config: Config): Promise<string[]> {
    if (config.auth.kind !== "proxy") return [];
    const { hosts, identityHeader, allowed } = config.auth;
    const isPerson = (seen: string[][]) =>
      seen.flat().some((value) => value.trim().toLowerCase() === allowed);
    const problems = await Promise.all(
      hosts.map(async (host) => {
        const plain = await this.#ask(host, {});
        if (isPerson(plain)) {
          return `The network takes this whole host for you, so the bot could open ${host} and answer as you. Give the host an identity of its own, such as a tag.`;
        }
        const forged = await this.#ask(host, { [identityHeader]: allowed });
        if (isPerson(forged)) {
          return `The proxy at ${host} passes on an identity that a request brings along itself, so anyone could say they are you.`;
        }
        return plain.length && forged.length
          ? null
          : `The Desk could not open ${host} from this host, so it is not known who the network would take the bot for. It tries again by itself.`;
      }),
    );
    return problems.filter((problem) => problem !== null);
  }
}
