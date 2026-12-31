/*
 * The little of Markdown a chat message uses: fenced code, `code`, **bold**, [links](https://…)
 * and bare addresses. Everything else stays as typed. This only cuts text into parts; React puts
 * them on the page, so nothing in a message is ever HTML.
 */

export type Part =
  | { kind: "text" | "bold" | "code" | "block"; text: string }
  | { kind: "link"; text: string; href: string };

/** An address longer than this is left as text, and a label longer than this is no label. */
const LONGEST_ADDRESS = 2000;
// The caps keep a run of brackets from being read to the end of the message again at each one.
const INLINE =
  /`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*|\[(?<label>[^\]\n]{1,300})\]\((?<href>https?:\/\/[^\s)]{1,2000})\)|(?<url>https?:\/\/[^\s<>"]+)/gu;
const FENCE = "```";
const PUNCTUATION = new Set(".,;:!?'\"");

/** The address as the browser reads it. Null when it reads none, so it is not made a link. */
export function webAddress(text: string): URL | null {
  return text.length <= LONGEST_ADDRESS && /^https?:/iu.test(text) && URL.canParse(text)
    ? new URL(text)
    : null;
}

/** Punctuation after a bare address belongs to the sentence, and so does an unmatched bracket. */
function trimUrl(url: string): string {
  let unmatched = 0;
  for (const character of url) {
    unmatched += character === ")" ? 1 : character === "(" ? -1 : 0;
  }
  let end = url.length;
  for (; end > 0; end -= 1) {
    const last = url[end - 1] ?? "";
    if (last === ")" && unmatched > 0) {
      unmatched -= 1;
    } else if (!PUNCTUATION.has(last)) {
      break;
    }
  }
  return url.slice(0, end);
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
    const address = href ?? (url && trimUrl(url));
    if (address && !webAddress(address)) {
      continue;
    }
    plain(match.index);
    at = match.index + match[0].length;
    if (code) {
      parts.push({ kind: "code", text: code });
    } else if (bold) {
      parts.push({ kind: "bold", text: bold });
    } else if (label && href) {
      parts.push({ kind: "link", text: label, href });
    } else if (address) {
      parts.push({ kind: "link", text: address, href: address });
      at = match.index + address.length;
    }
  }
  plain(text.length);
  return parts;
}

const closes = (line: string) => line.trimEnd().endsWith(FENCE);

/** Cuts the fenced blocks out, reading each line once. A fence with no end is only text. */
export function partsOf(text: string): Part[] {
  const parts: Part[] = [];
  const lines = text.split("\n");
  const lastClose = lines.findLastIndex(closes);
  let from = 0;
  for (let at = 0; at < lastClose; at += 1) {
    if (lines[at]?.startsWith(FENCE)) {
      let end = at + 1;
      while (!closes(lines[end] ?? "")) {
        end += 1;
      }
      const tail = (lines[end] ?? "").trimEnd().slice(0, -FENCE.length);
      parts.push(...inline(lines.slice(from, at).join("\n")));
      parts.push({
        kind: "block",
        text: [...lines.slice(at + 1, end), ...(tail ? [tail] : [])].join("\n"),
      });
      from = end + 1;
      at = end;
    }
  }
  parts.push(...inline(lines.slice(from).join("\n")));
  return parts;
}
