/*
 * The body of a pad, line by line: a plain nested list, where two spaces are a level. Only what the
 * server has to know of it. The editor writes it.
 */

export interface OutlineLine {
  /** From 1. */
  line: number;
  /** From 0. */
  depth: number;
  kind: "bullet" | "open" | "done";
  /** What stands after the bullet and the box, as it is. */
  text: string;
}

const LINE = /^( *)-(?: (?:\[([ xX])\](?: |$))?(.*)|)$/;

/** The lines of a body. One that is no line of a list, from another editor, counts as a bullet. */
export function readOutline(body: string): OutlineLine[] {
  return body.split("\n").map((raw, i) => {
    const [, indent, box, text = ""] = LINE.exec(raw) ?? [];
    if (indent === undefined) {
      const words = raw.trim();
      const depth = Math.floor((raw.length - raw.trimStart().length) / 2);
      return { line: i + 1, depth, kind: "bullet", text: words };
    }
    return {
      line: i + 1,
      depth: Math.floor(indent.length / 2),
      kind: box === undefined ? "bullet" : box === " " ? "open" : "done",
      text,
    };
  });
}

/** Those with text in them. An empty one is no line anybody wrote. */
export const writtenLines = (body: string): OutlineLine[] =>
  readOutline(body).filter(({ text }) => text.trim());

/** What the record says of its body. */
export function countLines(body: string): { lines: number; open_todos: number } {
  const written = writtenLines(body);
  return {
    lines: written.length,
    open_todos: written.filter(({ kind }) => kind === "open").length,
  };
}
