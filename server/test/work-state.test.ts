import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Message, Work } from "../src/api.ts";
import { type Report, type Seen, type Standing, after, isGone } from "../src/store/work-state.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import {
  TestDesk,
  startedByBot,
  tempDir,
  testConfig,
  withoutActs,
  withoutWorkReferences,
  withoutWorkReports,
} from "./helpers.ts";

/*
 * How a worker stands by what its harness reports. The reports come from processes of their own, so
 * they can come twice or in any order, and the card has to end up the same.
 */

/** A time, by the second. */
const at = (second: number) => new Date(Date.UTC(2026, 0, 5, 12, 0, second)).toISOString();
const FRESH: Standing = {
  state: "running",
  ended_by: null,
  told_at: at(0),
  waits_on: null,
  waits: null,
  more_at: null,
  outcome: null,
};
type Step = [second: number, seen?: Seen];
const report = ([second, seen]: Step): Report => ({
  at: at(second),
  seen,
  ...(seen === "paused" ? { on: "the tests", waits: ["b1"] } : {}),
  ...(seen === "stopped" ? { why: "an API error" } : {}),
});
const run = (steps: Step[], from = FRESH) =>
  steps.reduce((now, step) => after(now, report(step)), from);

function orders<T>(all: T[]): T[][] {
  return all.length < 2
    ? [all]
    : all.flatMap((one, i) => orders(all.toSpliced(i, 1)).map((rest) => [one, ...rest]));
}

describe("a worker", () => {
  test.each<[string, Step[], Partial<Standing>]>([
    ["runs while it takes steps", [[1]], { state: "running" }],
    [
      "waits for what it started itself",
      [[1], [2, "paused"]],
      { state: "waiting", waits_on: "the tests" },
    ],
    [
      "runs again when that wakes it, and was given nothing more",
      [
        [2, "paused"],
        [3, "started"],
      ],
      { state: "running", waits_on: null, more_at: null },
    ],
    ["runs again by a step alone", [[2, "paused"], [3]], { state: "running" }],
    ["has finished when it stops with nothing under way", [[2, "ended"]], { state: "finished" }],
    ["goes on when that stop was not the end", [[2, "ended"], [3]], { state: "running" }],
    [
      "has finished with its report, whatever it left behind",
      [[2, "paused"], [3, "reported"], [4, "paused"], [5]],
      { state: "finished", ended_by: "report" },
    ],
    [
      "runs again when it is sent more",
      [
        [2, "reported"],
        [3, "more"],
        [4, "started"],
      ],
      { state: "running", more_at: at(3) },
    ],
    [
      "is stopped when it was stopped or died",
      [[2, "stopped"], [3]],
      { state: "stopped", outcome: "an API error" },
    ],
    [
      "goes on after that when it is resumed",
      [
        [2, "stopped"],
        [3, "started"],
      ],
      { state: "running" },
    ],
  ])("%s", (_, steps, expected) => {
    expect(run(steps)).toMatchObject(expected);
  });

  test("reports that come twice change nothing the second time", () => {
    const steps: Step[] = [[1], [2, "paused"], [3, "started"], [4, "reported"], [5, "more"]];
    const now = run(steps);
    expect(run(steps, now)).toEqual(now);
    for (let i = 1; i <= steps.length; i++) {
      const upTo = run(steps.slice(0, i));
      expect(run(steps.slice(0, i), upTo)).toEqual(upTo);
    }
  });

  const TOLD: [string, Step[]][] = [
    [
      "a wait and a report",
      [
        [1, "started"],
        [2, "paused"],
        [3, "started"],
        [4, "reported"],
      ],
    ],
    ["more after a report", [[1], [2, "reported"], [3, "more"], [4, "started"], [5]]],
    [
      "a second report",
      [
        [1, "reported"],
        [2, "more"],
        [3, "started"],
        [4, "ended"],
        [5, "reported"],
      ],
    ],
    ["a stop after the last step", [[1], [2, "more"], [3], [4, "stopped"]]],
  ];
  // Not here: a wait that overtakes the resume before it, by a whole run. The next report rights that.
  test.each(TOLD)("stands the same in whatever order it comes: %s", (_, steps) => {
    const { state, more_at, waits_on, outcome } = run(steps);
    for (const order of orders(steps)) {
      expect(run(order)).toMatchObject({ state, more_at, waits_on, outcome });
    }
  });
});

test("one that the harness no longer has is gone, and one that waits is not while that goes on", () => {
  const gone = (now: Standing, second: number, ...alive: string[]) =>
    isGone(now, "agent-1", at(second), new Set(alive));
  expect(gone(FRESH, 1, "agent-1")).toBe(false);
  expect(gone(FRESH, 1, "b1")).toBe(true);
  // What was said before its last step says nothing.
  expect(gone(run([[2]]), 1)).toBe(false);
  const waits = run([[2, "paused"]]);
  expect(gone(waits, 3, "b1")).toBe(false);
  expect(gone(waits, 3)).toBe(true);
  // The bot said that it waits, for something only the bot knows.
  expect(gone({ ...FRESH, state: "waiting" }, 3)).toBe(false);
  expect(gone(run([[2, "reported"]]), 3)).toBe(false);
});

/** A Desk at a time of its own, with one worker, `agent-1`, on a thread. */
async function working() {
  let now = Date.parse(at(0));
  const desk = await TestDesk.start(testConfig(), () => new Date(now));
  const { store } = desk.app;
  const asked = await desk.say("Show the attachments in the app");
  const owed = store.owe(asked.thread, { what: "Show them" });
  const start = (body: object = {}) =>
    desk.bot("POST", `/api/bot/threads/${asked.thread}/work`, {
      label: "Builder",
      ref: "agent-1",
      ...body,
    });
  await start({ owed: [owed.id] });
  const post = async (path: string, body: object) => {
    const reply = await desk.bot("POST", `/api/bot/work/${path}`, body);
    expect(reply.statusCode).toBe(200);
    return reply.json();
  };
  return {
    desk,
    store,
    asked,
    owed,
    start,
    tell: (second: number, body: object) =>
      post("event", { ref: "agent-1", at: at(second), session: "s-1", ...body }),
    session: (second: number, body: object) =>
      post("session", { session: "s-1", at: at(second), alive: [], ...body }),
    end: (body: object) => post("end", { ref: "agent-1", ...body }),
    clock: (second: number) => {
      now = Date.parse(at(second));
    },
    shown: (): Work[] =>
      store
        .messages(asked.thread)
        .messages.flatMap(({ cards }) =>
          cards.flatMap((card) => (card.kind === "work" ? [card.work] : [])),
        ),
  };
}

describe("its card", () => {
  test("waits, goes on, ends with the report, and is the same one when it gets more to do", async () => {
    const { owed, tell, shown } = await working();
    const [{ id } = { id: "" }] = shown();
    await tell(1, { step: "Bash bun test" });
    await tell(2, { seen: "paused", on: "Full test run", waits: ["b1"] });
    expect(shown()).toMatchObject([{ state: "waiting", waits_on: "Full test run", steps: 1 }]);
    await tell(3, { seen: "started" });
    expect(shown()).toMatchObject([{ state: "running", waits_on: null, more_at: null }]);
    await tell(4, { seen: "reported" });
    expect(shown()).toMatchObject([{ state: "finished", ended_at: at(0) }]);
    await tell(5, { seen: "more" });
    expect(shown()).toMatchObject([
      { id, state: "running", ended_at: null, more_at: at(5), for: [{ id: owed.id }], steps: 1 },
    ]);
  });

  test("stands as its worker does when the bot announces it late", async () => {
    const { desk, asked, shown } = await working();
    const late = async (ref: string, ...events: object[]) => {
      for (const event of events) await desk.bot("POST", "/api/bot/work/event", { ref, ...event });
      const body = { ref, label: ref };
      const reply = await desk.bot("POST", `/api/bot/threads/${asked.thread}/work`, body);
      return reply.json().work.state;
    };
    const wait = { at: at(2), seen: "paused", on: "Full test run", waits: ["b1"] };
    const step = { at: at(1), step: "Read a.ts" };
    expect(await late("waits", wait, step)).toBe("waiting");
    expect(await late("reported", { at: at(3), seen: "reported" }, wait)).toBe("finished");
    expect(await late("runs", wait, { ...step, at: at(3) })).toBe("running");
    expect(shown().map(({ steps }) => steps)).toEqual([0, 0, 0, 0]);
  });

  test("is not closed by an end from before it was opened again", async () => {
    const { tell, shown } = await working();
    await tell(6, { seen: "more" });
    for (const seen of ["ended", "reported", "stopped", "paused"]) await tell(5, { seen });
    await tell(5, { step: "Read late.ts" });
    expect(shown()).toMatchObject([{ state: "running", steps: 1 }]);
  });

  test("a step that comes late is counted, and the last one stays", async () => {
    const { tell, shown } = await working();
    await tell(3, { step: "Read b.ts" });
    await tell(2, { step: "Read a.ts" });
    expect(shown()).toMatchObject([{ steps: 2, step: "Read b.ts" }]);
  });

  test("keeps the bot's word about the end, until the worker is resumed", async () => {
    const { tell, end, clock, shown } = await working();
    clock(5);
    await end({ state: "failed", outcome: "It broke" });
    await tell(4, { seen: "reported" });
    await tell(6, { seen: "ended" });
    await tell(7, { step: "Read a.ts" });
    expect(shown()).toMatchObject([{ state: "failed", outcome: "It broke", steps: 0 }]);
    await tell(8, { seen: "started" });
    expect(shown()).toMatchObject([{ state: "running", outcome: null }]);
  });

  test("closes by hand though the harness thought otherwise, and opens by hand", async () => {
    const { tell, start, end, clock, shown } = await working();
    await tell(2, { seen: "paused", on: "a server", waits: ["b1"] });
    clock(3);
    await end({ state: "stopped", outcome: "No longer needed" });
    expect(shown()).toMatchObject([{ state: "stopped", waits_on: null }]);
    clock(5);
    expect((await start()).json()).toMatchObject({ reopened: true });
    await tell(4, { seen: "ended" });
    expect(shown()).toMatchObject([{ state: "running", more_at: at(5) }]);
  });

  test("is stopped when its session no longer has the worker, and that gives way to its report", async () => {
    const { tell, session, shown } = await working();
    await tell(1, { step: "Read a.ts" });
    expect(await session(2, { alive: ["agent-1"] })).toEqual({ ended: 0 });
    expect(await session(2, { session: "s-2" })).toEqual({ ended: 0 });
    expect(await session(5, {})).toEqual({ ended: 1 });
    expect(shown()).toMatchObject([{ state: "stopped", outcome: "it is no longer running" }]);
    await tell(4, { seen: "reported" });
    expect(shown()).toMatchObject([{ state: "finished", outcome: null }]);
  });

  test("is stopped with its session, also while it waits", async () => {
    const { tell, session, shown } = await working();
    await tell(2, { seen: "paused", waits: ["b1"] });
    expect(await session(3, { alive: ["b1"] })).toEqual({ ended: 0 });
    expect(await session(4, { over: true })).toEqual({ ended: 1 });
    expect(shown()).toMatchObject([{ state: "stopped", outcome: "its session ended" }]);
  });

  test("a time far ahead does not hold up what comes after it", async () => {
    const { tell, clock, shown } = await working();
    await tell(70 * 365 * 24 * 3600, { step: "Read a.ts" });
    clock(600);
    await tell(600, { seen: "reported" });
    expect(shown()).toMatchObject([{ state: "finished" }]);
  });

  test("opened again, takes back what says that all is done", async () => {
    const { desk, store, asked, owed, tell } = await working();
    await tell(1, { seen: "reported" });
    store.settleOwed(owed.id, { state: "done", words: "They are shown." });
    const cards = [{ kind: "done", summary: "They are shown." }];
    const { id } = (await desk.post(asked, { text: "All done.", cards })).json() as Message;
    const withdrawn = () => {
      const [card] = store.message(asked.thread, id).cards;
      return card?.kind === "done" ? card.done.withdrawn !== null : null;
    };
    expect(withdrawn()).toBe(false);
    await tell(2, { seen: "more" });
    expect(withdrawn()).toBe(true);
  });
});

test("a store from before that opens in place, and what ended before is not opened by a late step", async () => {
  const dir = join(tempDir(), "data");
  const before = new Store(dir, { now: () => new Date(at(0)) });
  const { thread } = startedByBot(before, "Report", { text: "Hello." });
  before.startWork(thread, { label: "Ended", ref: "ended" });
  before.endWork("ended", "finished", "Ready");
  before.startWork(thread, { label: "Open", ref: "open" });
  before.close();
  const old = new Database(join(dir, DB_FILE));
  withoutWorkReferences(old);
  withoutActs(old);
  withoutWorkReports(old);
  const version = MIGRATIONS.findIndex((sql) => sql.includes("ADD COLUMN told_at"));
  old.run(`PRAGMA user_version = ${version}`);
  old.close();
  const store = new Store(dir, { now: () => new Date(at(9)) });
  try {
    expect(store.workEvent({ ref: "ended", at: at(5), step: "Read a.ts" })).toBeNull();
    const more = store.workEvent({ ref: "ended", at: at(6), seen: "more" });
    expect(more?.work).toMatchObject({ state: "running", more_at: at(6) });
    const end = store.workEvent({ ref: "open", at: at(5), seen: "reported" });
    expect(end?.work).toMatchObject({ state: "finished" });
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
