import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";

/*
 * Chat is the place, and its items are threads (specs/model.md, Thread). This looks at the words the
 * person and the bot read, and not at comments or names in the code.
 */

const ROOT = `${import.meta.dir}/../../..`;
const SOURCES = ["client/src", "server/src", "skills/opsbot-desk"];
const COMMENT = /^\s*(?:\/?\*|\/\/|\{\/\*|--|#(?!#))/u;
const ITEM =
  /\b(?:an?|the|this|that|its|new|another|other|no|such|every|each|more|first|older|open|unknown|archived|archive|your) chats?\b(?! screen| app| tool)|\bchat list\b/iu;
/** The list of them as a heading or a name, which starts with a capital. */
const LIST = /["'`>]Chats["'`<]|^\s*Chats\s*$/u;

const saysChat = (line: string) => !COMMENT.test(line) && (ITEM.test(line) || LIST.test(line));

describe("one conversation is called a thread", () => {
  test("in every line the person or the bot reads", () => {
    const found: string[] = [];
    for (const source of SOURCES) {
      const paths = [...new Glob("**/*").scanSync({ cwd: `${ROOT}/${source}`, onlyFiles: true })];
      expect(paths).not.toBeEmpty();
      for (const path of paths.filter((one) => !/\.test\.tsx?$/u.test(one))) {
        const lines = readFileSync(`${ROOT}/${source}/${path}`, "utf8").split("\n");
        lines.forEach(
          (line, i) => saysChat(line) && found.push(`${source}/${path}:${i + 1}: ${line.trim()}`),
        );
      }
    }
    expect(found).toEqual([]);
  });

  test.each([
    ['label="Start a new chat"', true],
    ["  Chats", true],
    ["## Start a chat yourself", true],
    ["is back in the chat list.", true],
    ['chats: "Chats",', true],
    ['name: "Chat"', false],
    ['kind: "chats"', false],
    ["<h1>Chat</h1>", false],
    ["Chat works without.", false],
    ["// Opens over the chat.", false],
  ])("%s", (line, isFound) => expect(saysChat(line)).toBe(isFound));
});
