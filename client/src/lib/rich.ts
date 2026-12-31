/*
 * The little of Markdown a chat message uses: fenced code, `code`, **bold**, [links](https://…)
 * and bare addresses. Everything else stays as typed. This only cuts text into parts; React puts
 * them on the page, so nothing in a message is ever HTML.
 */

export type Part =
  | { kind: "text" | "bold" | "code" | "block"; text: string }
  | { kind: "link"; text: string; href: string };

const INLINE =
  /`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*|\[(?<label>[^\]\n]+)\]\((?<href>https?:\/\/[^\s)]+)\)|(?<url>https?:\/\/[^\s<>"]+)/gu;
const FENCE = /^```[^\n]*\n(?<block>[\s\S]*?)\n?```[ \t]*$/gmu;

/** Punctuation after a bare address belongs to the sentence, and so does an unmatched bracket. */
function trimUrl(url: string): string {
  let end = url.replace(/[.,;:!?'"]+$/u, "");
  while (end.endsWith(")") && end.split(")").length > end.split("(").length) {
    end = end.slice(0, -1).replace(/[.,;:!?'"]+$/u, "");
  }
  return end;
}

function inline(text: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  const plain = (to: number) => {
    if (to > at) {
      parts.push({ kind: "text", text: text.slice(at, to) });
    }
  };
  for (const match of text.matchAll(INLINE)) {
    const { code, bold, label, href, url } = match.groups ?? {};
    plain(match.index);
    at = match.index + match[0].length;
    if (code) {
      parts.push({ kind: "code", text: code });
    } else if (bold) {
      parts.push({ kind: "bold", text: bold });
    } else if (label && href) {
      parts.push({ kind: "link", text: label, href });
    } else if (url) {
      const trimmed = trimUrl(url);
      parts.push({ kind: "link", text: trimmed, href: trimmed });
      at = match.index + trimmed.length;
    }
  }
  plain(text.length);
  return parts;
}

export function partsOf(text: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (const match of text.matchAll(FENCE)) {
    parts.push(...inline(text.slice(at, match.index).replace(/\n$/u, "")));
    parts.push({ kind: "block", text: match.groups?.block ?? "" });
    at = match.index + match[0].length;
    if (text[at] === "\n") {
      at += 1;
    }
  }
  parts.push(...inline(text.slice(at)));
  return parts;
}
