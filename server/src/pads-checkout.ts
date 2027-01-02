import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Repository, openRepo } from "gitsheets";

/*
 * Pads in the bot's own checkout, as a Desk keeps them that names no remote of the bot's repository
 * (DESK_PADS_REPO). It is there so that an update changes nothing for such a Desk, and it goes with plan
 * mirror-removal. The server commits to the branch of the pads and to nothing else there: not to the
 * checked-out files, not to the index, and not to a remote. A script of the skill pushes the branch.
 */

/** Why there are no pads in the repository, for the person and for `status`. */
export class CheckoutProblem extends Error {}

/** One git command on the repository. It has no part in the server's own git settings. */
async function git(gitDir: string, ...args: string[]): Promise<{ ok: boolean; out: string }> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const child = Bun.spawn(["git", `--git-dir=${gitDir}`, ...args], {
    env: { ...env, GIT_OPTIONAL_LOCKS: "0" },
    stdout: "pipe",
    stderr: "ignore",
  });
  const out = await new Response(child.stdout).text();
  return { ok: (await child.exited) === 0, out: out.trim() };
}

/** The git directory that a checkout's worktrees share, or the path when it is one. Null: there is none. */
async function gitDirOf(path: string): Promise<string | null> {
  const own = existsSync(join(path, ".git")) ? join(path, ".git") : path;
  const { ok, out } = await git(own, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return ok ? out : null;
}

/** The commit that a branch of a checkout is at, and nothing else of it. Null: there is none. */
export async function headIn(path: string, branch: string): Promise<string | null> {
  const dir = await gitDirOf(path);
  const head = dir && (await git(dir, "rev-parse", "--verify", `refs/heads/${branch}^{commit}`));
  return head && head.ok ? head.out : null;
}

export class Checkout {
  readonly #path: string;
  readonly #branch: string;
  #repo: Repository | null = null;
  /** Saves go one after another. */
  #turn: Promise<unknown> = Promise.resolve();

  constructor(path: string, branch: string) {
    this.#path = path;
    this.#branch = branch;
  }

  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(work);
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /** What a command on the repository prints. Null: it failed. */
  async ask(...args: string[]): Promise<string | null> {
    if (!this.#repo) return null;
    const { ok, out } = await git(this.#repo.gitDir, "-c", "log.showSignature=false", ...args);
    return ok ? out : null;
  }

  /** gitsheets on the branch, after a look at whether it can be written to, each time. */
  async open(): Promise<Repository> {
    this.#repo ??= await this.#opening();
    await this.#checkBranch(this.#repo);
    return this.#repo;
  }

  async #opening(): Promise<Repository> {
    const gitDir = await gitDirOf(this.#path);
    if (!gitDir) throw new CheckoutProblem(`There is no git repository at ${this.#path}.`);
    // Before gitsheets looks, which does not open a branch that only the remote has.
    await this.#fromRemote(gitDir);
    return openRepo({ gitDir, branch: this.#branch, submodule: null });
  }

  /** Nobody may have the branch checked out. */
  async #checkBranch(repo: Repository): Promise<void> {
    const branch = this.#branch;
    const ref = `refs/heads/${branch}`;
    const { out: trees } = await git(repo.gitDir, "worktree", "list", "--porcelain");
    if (trees.split("\n").includes(`branch ${ref}`)) {
      throw new CheckoutProblem(
        `The branch ${branch} is checked out in the bot's repository. Check out another one there, or name another branch in DESK_PADS_BRANCH.`,
      );
    }
    if (await repo.resolveRef(ref)) return;
    // Git keeps branches as files, so one cannot be in the place of another's folder.
    for (let cut = branch.indexOf("/"); cut > 0; cut = branch.indexOf("/", cut + 1)) {
      const above = branch.slice(0, cut);
      if (await repo.resolveRef(`refs/heads/${above}`)) {
        throw new CheckoutProblem(
          `The repository has a branch ${above}, so it cannot have one called ${branch}. Name another one in DESK_PADS_BRANCH.`,
        );
      }
    }
    await this.#fromRemote(repo.gitDir);
  }

  /** On a new host only the remote may have the branch. A new one here would part from it for good. */
  async #fromRemote(gitDir: string): Promise<void> {
    const theirs = await git(
      gitDir,
      "rev-parse",
      "--verify",
      `refs/remotes/origin/${this.#branch}`,
    );
    if (!theirs.ok) return;
    const none = "0".repeat(theirs.out.length);
    // The last argument: only while there is none.
    await git(gitDir, "update-ref", `refs/heads/${this.#branch}`, theirs.out, none);
  }
}
