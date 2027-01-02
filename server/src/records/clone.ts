import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { privateDir } from "../private.ts";
import { FIRST_LIMIT_MS, Git, GitProblem, type Remote } from "./git.ts";

/*
 * The server's own clone of the bot's repository, which it pulls and pushes (specs/architecture.md, The
 * bot's records). It is bare: no file of it is ever written out, so nothing in it can be a link that
 * leads elsewhere, a hook or a filter. The bot's working checkout is never opened.
 */

export interface CloneConfig extends Remote {
  branch: string;
  /** The branch the person's pads are on. */
  pads: string;
}

const NAME = "records.git";
const MARK = "desk.remote";

const local = (branch: string) => `refs/heads/${branch}`;
const remote = (branch: string) => `refs/remotes/origin/${branch}`;

export class Clone {
  readonly #config: CloneConfig;
  readonly git: Git;
  #made: Promise<void> | null = null;
  #turn: Promise<unknown> = Promise.resolve();
  /** What talks to the remote, one after another, so that none sets back what another one learned. */
  #line: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, config: CloneConfig) {
    this.#config = config;
    this.git = new Git(join(dataDir, NAME));
  }

  get dir(): string {
    return this.git.dir;
  }

  get branch(): string {
    return this.#config.branch;
  }

  /** Work on the clone's own branches, one piece after another. It never waits for the network. */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(work);
    this.#turn = turn.catch(() => {});
    return turn;
  }

  /** Makes the clone's directory the first time. One of another remote is put aside and kept. */
  make(): Promise<void> {
    this.#made ??= this.#make().catch((error: unknown) => {
      this.#made = null;
      throw error;
    });
    return this.#made;
  }

  async #make(): Promise<void> {
    const { url, branch } = this.#config;
    if (existsSync(this.dir)) {
      privateDir(this.dir);
      const of = (await this.git.ask("config", "--local", "--get", MARK))?.trim();
      if (of === url) return;
      renameSync(this.dir, `${this.dir}-before-${Date.now()}`);
    }
    privateDir(this.dir);
    // No template, which could bring hooks. Its files are for the server's user alone.
    await this.git.do(
      "init",
      "--quiet",
      "--bare",
      "--template=",
      "--shared=0600",
      `--initial-branch=${branch}`,
      this.dir,
    );
    // For gitsheets, which runs git on it with no settings of its own.
    await this.git.do("config", "--local", "core.hooksPath", "/dev/null");
    await this.git.do("config", "--local", "core.attributesFile", "/dev/null");
    // Last, so that one that was cut off is made again.
    await this.git.do("config", "--local", MARK, url);
  }

  /** Takes in what the remote has. Only what the clone knows of the remote moves. */
  async fetch(): Promise<void> {
    await this.make();
    const { branch, pads } = this.#config;
    await this.#inLine([
      "fetch",
      "--quiet",
      "--prune",
      "--no-tags",
      "--no-write-fetch-head",
      this.#config.url,
      `+${local(branch)}:${remote(branch)}`,
      // A branch that may not be there yet can only be asked for with a pattern.
      `+${local(pads)}*:${remote(pads)}*`,
    ]);
  }

  #inLine(args: string[], then?: () => Promise<unknown>): Promise<void> {
    const turn = this.#line.then(async () => {
      const isFirst = !(await this.theirs(this.branch));
      await this.git.talk(this.#config, args, isFirst ? FIRST_LIMIT_MS : undefined);
      await then?.();
    });
    this.#line = turn.catch(() => {});
    return turn;
  }

  /** Sends a commit on. Throws a `behind` when the remote has gone on, and never overwrites that. */
  async push(commit: string, branch: string): Promise<void> {
    await this.#inLine(
      [
        "push",
        "--quiet",
        "--porcelain",
        "--no-verify",
        this.#config.url,
        `${commit}:${local(branch)}`,
      ],
      () => this.git.do("update-ref", remote(branch), commit),
    );
  }

  async #commit(ref: string): Promise<string | null> {
    const found = await this.git.ask("rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
    return found?.trim() || null;
  }

  ours = (branch: string): Promise<string | null> => this.#commit(local(branch));
  theirs = (branch: string): Promise<string | null> => this.#commit(remote(branch));

  /** Moves a branch of the clone's. */
  async move(branch: string, commit: string): Promise<void> {
    await this.git.do("update-ref", local(branch), commit);
  }

  async isAncestor(commit: string, of: string): Promise<boolean> {
    return (await this.git.ask("merge-base", "--is-ancestor", commit, of)) !== null;
  }

  /** The commits of a branch that another commit does not have, the oldest first. */
  async since(from: string, to: string): Promise<string[]> {
    const found = await this.git.do("rev-list", "--reverse", `${from}..${to}`);
    return found.split("\n").filter(Boolean);
  }

  /** Every file below a folder: its path, its blob and its mode. */
  async files(
    commit: string,
    folder: string,
  ): Promise<{ path: string; blob: string; mode: string }[]> {
    const found = await this.git.ask(
      "ls-tree",
      "-r",
      "-z",
      "--full-tree",
      commit,
      "--",
      `${folder}/`,
    );
    return (found ?? "").split("\0").flatMap((line) => {
      const [, mode, kind, blob, path] = /^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/s.exec(line) ?? [];
      return mode && kind === "blob" && blob && path ? [{ path, blob, mode }] : [];
    });
  }

  /** The paths a commit changed against the one before it. */
  async changed(commit: string): Promise<string[]> {
    const args = ["diff-tree", "-r", "-z", "--no-commit-id", "--name-only", "--no-renames", commit];
    return (await this.git.do(...args)).split("\0").filter(Boolean);
  }
}

export { GitProblem };
