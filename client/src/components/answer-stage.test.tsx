import { expect, test } from "bun:test";
import type {
  ApprovalRequest,
  Ask,
  Card,
  Message,
  Presence,
  Stage,
  YourStep,
} from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { DeskContext } from "@/lib/desk-context.ts";
import { Desk, isOlder } from "@/lib/desk.ts";
import { MessageView } from "./MessageView.tsx";

/* How far an answer has come, as its card says it. */

const at = (minute: number) => new Date(2026, 0, 5, 14, minute).toISOString();
const now = Date.parse(at(30));

const request: ApprovalRequest = {
  id: "r",
  thread: "t",
  message: "m",
  why: "The fix is merged.",
  asked_at: at(0),
  ends: new Date(2026, 0, 8).toISOString(),
  actions: [{ id: "1", line: "Deploy the site" }],
  answer: {
    at: at(20),
    by: "sam@example.com",
    mode: "separate",
    actions: { 1: { decision: "approved" } },
    stage: null,
  },
};
const ask: Ask = {
  id: "q",
  thread: "t",
  message: "m",
  text: "Which weekend?",
  why: null,
  blocks: null,
  if_silent: null,
  options: [{ label: "The first" }, { label: "The second" }],
  recommended: null,
  multi: false,
  allow_none: false,
  asked_at: at(0),
  answer: {
    at: at(20),
    by: "sam@example.com",
    chosen: [2],
    words: null,
    in_message: null,
    stage: null,
  },
  withdrawn: null,
};

const step: YourStep = {
  id: "s",
  thread: "t",
  message: "m",
  title: "Call the hut",
  why: "They take no mail.",
  waits: null,
  how: [],
  link: null,
  copy: [],
  returns: null,
  returns_optional: false,
  due: null,
  record: null,
  looked: null,
  asked_at: at(0),
  answers: [
    {
      id: "a",
      number: 1,
      at: at(20),
      by: "sam@example.com",
      answer: "done",
      words: null,
      value: null,
      day: null,
      until: null,
      check: null,
      merge: null,
      stage: null,
    },
  ],
  withdrawn: null,
};

const presence = (change: Partial<Presence> = {}): Presence => ({
  state: "idle",
  text: null,
  since: at(10),
  heard_at: at(25),
  stale_at: at(55),
  ...change,
});

/** The line on each card, as its drawing and its words. */
function lines(stage: Stage | null, given: Presence | null, { open = false } = {}) {
  const on = stage && { name: stage, at: at(21) };
  const cards: Card[] = [
    { id: "c", kind: "approval", request: { ...request, answer: null } },
    { id: "d", kind: "ask", ask: { ...ask, answer: null } },
    { id: "e", kind: "step", step: { ...step, answers: [] } },
  ];
  for (const card of open ? [] : cards) {
    if (card.kind === "approval" && request.answer) {
      card.request.answer = { ...request.answer, stage: on };
    }
    if (card.kind === "step") {
      card.step.answers = step.answers.map((answer) => Object.assign({}, answer, { stage: on }));
    }
    if (card.kind === "ask" && ask.answer) {
      card.ask.answer = { ...ask.answer, stage: on };
    }
  }
  const message: Message = {
    id: "m",
    thread: "t",
    author: "bot",
    text: "",
    created_at: at(0),
    run: null,
    cards,
    references: [],
    files: [],
    page: null,
    answers: [],
    replaced_by: null,
    stage: null,
    record: null,
    landed: 1,
  };
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <DeskContext value={new Desk()}>
        <MessageView
          message={message}
          fixable={null}
          resent={false}
          answered={false}
          presence={given}
          bot="Robin"
          now={now}
          found={false}
          lit={false}
        />
      </DeskContext>
    </MemoryRouter>,
  );
  return [...html.matchAll(/<p role="status"[^>]*>(.*?)<\/p>/gsu)].map(([, line = ""]) => [
    /data-state="(\w+)"/u.exec(line)?.[1],
    line.replaceAll(/<[^>]*>/gu, ""),
  ]);
}

test.each<[Stage, Presence | null, string, string]>([
  ["sent", null, "sent", "Sent"],
  ["delivered", presence(), "delivered", "Delivered"],
  [
    "waiting",
    presence({ state: "working", text: "Checking the backups" }),
    "waiting",
    "Waiting: Robin is working on something else · Checking the backups",
  ],
  // After the answer, and not after the card: that is what the bot gets to.
  [
    "waiting",
    presence({ state: "working", since: at(22) }),
    "waiting",
    "Waiting: Robin gets to this next",
  ],
  ["waiting", presence({ state: "asleep" }), "waking", "Waking Robin"],
  [
    "waiting",
    presence({ stale_at: at(29) }),
    "silent",
    "Waiting: Robin has not been heard from since 2:25 pm",
  ],
  ["reading", presence({ state: "working" }), "reading", "Robin is reading this"],
  ["reading", presence(), "read", "Robin has read this"],
])("an answered card says where the answer is: %s, %#", (stage, given, state, words) => {
  expect(lines(stage, given)).toEqual([
    [state, words],
    [state, words],
    [state, words],
  ]);
});

test("it says nothing before the person answers, once the bot has begun to, or from before", () => {
  expect(lines("sent", presence(), { open: true })).toEqual([]);
  expect(lines(null, presence())).toEqual([]);
});

/** The message with its ask as it was when its answer had come this far. */
const copy = (stage: Stage | null, answered = true) =>
  ({
    cards: [
      {
        id: "d",
        kind: "ask",
        ask: {
          ...ask,
          answer: answered &&
            ask.answer && { ...ask.answer, stage: stage && { name: stage, at: at(21) } },
        },
      },
    ],
  }) as unknown as Message;

test("a copy of a message from before its answer moved on is known to be older", () => {
  const order = [
    copy(null, false),
    copy("sent"),
    copy("delivered"),
    copy("waiting"),
    copy("reading"),
    copy(null),
  ];
  for (const [i, older] of order.entries()) {
    for (const [j, newer] of order.entries()) {
      expect(isOlder(older, newer)).toBe(i < j);
    }
  }
});
