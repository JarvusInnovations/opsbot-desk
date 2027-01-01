import { type Stats, existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import type { FastifyRequest } from "fastify";
import type { Config } from "./config.ts";

/*
 * Whether the bot is kept from answering as the person. Approvals are offered only when every check
 * here passes, and each that fails says what to change.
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

/** Membership in one of these is as good as being root, with no password asked. */
const AS_GOOD_AS_ROOT = new Set(["root", "docker", "lxd", "incus", "incus-admin", "disk"]);
const HOW = "The skill’s SKILL.md says how to set them apart, under “Turn approvals on”.";

function run(...args: string[]): string | null {
  const { exitCode, stdout } = Bun.spawnSync(["id", ...args], { stderr: "ignore" });
  return exitCode === 0 ? stdout.toString().trim() : null;
}

export function findUser(name: string): BotUser | null {
  // "--" is not known everywhere, so a name that looks like a flag is refused.
  if (name.startsWith("-")) return null;
  const uid = run("-u", name);
  const groups = run("-G", name);
  if (uid === null || groups === null) return null;
  return {
    name,
    uid: Number(uid),
    groups: groups.split(/\s+/).map(Number),
    groupNames: (run("-Gn", name) ?? "").split(/\s+/),
  };
}

/** Whether a user may change a file, or what a directory holds. */
function mayWrite(stats: Stats, user: BotUser): boolean {
  if (stats.uid === user.uid) return true;
  if (stats.mode & 0o002) return true;
  return Boolean(stats.mode & 0o020) && user.groups.includes(stats.gid);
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
    if (mayWrite(stats, user) && !sticky) return dir;
  }
  return null;
}

/** The first thing at or under a path, or above it, that the user could change. */
export function firstWritable(path: string, user: BotUser, deep = true): string | null {
  const real = realpathSync(path);
  const loose = looseAbove(real, user);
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
    if (mayWrite(stats, user)) return at;
    if (stats.isDirectory() && (deep || at === real)) {
      for (const name of readdirSync(at)) if (name !== ".git") stack.push(join(at, name));
    }
  }
  return null;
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

/** Everything that can be read off this host without asking the proxy. */
export function problemsHere(
  config: Config,
  options: { uid?: number; find?: (name: string) => BotUser | null; app?: string } = {},
): string[] {
  const { botUser, socket, repo } = config.approvals;
  const uid = options.uid ?? process.getuid?.() ?? -1;
  if (config.auth.kind === "dev") {
    return ["This is development mode, which lets everything on this machine in as you."];
  }
  if (!botUser) {
    return [
      `The Desk and the bot run as the same user of this host, so the bot could answer as you. ${HOW}`,
    ];
  }
  const user = (options.find ?? findUser)(botUser);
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
  const look = (what: string, path: string, deep: boolean) => {
    try {
      const found = firstWritable(path, user, deep);
      if (found) problems.push(`The bot’s user can change ${what}: ${found}.`);
    } catch (error) {
      problems.push(`Whether the bot’s user can change ${what} is not known: ${said(error)}.`);
    }
  };
  if (!socket) {
    problems.push(
      "DESK_SOCKET is not set, so the Desk listens for you on a port that any program on this host can reach.",
    );
  } else if (!isShutOff(socket, user)) {
    problems.push(
      `The bot’s user can reach the Desk’s socket for you. Put it in a directory that only the Desk’s user can open: ${dirname(socket)}.`,
    );
  } else {
    look("the directory of the Desk’s socket for you", dirname(socket), false);
  }
  look("the Desk’s program", options.app ?? join(import.meta.dir, "../.."), true);
  look("the program that runs it", process.execPath, false);
  if (existsSync(config.clientDir)) look("the Desk’s page", config.clientDir, true);
  look("the Desk’s data", config.dataDir, false);
  // A link put there by the bot would have the server write somewhere else.
  for (const file of [config.tokenFile, config.wakeFile]) {
    if (file && existsSync(dirname(file)))
      look("where the Desk writes for the bot", dirname(file), false);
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
    look("the repository for the records", repo, false);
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
