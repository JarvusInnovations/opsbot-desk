/*
 * Which pull request or issue an address names, and how it is named in turn. The page uses this
 * file as well, so both sides take the same addresses for references. It imports nothing.
 */

export type ReferenceType = "pr" | "issue";

/** A pull request or an issue at GitHub. The two share the numbers of their repository. */
export interface Item {
  /** `owner/repository`, as it was written. */
  repo: string;
  number: number;
  /** What the address says it is. GitHub may know better. */
  type: ReferenceType;
}

const HOSTS = new Set(["github.com", "www.github.com"]);
const PATH =
  /^\/([A-Za-z\d](?:[A-Za-z\d-]{0,38}))\/([\w.-]{1,100})\/(pull|issues)\/([1-9]\d{0,8})(?:\/|$)/;

/** The item an address leads to, or to a part of, such as a comment. Null for any other address. */
export function itemAt(address: string): Item | null {
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) return null;
  const { host, username, password, pathname } = new URL(address);
  if (!HOSTS.has(host) || username || password) return null;
  const [, owner, name, kind, number] = PATH.exec(pathname) ?? [];
  if (!owner || !name) return null;
  return {
    repo: `${owner}/${name}`,
    number: Number(number),
    type: kind === "pull" ? "pr" : "issue",
  };
}

/**
 * The one way to write an item where a program names it: its plain address, and nothing around it.
 * The worker hook of the skill finds the same in a report.
 */
export const ITEM_ADDRESS = String.raw`^https://github\.com/[A-Za-z\d][A-Za-z\d-]{0,38}/(?!\.{1,2}/)[\w.-]{1,100}/(?:pull|issues)/[1-9]\d{0,8}$`;
/** `owner/repository`, by the same rule. */
export const REPO = String.raw`^[A-Za-z\d][A-Za-z\d-]{0,38}/(?!\.{1,2}$)[\w.-]{1,100}$`;

/** The same for every way to write one item. GitHub does not tell upper case from lower. */
export const keyOf = ({ repo, number }: Pick<Item, "repo" | "number">): string =>
  `${repo.toLowerCase()}#${number}`;

/** What an item is called: `TRAIL PR#12`, `TRAIL#12`, or the same with `owner/repository`. */
export const nameOf = (
  { repo, number, type }: Item,
  /** The deployment's own name for the repository. */
  tag: string | null = null,
): string => `${tag ?? repo}${type === "pr" ? " PR" : ""}#${number}`;
