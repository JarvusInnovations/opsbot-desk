import { describe, expect, test } from "bun:test";
import type { Message } from "@opsbot-desk/server/api";
import { isLinkable, webAddress } from "./address.ts";
import { withMessage } from "./desk.ts";
import { isMarkdown, isReadable, nameIn } from "./file.ts";
import { age, took, when } from "./format.ts";
import { kindOf, openedIn, withOpened } from "./opened.ts";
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

describe("what is open over the thread", () => {
  const ID = "0123456789abcdef0123";
  const file = { id: ID, type: "application/octet-stream", size: 10, image: false };
  test.each([
    [{ ...file, name: "a.png", type: "image/png", image: true }, "picture"],
    [{ ...file, name: "a.html" }, "html"],
    [{ ...file, name: "A.HTM" }, "html"],
    [{ ...file, name: "a.md", type: "text/plain; charset=utf-8" }, "file"],
    [{ ...file, name: "a.svg" }, null],
    [{ ...file, name: "a.html.zip" }, null],
    [{ ...file, name: "a.pdf", type: "application/pdf" }, null],
  ])("%p is shown as %p", (attached, kind) => {
    expect(kindOf(attached)).toBe(kind as ReturnType<typeof kindOf>);
  });
  test("is one thing in the address, beside the rest of it", () => {
    const at = withOpened(new URLSearchParams(`m=1&file=${ID}`), { kind: "page", id: ID });
    expect(at.toString()).toBe(`m=1&page=${ID}`);
    expect(openedIn(at)).toEqual({ kind: "page", id: ID });
    expect(withOpened(at, null).toString()).toBe("m=1");
  });
  test("is never more than an id", () => {
    for (const id of ["", "../api/me", `${ID}/..`, "https://a.example"]) {
      expect(openedIn(new URLSearchParams({ html: id }))).toBeNull();
    }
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

test("an address the browser cannot read is no link", () => {
  for (const text of ["https://[", `https://a.b/${"c".repeat(2000)}`]) {
    expect(webAddress(text)).toBeNull();
    expect(isLinkable(text)).toBe(false);
  }
  expect(webAddress("javascript:alert(1)")).toBeNull();
  expect(webAddress("mailto:sam@example.com")).toBeNull();
  expect(isLinkable("mailto:sam@example.com")).toBe(true);
  expect(webAddress("https://example.com/hut")?.hostname).toBe("example.com");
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
