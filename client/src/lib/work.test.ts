import { describe, expect, test } from "bun:test";
import type { Message, ThreadSummary, Work } from "@opsbot-desk/server/api";
import { isOlder } from "./desk.ts";
import type { State } from "./stage.ts";
import { ago, openWorkLine, span, workLine } from "./work.ts";

const at = (hour: number, minute = 0, second = 0) =>
  new Date(2026, 0, 5, hour, minute, second).toISOString();
const now = Date.parse(at(12, 0));

const work = (change: Partial<Work> = {}): Work => ({
  id: "w",
  thread: "t",
  message: "m",
  label: "Builder: attachment viewers",
  kind: "builder",
  state: "running",
  started_at: at(11, 42),
  ended_at: null,
  last_at: at(11, 59, 40),
  steps: 37,
  step: "Edit server/src/pages.ts",
  link: null,
  outcome: null,
  waits_on: null,
  more_at: null,
  for: [],
  rev: 1,
  ...change,
});

test.each([
  [0, "1 s"],
  [38_000, "38 s"],
  [60_000, "1 min"],
  [42.9 * 60_000, "42 min"],
  [60 * 60_000, "1 h"],
  [125 * 60_000, "2 h 5 min"],
])("%d ms is %s", (ms, words) => {
  expect(span(ms)).toBe(words);
});

test.each([
  [at(12, 0, 30), "just now"],
  [at(11, 59, 55), "just now"],
  [at(11, 59, 37), "20 s ago"],
  [at(11, 57), "3 min ago"],
])("%s is %s", (when, words) => {
  expect(ago(when, now)).toBe(words);
});

describe("one work", () => {
  test.each<[Partial<Work>, State, string]>([
    [{}, "running", "Running, started 11:42 am, 37 steps"],
    [{ steps: 0, step: null }, "running", "Running, started 11:42 am, no step yet"],
    [{ steps: 1 }, "running", "Running, started 11:42 am, 1 step"],
    [{ state: "waiting", last_at: at(11, 43) }, "waiting", "Waiting, started 11:42 am, 37 steps"],
    [
      { state: "waiting", waits_on: "Full test run" },
      "waiting",
      "Waiting on its own work, started 11:42 am, 37 steps",
    ],
    [{ last_at: at(11, 50, 1) }, "running", "Running, started 11:42 am, 37 steps"],
    [{ last_at: at(11, 48) }, "quiet", "No step for 12 min, started 11:42 am, 37 steps"],
    [
      { state: "finished", ended_at: at(12, 24), steps: 311 },
      "finished",
      "finished in 42 min, 311 steps",
    ],
    [{ state: "failed", ended_at: at(11, 43), steps: 0 }, "failed", "failed after 1 min, no steps"],
    [{ state: "stopped", ended_at: at(36, 42) }, "stopped", "stopped after 25 h, 37 steps"],
  ])("%j", (change, state, words) => {
    expect(workLine(work(change), now)).toEqual({ state, words });
  });
});

describe("the row of a chat", () => {
  const live = at(11, 59);
  test.each<[NonNullable<ThreadSummary["work"]>, State, string]>([
    [{ open: 1, running: 1, last_at: live }, "running", "1 worker running"],
    [{ open: 3, running: 3, last_at: live }, "running", "3 workers running"],
    [{ open: 3, running: 2, last_at: live }, "running", "2 of 3 workers running"],
    [{ open: 2, running: 0, last_at: null }, "waiting", "2 workers waiting"],
    [{ open: 1, running: 1, last_at: at(11, 48) }, "quiet", "1 worker running, no step for 12 min"],
  ])("%j", (given, state, words) => {
    expect(openWorkLine(given, now)).toEqual({ state, words });
  });

  test("says nothing when no work is open", () => {
    expect(openWorkLine(null, now)).toBeNull();
  });
});

const copy = (rev: number) =>
  ({
    stage: { name: "reading", at: at(11) },
    run: null,
    cards: [{ kind: "work", id: "c", work: work({ rev }) }],
  }) as Message;

test("a message that comes back late does not take its work back a step", () => {
  expect(isOlder(copy(4), copy(5))).toBe(true);
  expect(isOlder(copy(5), copy(4))).toBe(false);
});
