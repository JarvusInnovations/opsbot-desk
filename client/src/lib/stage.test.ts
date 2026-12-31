import { describe, expect, test } from "bun:test";
import type { Message, Presence, Stage } from "@opsbot-desk/server/api";
import { isOlder } from "./desk.ts";
import { presenceLine, stageLine } from "./stage.ts";

const at = (hour: number, minute = 0) => new Date(2026, 0, 5, hour, minute).toISOString();
const now = Date.parse(at(14, 30));

const presence = (change: Partial<Presence> = {}): Presence => ({
  state: "working",
  text: null,
  since: at(14, 10),
  heard_at: at(14, 20),
  stale_at: at(14, 50),
  ...change,
});

describe("the line at the top", () => {
  test.each<[Presence | null, string]>([
    [null, "Robin has not said yet what it is doing"],
    [presence(), "Robin is working since 2:10 pm"],
    [
      presence({ text: "Checking the backups" }),
      "Robin is working since 2:10 pm · Checking the backups",
    ],
    [presence({ state: "idle" }), "Robin is idle since 2:10 pm"],
    [presence({ state: "asleep", since: at(-2) }), "Robin is asleep since yesterday, 10:00 pm"],
    [presence({ stale_at: at(14, 30) }), "Robin has not been heard from since 2:20 pm"],
  ])("%#", (given, words) => {
    expect(presenceLine(given, "Robin", now)).toBe(words);
  });
});

describe("the line under a message", () => {
  const line = (name: Stage | null, given: Presence | null, sent = at(14, 15)) =>
    stageLine({ stage: name && { name, at: sent }, created_at: sent }, given, "Robin", now);
  test.each<[Stage | null, Presence | null, string | null]>([
    [null, presence(), null],
    ["sent", null, "Sent"],
    ["delivered", presence({ state: "idle" }), "Delivered"],
    ["waiting", presence(), "Waiting: Robin is working on something else"],
    [
      "waiting",
      presence({ text: "Checking the backups" }),
      "Waiting: Robin is working on something else · Checking the backups",
    ],
    ["waiting", presence({ state: "asleep" }), "Waking Robin"],
    ["waiting", presence({ state: "idle" }), "Waiting: Robin gets to this next"],
    ["waiting", presence({ since: at(14, 16) }), "Waiting: Robin gets to this next"],
    [
      "waiting",
      presence({ stale_at: at(14, 25) }),
      "Waiting: Robin has not been heard from since 2:20 pm",
    ],
    ["reading", presence(), "Robin is reading this"],
    ["reading", presence({ state: "idle" }), "Robin has read this"],
  ])("%p, %#", (stage, given, words) => {
    expect(line(stage, given)).toBe(words);
  });
});

const copy = (name: Stage) => ({ stage: { name, at: at(14) }, run: null }) as Message;

test("a message that comes back late does not go back a stage", () => {
  expect(isOlder(copy("delivered"), copy("reading"))).toBe(true);
  expect(isOlder(copy("reading"), copy("waiting"))).toBe(false);
  expect(isOlder(copy("reading"), copy("reading"))).toBe(false);
});
