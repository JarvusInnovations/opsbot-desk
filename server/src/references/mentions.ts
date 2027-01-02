import MarkdownIt, { type Token } from "markdown-it";
import { type Item, itemAt, keyOf } from "./address.ts";

/** Set as the page's own parser is (client/src/lib/markdown.ts), so both find the same links. */
const markdown = new MarkdownIt({ html: false, linkify: true });
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });

/** The items a message names, each once, in order. What is written as code names none. */
export function itemsIn(text: string): Item[] {
  // Most messages have no such address, and need no reading.
  if (!/github\.com\//i.test(text)) return [];
  const found = new Map<string, Item>();
  const look = (tokens: Token[]) => {
    for (const token of tokens) {
      const address = token.type === "link_open" ? token.attrGet("href") : null;
      const item = address === null ? null : itemAt(String(address));
      if (item && !found.has(keyOf(item))) found.set(keyOf(item), item);
      if (token.children) look(token.children);
    }
  };
  look(markdown.parse(text, {}));
  return [...found.values()];
}
