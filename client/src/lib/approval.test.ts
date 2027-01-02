import { describe, expect, test } from "bun:test";
import { APPROVAL_MODES, type ApprovalRequest, type Message } from "@opsbot-desk/server/api";
import {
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
  actions: ["1", "2", "3"].map((id) => ({ id, line: `Action ${id}` })),
  answer: null,
};

describe("an answer", () => {
  test("says no to every action that was not chosen", () => {
    expect(answerOf(request, new Set(["1", "3"]), " Go ")).toEqual({
      words: "Go",
      decisions: [
        { action: "1", decision: "approved" },
        { action: "2", decision: "declined" },
        { action: "3", decision: "approved" },
      ],
    });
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
  const action = { id: "1", line: "Deploy" };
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

  test("letters that can pass for others are pointed out, with the word they are in", () => {
    const characters = "\u0430 (U+0430)";
    expect(unusualIn("Send it to “client@ex\u0430mple.com”.")).toEqual({
      word: "client@ex\u0430mple.com",
      characters,
    });
    expect(unusualIn("Deploy to st\u0430ging")).toEqual({ word: "st\u0430ging", characters });
    // One alphabet alone can spell an address too.
    expect(unusualIn("Open \u0430\u0440\u0440.com")?.word).toBe("\u0430\u0440\u0440.com");
    expect(unusualIn("Pay m\u00fcller.example")?.characters).toBe("\u00fc (U+00FC)");
    for (const fine of [
      "Send “the draft” to client@example.com — today…",
      "Restart the map’s server",
      "Write to Zoë at the café",
      "Отправить письмо клиенту",
      "漢字 and APIを",
      "Done 🎉",
      "From 10:30–11:00, €3.50 each or £90/hour",
    ]) {
      expect([fine, unusualIn(fine)]).toEqual([fine, null]);
    }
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
  const reason = "standing approvals were removed";
  expect(withdrawalOf({ ...withdrawn, reason }, now)).toStartWith(`No longer counts: ${reason}, `);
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
  const used = { claim: "u", at: "" };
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
