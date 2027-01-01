import { describe, expect, test } from "bun:test";
import type { Message } from "@opsbot-desk/server/api";
import { withMessage } from "./desk.ts";
import { isMarkdown, isReadable, nameIn } from "./file.ts";
import { age, took, when } from "./format.ts";
import { partsOf, webAddress } from "./rich.ts";
import { cn } from "./utils.ts";

const local = (...at: [number, number, number, number, number]) => new Date(...at);
const now = local(2026, 11, 31, 9, 10).getTime();

describe("files", () => {
  const TEXT = "text/plain; charset=utf-8";
  test.each([
    [TEXT, 1024 * 1024, true],
    [TEXT, 1024 * 1024 + 1, false],
    ["text/html", 10, false],
    ["application/octet-stream", 10, false],
    ["application/pdf", 10, false],
  ])("%s of %d bytes is read on the page: %p", (type, size, readable) => {
    expect(isReadable({ type, size })).toBe(readable);
  });
  test("only Markdown is drawn as Markdown", () => {
    expect(["a.md", "A.MD", "a.md.txt", "md"].map(isMarkdown)).toEqual([true, true, false, false]);
  });
  test("the name comes from the header the server sends", () => {
    expect(nameIn("inline; filename*=UTF-8''t%C3%A4g%20_1_.md")).toBe("täg _1_.md");
    expect(nameIn(null)).toBe("File");
  });
});

describe("times", () => {
  test.each([
    [local(2026, 11, 31, 9, 10), "now", "just now"],
    [local(2026, 11, 31, 8, 58), "12m", "8:58 am"],
    [local(2026, 11, 30, 20, 2), "13h", "yesterday, 8:02 pm"],
    [local(2026, 11, 29, 17, 15), "1d", "Tuesday, 5:15 pm"],
    [local(2026, 10, 3, 12, 0), "57d", "Nov 3, 12:00 pm"],
    [local(2025, 11, 31, 12, 0), "364d", "Dec 31, 2025, 12:00 pm"],
  ])("%p", (at, short, long) => {
    expect(age(at.toISOString(), now)).toBe(short);
    expect(when(at.toISOString(), now)).toBe(long);
  });
  test("a clock a little behind the server does not show the future", () => {
    expect(when(new Date(now + 5000).toISOString(), now)).toBe("just now");
  });
  test.each([
    [0, "0:01"],
    [9, "0:09"],
    [1310, "21:50"],
    [3723, "1:02:03"],
  ])("%d seconds took %s", (seconds, text) => {
    expect(took(new Date(now).toISOString(), new Date(now + seconds * 1000).toISOString())).toBe(
      text,
    );
  });
});

describe("words", () => {
  test("bold, code, links and addresses", () => {
    expect(partsOf("**Yes**: run `ls`, see [the page](https://example.com/a).")).toEqual([
      { kind: "bold", text: "Yes" },
      { kind: "text", text: ": run " },
      { kind: "code", text: "ls" },
      { kind: "text", text: ", see " },
      { kind: "link", text: "the page", href: "https://example.com/a" },
      { kind: "text", text: "." },
    ]);
  });
  test("an address ends before the punctuation around it", () => {
    expect(partsOf("(see https://example.com/a_(b)).")).toEqual([
      { kind: "text", text: "(see " },
      { kind: "link", text: "https://example.com/a_(b)", href: "https://example.com/a_(b)" },
      { kind: "text", text: ")." },
    ]);
  });
  test("a fenced block keeps what is in it as it is", () => {
    expect(partsOf("Run:\n```sh\nls **x**\n```\nDone")).toEqual([
      { kind: "text", text: "Run:" },
      { kind: "block", text: "ls **x**" },
      { kind: "text", text: "Done" },
    ]);
  });
  test.each(["[x](javascript:alert(1))", "<b>hi</b>", "2 * 3 * 4", "a ** b"])(
    "%p stays text",
    (text) => {
      expect(partsOf(text)).toEqual([{ kind: "text", text }]);
    },
  );
});

describe("hostile text is read in one pass", () => {
  // Each of these took seconds at the longest a message may be.
  test.each([
    ["an address and closing brackets", `http://${")".repeat(20_000)}`],
    ["closing brackets and full stops", `http://a${").".repeat(10_000)}`],
    ["opening brackets", "[".repeat(20_000)],
    ["links with no end", "[x](http://a".repeat(1600)],
    ["fences with no end", "```x\n".repeat(4000)],
  ])("%s", (_, text) => {
    const started = performance.now();
    const parts = partsOf(text);
    expect(performance.now() - started).toBeLessThan(300);
    // Nothing is lost on the way, whatever it was taken for.
    expect(parts.map((part) => part.text).join("").length).toBeGreaterThan(text.length / 3);
  });
});

test("an address the browser cannot read is no link", () => {
  for (const text of [
    "https://[",
    "http://)))",
    "[x](https://[)",
    `https://a.b/${"c".repeat(2000)}`,
  ]) {
    expect(partsOf(text)).toEqual([{ kind: "text", text }]);
  }
  expect(webAddress("https://[")).toBeNull();
  expect(webAddress("javascript:alert(1)")).toBeNull();
  expect(webAddress("https://example.com/hut")?.hostname).toBe("example.com");
});

test("a fence may close at the end of a line, hold nothing, or never close", () => {
  expect(partsOf("a\n```js\nx\n\ny```\nb")).toEqual([
    { kind: "text", text: "a" },
    { kind: "block", text: "x\n\ny" },
    { kind: "text", text: "b" },
  ]);
  expect(partsOf("```\n```")).toEqual([{ kind: "block", text: "" }]);
  expect(partsOf("```\nx")).toEqual([{ kind: "text", text: "```\nx" }]);
});

const message = (id: string, text: string) => ({ id, text }) as Message;

test("a changed message takes the place of its older self", () => {
  const messages = [message("a", "1"), message("b", "2")];
  expect(withMessage(messages, message("a", "3")).map((m) => m.text)).toEqual(["3", "2"]);
  expect(withMessage(messages, message("c", "4")).map((m) => m.id)).toEqual(["a", "b", "c"]);
});

test("a type size and a color of the design can stand together", () => {
  expect(cn("text-hint text-muted", "text-ink")).toBe("text-hint text-ink");
});
