import { describe, expect, test } from "bun:test";
import type { ApprovalRequest, Message } from "@opsbot-desk/server/api";
import { alwaysIn, answerOf, outcomeWords } from "./approval.ts";
import { isOlder } from "./desk.ts";

const now = Date.parse("2026-01-05T14:30:00.000Z");
const request: ApprovalRequest = {
  id: "r",
  thread: "t",
  message: "m",
  why: "The fix is merged.",
  asked_at: "2026-01-05T14:00:00.000Z",
  actions: ["1", "2", "3"].map((id) => ({
    id,
    line: `Action ${id}`,
    kind: "deploy.site",
    target: "production",
  })),
  answer: null,
};

describe("an answer", () => {
  test("says no to every action that was not chosen", () => {
    expect(answerOf(request, new Set(["1", "3"]), {}, "  ", now)).toEqual({
      decisions: [
        { action: "1", decision: "approved" },
        { action: "2", decision: "declined" },
        { action: "3", decision: "approved" },
      ],
    });
  });

  test("makes an approval stand only with a yes, and only as far as was said", () => {
    const always = {
      "1": { anyTarget: false, days: 7 },
      "2": { anyTarget: true, days: null },
      "3": { anyTarget: true, days: null },
    };
    const answer = answerOf(request, new Set(["1", "2"]), always, " Go ", now);
    expect(answer).toEqual({
      words: "Go",
      decisions: [
        {
          action: "1",
          decision: "approved",
          always: { any_target: false, ends: "2026-01-12T14:30:00.000Z" },
        },
        { action: "2", decision: "approved", always: { any_target: true } },
        { action: "3", decision: "declined" },
      ],
    });
    // Taken back, it is all there again.
    expect(alwaysIn(answer, now + 5000)).toEqual({ "1": always["1"], "2": always["2"] });
  });

  test.each([
    ["Approved", [true]],
    ["Approved all 2", [true, true]],
    ["Declined", [false]],
    ["Declined all 3", [false, false, false]],
    ["Approved 2, declined 1", [true, true, false]],
  ])("is told as: %s", (words, decisions) => {
    expect(
      outcomeWords(decisions.map((yes) => ({ decision: yes ? "approved" : "declined" }))),
    ).toBe(words);
  });
});

/** A message with the card, as it stood at some time. */
const message = (answer: ApprovalRequest["answer"]) =>
  ({
    run: null,
    stage: null,
    cards: [{ kind: "approval", id: "c", request: { ...request, answer } }],
  }) as unknown as Message;

test("a copy of a card from before the answer, or before a use, never replaces the later one", () => {
  const open = message(null);
  const approved = { decision: "approved" } as const;
  const answered = message({ at: "", by: "", actions: { "1": approved } });
  const used = { at: "", ok: true, outcome: "Done", target: "production" };
  const done = message({ at: "", by: "", actions: { "1": { ...approved, used } } });
  expect(isOlder(open, answered)).toBe(true);
  expect(isOlder(answered, done)).toBe(true);
  expect(isOlder(done, answered)).toBe(false);
  expect(isOlder(answered, open)).toBe(false);
});
