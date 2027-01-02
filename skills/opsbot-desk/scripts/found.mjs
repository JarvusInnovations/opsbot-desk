// What the worker hook finds in an event beside how a worker stands: the pull requests and issues its
// report names, and the branch it works on. Both are read, and nothing is run for them.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** The most the Desk takes of one worker. */
const MOST = 10;
const OWNER = String.raw`[A-Za-z\d][A-Za-z\d-]{0,38}`;
const NAME = String.raw`(?!\.{1,2}(?:/|$))[\w.-]{1,100}`;
const ITEM = new RegExp(
  String.raw`^https://github\.com/${OWNER}/${NAME}/(?:pull|issues)/[1-9]\d{0,8}$`,
);

/** The address of an item: a plain one, or `owner/repository#12`. Null for anything else. */
export function itemAddress(text) {
  if (ITEM.test(text)) return text;
  const [, repo, number] = /^([^#\s]+)#(\d+)$/.exec(text) ?? [];
  const address = `https://github.com/${repo}/pull/${number}`;
  return repo && ITEM.test(address) ? address : null;
}

/**
 * The addresses of pull requests and issues at GitHub in a report, each once, in order. Only a whole
 * address counts: not one with more after the number, and not one that is a part of another.
 */
export function addressesIn(text) {
  if (typeof text !== "string" || !text.includes("https://github.com/")) return [];
  const found = new Set();
  // What can stand around an address in a sentence, in Markdown and in code.
  for (const word of text.split(/[\s<>()[\]{}"'`|,;]+/)) {
    const address = word.replace(/^[*_~]+/, "").replace(/[*_~.:!?…]+$/, "");
    if (ITEM.test(address)) found.add(address);
    if (found.size === MOST) break;
  }
  return [...found];
}

const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

/** The address of `origin` in a file of git's settings. */
function originIn(config) {
  let isOrigin = false;
  for (const line of config.split("\n")) {
    if (/^\s*\[/.test(line)) isOrigin = /^\s*\[remote "origin"\]/.test(line);
    const [, url] = (isOrigin && /^\s*url\s*=\s*(\S+)\s*$/.exec(line)) || [];
    if (url) return url;
  }
  return "";
}

/** The repository at GitHub that an address of a remote names. What signs in with it is left out. */
export function repoAt(remote) {
  const [, repo = ""] =
    /^(?:https:\/\/(?:[^/@\s]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)(.+?)(?:\.git)?\/?$/.exec(
      remote,
    ) ?? [];
  return new RegExp(`^${OWNER}/${NAME}$`).test(repo) ? repo : null;
}

/** The checkout a directory is in: where it is, its branch, and its repository. Null for none. */
export function checkoutAt(directory) {
  for (let top = directory; ; top = dirname(top)) {
    const git = join(top, ".git");
    if (existsSync(git)) {
      // A linked worktree has a file there, which says where its own part of git's files is.
      const [, at] = statSync(git).isFile() ? (/^gitdir: (.+)$/m.exec(read(git)) ?? []) : [];
      const own = at ? resolve(top, at) : git;
      const common = resolve(own, read(join(own, "commondir")).trim() || ".");
      const head = (file) => /^ref: refs\/(?:heads|remotes\/origin)\/(\S+)$/m.exec(read(file))?.[1];
      return {
        top,
        branch: head(join(own, "HEAD")) ?? null,
        main: head(join(common, "refs/remotes/origin/HEAD")) ?? null,
        repo: repoAt(originIn(read(join(common, "config")))),
      };
    }
    if (dirname(top) === top) return null;
  }
}

/** Branches that much goes into, so that a pull request from one is not a worker's. */
const SHARED = new Set(["main", "master", "develop"]);

/**
 * The branch a worker works on, in the checkout its event happened in, or else in the one of the file it
 * writes. The bot's own checkout says nothing: most workers stand there whatever they work on. Null
 * when it cannot be told for certain.
 */
export function branchOf(directories, own) {
  const bots = own.flatMap((one) => (one && isAbsolute(one) ? (checkoutAt(one)?.top ?? []) : []));
  // Without it there is no telling the bot's own checkout from a worker's.
  if (bots.length === 0) return null;
  for (const directory of directories) {
    if (typeof directory !== "string" || !isAbsolute(directory)) continue;
    const { top, branch, main, repo } = checkoutAt(directory) ?? {};
    if (!repo || !branch || bots.includes(top) || branch === main || SHARED.has(branch)) continue;
    if (branch.length <= 200 && /^[\w][\w./+#-]*$/.test(branch)) return { repo, branch };
  }
  return null;
}
