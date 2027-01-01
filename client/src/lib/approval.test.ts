import { describe, expect, test } from "bun:test";
import { APPROVAL_MODES, type ApprovalRequest, type Message } from "@opsbot-desk/server/api";
import {
  alwaysIn,
  answerOf,
  approvalsLine,
  hidesSomething,
  outcomeWords,
  tiedTo,
  unusualIn,
  withdrawalOf,
} from "./approval.ts";
import { isOlder } from "./desk.ts";
import { until } from "./format.ts";

const now = Date.parse("2026-01-05T14:30:00.000Z");
const request: ApprovalRequest = {
  id: "r",
  thread: "t",
  message: "m",
  why: "The fix is merged.",
  asked_at: "2026-01-05T14:00:00.000Z",
  ends: "2026-01-08T14:00:00.000Z",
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

describe("the card says what an approval holds the bot to", () => {
  const action = { id: "1", line: "Deploy", kind: "deploy.site", target: "production" };
  const exact = { fingerprint: `sha256:${"ab".repeat(32)}` };
  const commit = { fingerprint: "4f2a91c", fingerprint_of: "the commit" };
  test.each([
    [{}, "Not tied to an exact version"],
    [{ ...exact, show: { text: "ls" } }, "Only this exact version: abababababab…"],
    [{ ...commit, show: { file: "f" } }, "Tied to the commit, not the file shown: 4f2a91c"],
    [{ ...commit, show: { text: "ls" } }, "Tied to the commit, not the text shown: 4f2a91c"],
    [commit, "Tied to the commit, which is not shown here: 4f2a91c"],
  ])("%j", (extra, words) => {
    expect(tiedTo({ ...action, ...extra })).toBe(words);
  });

  test("a target with look-alike letters is pointed out, and a plain one is not", () => {
    expect(unusualIn("client@example.com")).toBeNull();
    expect(unusualIn("client@ex\u0430mple.com")).toBe("\u0430 (U+0430)");
  });

  test("a text that hides something is pointed out", () => {
    expect(hidesSomething("one\n\ttwo é 漢字")).toBe(false);
    for (const hidden of ["\u202e", "\u200b", "\u0000", "\r", "\u2028", "\u3164"]) {
      expect(hidesSomething(`rm${hidden} x`)).toBe(true);
    }
  });
});

const at = (year: number, month: number) => new Date(year, month, 4, 10, 0).toISOString();
test("an end time shows its year whenever that is not this one", () => {
  const today = new Date(2026, 11, 20).getTime();
  expect(until(at(2026, 11), today)).toBe("Fri, Dec 4, 10:00 am");
  expect(until(at(2027, 0), today)).toBe("Mon, Jan 4, 2027, 10:00 am");
  expect(until(at(2031, 0), today)).toBe("Sat, Jan 4, 2031, 10:00 am");
  expect(until(at(2025, 0), today)).toBe("Sat, Jan 4, 2025, 10:00 am");
});

test("an approval taken back says by what", () => {
  const withdrawn = { at: "2026-01-05T14:29:00.000Z" };
  expect(withdrawalOf(withdrawn, now)).toStartWith("You withdrew this ");
  expect(withdrawalOf({ ...withdrawn, declined_on: "r" }, now)).toContain(
    "you said no to the same",
  );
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
  const answered = message({
    at: "",
    by: "",
    mode: "plain",
    stage: null,
    actions: { "1": approved },
  });
  const used = { claim: "u", at: "", target: "production" };
  const taken = message({
    at: "",
    by: "",
    mode: "plain",
    stage: null,
    actions: { "1": { ...approved, used } },
  });
  const back = { at: "" };
  const withdrawn = message({
    at: "",
    by: "",
    mode: "plain",
    stage: null,
    actions: { "1": { ...approved, withdrawn: back } },
  });
  expect(isOlder(answered, withdrawn)).toBe(true);
  expect(isOlder(withdrawn, answered)).toBe(false);
  const report = { ...used, done: { at: "", ok: true, outcome: "Done" } };
  const done = message({
    at: "",
    by: "",
    mode: "plain",
    stage: null,
    actions: { "1": { ...approved, used: report } },
  });
  expect(isOlder(open, answered)).toBe(true);
  expect(isOlder(answered, taken)).toBe(true);
  expect(isOlder(taken, done)).toBe(true);
  expect(isOlder(done, answered)).toBe(false);
  expect(isOlder(answered, open)).toBe(false);
});

test("the line about approvals says which mode they are on in, and what plain means", () => {
  const { means } = APPROVAL_MODES.plain;
  const on = { on: true, wanted: true, reasons: [] };
  const plain = approvalsLine({ ...on, mode: "plain", means });
  expect(plain).toBe(`Approvals are on, in plain mode. ${means}`);
  expect(means).toContain("not a barrier it cannot get around");
  const separate = { ...on, mode: "separate", means: APPROVAL_MODES.separate.means } as const;
  expect(approvalsLine(separate)).toBe("You can approve things here.");
  const off = { on: false, wanted: true, mode: "plain", means: null, reasons: ["Why"] } as const;
  expect(approvalsLine({ ...off, reasons: [...off.reasons] })).toBe(
    "Approvals are off on this Desk.",
  );
});
