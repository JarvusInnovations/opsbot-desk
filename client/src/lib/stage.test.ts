import { describe, expect, test } from "bun:test";
import type { Message, Presence, Stage } from "@opsbot-desk/server/api";
import { isOlder } from "./desk.ts";
import { type State, presenceLine, stageLine } from "./stage.ts";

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
  test.each<[Presence | null, State, string]>([
    [null, "silent", "Robin has not said yet what it is doing"],
    [presence(), "working", "Robin is working since 2:10 pm"],
    [
      presence({ text: "Checking the backups" }),
      "working",
      "Robin is working since 2:10 pm · Checking the backups",
    ],
    [presence({ state: "idle" }), "idle", "Robin is idle since 2:10 pm"],
    [
      presence({ state: "asleep", since: at(-2) }),
      "asleep",
      "Robin is asleep since yesterday, 10:00 pm",
    ],
    [presence({ stale_at: at(14, 30) }), "silent", "Robin has not been heard from since 2:20 pm"],
  ])("%#", (given, state, words) => {
    expect(presenceLine(given, "Robin", now)).toEqual({ state, words });
  });
});

describe("the line under a message", () => {
  const line = (name: Stage | null, given: Presence | null, sent = at(14, 15)) =>
    stageLine({ stage: name && { name, at: sent }, created_at: sent }, given, "Robin", now);
  test.each<[Stage | null, Presence | null, State | null, string | null]>([
    [null, presence(), null, null],
    ["sent", null, "sent", "Sent"],
    ["delivered", presence({ state: "idle" }), "delivered", "Delivered"],
    ["waiting", presence(), "waiting", "Waiting: Robin is working on something else"],
    [
      "waiting",
      presence({ text: "Checking the backups" }),
      "waiting",
      "Waiting: Robin is working on something else · Checking the backups",
    ],
    ["waiting", presence({ state: "asleep" }), "waking", "Waking Robin"],
    ["waiting", presence({ state: "idle" }), "waiting", "Waiting: Robin gets to this next"],
    ["waiting", presence({ since: at(14, 16) }), "waiting", "Waiting: Robin gets to this next"],
    [
      "waiting",
      presence({ stale_at: at(14, 25) }),
      "silent",
      "Waiting: Robin has not been heard from since 2:20 pm",
    ],
    ["reading", presence(), "reading", "Robin is reading this"],
    ["reading", presence({ state: "idle" }), "read", "Robin has read this"],
  ])("%p, %#", (stage, given, state, words) => {
    expect(line(stage, given)).toEqual(state && words ? { state, words } : null);
  });
});

const copy = (name: Stage) => ({ stage: { name, at: at(14) }, run: null }) as Message;

test("a message that comes back late does not go back a stage", () => {
  expect(isOlder(copy("delivered"), copy("reading"))).toBe(true);
  expect(isOlder(copy("reading"), copy("waiting"))).toBe(false);
  expect(isOlder(copy("reading"), copy("reading"))).toBe(false);
});
