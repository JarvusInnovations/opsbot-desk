import { readFileSync, statSync } from "node:fs";

/*
 * Git, as the server runs it on its clone of the bot's repository. Nothing that comes out of that
 * repository can have a program run: there are no hooks, no filters and no helpers, no settings but
 * those given here, and no checkout, which is where git would use any of them.
 */

export type GitTrouble =
  /** The remote could not be reached, or did not answer in time. */
  | "unreachable"
  /** The remote did not take the credential, or there is none that can be used. */
  | "refused"
  /** The remote has a commit that the clone has not. */
  | "behind"
  /** The remote has no such branch. */
  | "no_branch"
  | "failed";

/** What went wrong, in words of the server's own. What git said can have an address in it. */
export class GitProblem extends Error {
  constructor(
    readonly kind: GitTrouble,
    message: string,
  ) {
    super(message);
  }
}

const LIMIT_MS = 60_000;
/** For the first fetch, which takes in the whole history. */
export const FIRST_LIMIT_MS = 20 * 60_000;

/** Settings for every command. They go before the clone's own, which are the server's as well. */
const SETTINGS = [
  "core.hooksPath=/dev/null",
  "core.attributesFile=/dev/null",
  "core.fsmonitor=false",
  "core.askPass=",
  "credential.helper=",
  "submodule.recurse=false",
  "fetch.recurseSubmodules=false",
  "push.recurseSubmodules=no",
  "push.gpgSign=false",
  "log.showSignature=false",
  "gc.autoDetach=false",
  "maintenance.autoDetach=false",
  "http.followRedirects=false",
  "protocol.allow=never",
];

/** Of the server's own environment, only what it takes to find git and the way out. */
const KEPT = [
  "PATH",
  "TMPDIR",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  ...["http_proxy", "https_proxy", "no_proxy", "all_proxy"].flatMap((name) => [
    name,
    name.toUpperCase(),
  ]),
];

function environment(home: string): Record<string, string> {
  return {
    ...Object.fromEntries(
      KEPT.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
    ),
    LC_ALL: "C",
    // Not the user's own: git and curl look there for settings and passwords.
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
  };
}

/** The token in a file that nobody else can read, at the moment it is used. */
export function readToken(file: string): string {
  let token: string;
  try {
    if (statSync(file).mode & 0o077) {
      throw new GitProblem(
        "refused",
        "Other users of this host can open the file with the token for the bot's repository. Give it mode 600.",
      );
    }
    token = readFileSync(file, "utf8").trim();
  } catch (error) {
    if (error instanceof GitProblem) throw error;
    const { code } = error as NodeJS.ErrnoException;
    throw new GitProblem(
      "refused",
      `The file with the token for the bot's repository cannot be read (${code}).`,
    );
  }
  if (!/^[!-~]{8,500}$/.test(token)) {
    throw new GitProblem(
      "refused",
      "The file with the token for the bot's repository must hold one token and nothing else.",
    );
  }
  return token;
}

export interface Remote {
  url: string;
  tokenFile: string | null;
}

/** Said of a command that failed, from what git wrote. None of git's own words are in it. */
function troubleFrom(said: string, hasEnded: boolean): GitProblem {
  const is = (pattern: RegExp) => pattern.test(said);
  if (is(/couldn't find remote ref/i)) {
    return new GitProblem("no_branch", "The bot's remote has no such branch.");
  }
  if (is(/\[rejected\]|non-fast-forward|fetch first|cannot lock ref|incorrect old value/i)) {
    return new GitProblem("behind", "The bot pushed at the same moment.");
  }
  if (is(/\[remote rejected\]|pre-receive hook declined|protected branch/i)) {
    return new GitProblem("refused", "The bot's remote does not take a push to this branch.");
  }
  if (is(/authentication failed|could not read username|403|401|permission|access denied/i)) {
    return new GitProblem("refused", "The bot's remote does not take the token.");
  }
  if (is(/repository.*not found|404/i)) {
    return new GitProblem("refused", "The bot's remote is not there, or not for this token.");
  }
  if (is(/redirect/i)) {
    return new GitProblem("failed", "The bot's remote is at another address now.");
  }
  if (!hasEnded || is(/could not resolve|unable to access|timed out|connection|does not appear/i)) {
    return new GitProblem("unreachable", "The bot's remote cannot be reached.");
  }
  return new GitProblem("failed", "Git could not do that.");
}

/** The one way in which git is run here. With a remote, the command may talk to it and to no other. */
export class Git {
  readonly #line = new AbortController();

  constructor(readonly dir: string) {}

  /** Ends what talks to the remote, and lets nothing begin to. */
  hangUp(): void {
    this.#line.abort();
  }

  async #run(args: string[], remote: Remote | null, limit = LIMIT_MS) {
    const env = environment(this.dir);
    const settings = [...SETTINGS];
    if (remote) {
      const scheme = /^([a-z]+):\/\//.exec(remote.url)?.[1] ?? "file";
      settings.push(`protocol.${scheme}.allow=always`);
      if (remote.tokenFile) {
        // In the environment, because every user of the host can read the arguments of a program.
        const pair = Buffer.from(`x-access-token:${readToken(remote.tokenFile)}`).toString(
          "base64",
        );
        env.GIT_CONFIG_COUNT = "1";
        env.GIT_CONFIG_KEY_0 = `http.${remote.url}.extraHeader`;
        env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${pair}`;
      }
    }
    const hangUp = remote ? this.#line.signal : null;
    if (hangUp?.aborted) throw troubleFrom("", false);
    const child = Bun.spawn(
      ["git", `--git-dir=${this.dir}`, ...settings.flatMap((one) => ["-c", one]), ...args],
      // In a group of its own, because git talks to a remote through another program.
      { cwd: "/", env, stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true },
    );
    let hasEnded = true;
    const stop = () => {
      hasEnded = false;
      try {
        // All of it. What is left of it would keep what is read below from ending.
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // It is over.
      }
    };
    const timer = setTimeout(stop, limit);
    hangUp?.addEventListener("abort", stop);
    try {
      const [out, said, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { out, said, code, hasEnded };
    } finally {
      clearTimeout(timer);
      hangUp?.removeEventListener("abort", stop);
    }
  }

  /** What a command on the clone alone prints. Null: it failed. */
  async ask(...args: string[]): Promise<string | null> {
    const { out, code } = await this.#run(args, null);
    return code === 0 ? out : null;
  }

  async do(...args: string[]): Promise<string> {
    const { out, said, code, hasEnded } = await this.#run(args, null);
    if (code !== 0) throw troubleFrom(said, hasEnded);
    return out;
  }

  /** A command that talks to the remote. */
  async talk(remote: Remote, args: string[], limit?: number): Promise<void> {
    const { out, said, code, hasEnded } = await this.#run(args, remote, limit);
    if (code !== 0) throw troubleFrom(`${out}\n${said}`, hasEnded);
  }
}
