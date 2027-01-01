import MarkdownIt, { type Env, type Token } from "markdown-it";
import { isLinkable } from "./address.ts";

/*
 * Reads Markdown into a tree: CommonMark, with tables, strikethrough, task lists and bare
 * addresses. It never makes HTML. React puts the tree on the page (Markdown.tsx), so what the
 * words hold can only ever be words, and HTML in them is shown as typed.
 *
 * It reads in two steps, because a file can be long. The blocks come first, in one quick pass. The
 * words of a block are read when that block is drawn.
 */

export interface Node {
  /** What it is, by the parser's own name: "heading", "list_item", "text". */
  kind: string;
  /** The element the parser would make. */
  tag: string;
  text: string;
  children: Node[];
  href?: string;
  /** On a link that is only its address, and has no words of its own. */
  bare?: boolean;
  start?: number;
  align?: "center" | "right";
  /** On a list item that is a task. */
  done?: boolean;
  /** On a paragraph in a list without gaps: its words stand in the item itself. */
  tight?: boolean;
}

export interface Document {
  blocks: Node[];
  env: Env;
}

/** Deeper than this, marks are left out and their words stay. A browser cannot lay out thousands. */
const DEEPEST = 100;
/** A single paragraph longer than this is no longer prose, and is shown as typed. */
const LONGEST_WORDS = 100_000;

function parser() {
  const markdown = new MarkdownIt({ html: false, linkify: true });
  // Any link this refuses stays as it was typed, its address in sight.
  markdown.validateLink = isLinkable;
  // Only an address written out in full is a link. "notes.md" is a file and not a site.
  markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
  return markdown;
}
const words = parser();
const blocks = parser();
blocks.core.ruler.disable(["inline", "linkify", "text_join"]);

function node(token: Token): Node {
  const made: Node = {
    kind: token.type.replace(/_open$/u, ""),
    tag: token.tag,
    text: token.content,
    children: [],
  };
  const href = token.attrGet(token.type === "image" ? "src" : "href");
  if (href) {
    made.href = String(href);
  }
  if (token.info === "auto") {
    made.bare = true;
  }
  const start = token.attrGet("start");
  if (start !== null) {
    made.start = Number(start);
  }
  const align = /center|right/u.exec(String(token.attrGet("style") ?? ""))?.[0];
  if (align) {
    made.align = align as "center" | "right";
  }
  if (token.hidden) {
    made.tight = true;
  }
  if (token.type === "image") {
    made.children = tree(token.children ?? []);
  }
  return made;
}

/** The parser gives a flat list with an opening and a closing for each thing. */
function tree(tokens: Token[]): Node[] {
  const top: Node[] = [];
  const open: Node[][] = [top];
  for (const token of tokens) {
    if (token.nesting < 0) {
      open.pop();
      continue;
    }
    const into = open.at(-1) ?? top;
    if (token.nesting > 0 && open.length > DEEPEST) {
      open.push(into);
      continue;
    }
    const made = node(token);
    into.push(made);
    if (token.nesting > 0) {
      open.push(made.children);
    }
  }
  return top;
}

/** A list item that begins with [ ] or [x] is a task, and the brackets become its box. */
function markTasks(nodes: Node[]) {
  for (const item of nodes) {
    const first = item.kind === "list_item" ? item.children[0] : undefined;
    const line = first?.kind === "paragraph" ? first.children[0] : undefined;
    const box = line && /^\[(?<mark>[ xX])\]\s+(?=\S)/u.exec(line.text);
    if (line && box) {
      item.done = box.groups?.mark !== " ";
      line.text = line.text.slice(box[0].length);
    }
    markTasks(item.children);
  }
}

export function readDocument(text: string): Document {
  const env: Env = {};
  const top = tree(blocks.parse(text, env));
  markTasks(top);
  return { blocks: top, env };
}

/** The marks inside one run of words. The document's env holds what its links refer to. */
export function readWords(text: string, env: Env): Node[] {
  if (text.length > LONGEST_WORDS) {
    return [{ kind: "text", tag: "", text, children: [] }];
  }
  return tree(words.parseInline(text, env)[0]?.children ?? []);
}

/** The words alone, for what a picture is called. */
export const plain = (nodes: Node[]): string =>
  nodes.map((part) => part.text || plain(part.children)).join("");
