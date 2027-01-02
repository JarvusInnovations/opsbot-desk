import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { BotOwed, Message, OpenCards, Owed, Owing } from "../src/api.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { inZone, wakeTime } from "../src/time.ts";
import {
  PERSON,
  TestDesk,
  startedByBot,
  tempDir,
  testConfig,
  withoutLooks,
  withoutOwedWakes,
  withoutActs,
  withoutWorkReferences,
  withoutSentLines,
  withoutWorkReports,
} from "./helpers.ts";

/* What the bot owes at a later time: when that is, that it wakes once, and what comes back with it. */

const MINUTE = 60_000;
const ZONE = "America/New_York";
/** A Friday, 7:00 am in New York. */
const START = Date.parse("2026-01-02T12:00:00Z");
const MONDAY = "2026-01-05T13:00:00.000Z";
const WHAT = "Run the standings";

/** A chat in which the bot promised this for a later time, on a Desk whose time is moved by hand. */
async function scheduled(wakes: string | undefined = "2026-01-05", what = WHAT) {
  let now = START;
  const clock = () => new Date(now);
  const config = testConfig({ DESK_OWED_STALE_MINUTES: "60", DESK_TIME_ZONE: ZONE });
  let desk = await TestDesk.start(config, clock);
  const said = await desk.say("The league");
  const promise = (card: object) => desk.post(said, { text: "I will.", cards: [card] });
  const reply = await promise({ kind: "owed", what, ...(wakes ? { wakes_at: wakes } : {}) });
  if (reply.statusCode !== 201) throw new Error(reply.body);
  const posted = reply.json() as Message;
  const owedIn = ({ cards }: Message) =>
    cards.flatMap((card) => (card.kind === "owed" ? [card.owed] : []));
  const [first] = owedIn(posted) as [Owed];
  const json = async <T>(from: ReturnType<TestDesk["person"]>) => (await from).json() as T;
  return {
    config,
    said,
    posted,
    first,
    promise,
    desk: () => desk,
    store: () => desk.app.store,
    to: (time: string) => void (now = Date.parse(time)),
    later: (minutes: number) => void (now += minutes * MINUTE),
    look: () => desk.app.owedWakes.look(),
    /** Ends the server, and starts one on the same data. */
    async down() {
      await desk.app.close();
      return async () => void (desk = await TestDesk.start(config, clock));
    },
    wake: (at: string | null, id = first.id) => desk.bot("PUT", `/api/bot/owed/${id}/wake`, { at }),
    now: () => owedIn(desk.app.store.message(said.thread, posted.id))[0] as Owed,
    row: () => desk.app.store.thread(said.thread, PERSON),
    open: () => json<OpenCards>(desk.person("GET", `/api/threads/${said.thread}/open`)),
    owing: () => json<Owing>(desk.person("GET", "/api/open?needs=bot")),
    list: async () => (await json<{ owed: BotOwed[] }>(desk.bot("GET", "/api/bot/owed"))).owed,
    woken: () => desk.app.store.wokenOwed("2020-01-01"),
    async wakeLines() {
      // Written behind the answer, one after another.
      await Bun.sleep(30);
      return (await desk.wakeLines().catch(() => []))
        .map((line) => JSON.parse(line) as { owed?: { wake?: number } })
        .filter(({ owed }) => owed?.wake);
    },
    archive: () =>
      desk.person("PUT", `/api/threads/${said.thread}/archived`, {
        after: desk.app.store.latestCursor(),
      }),
  };
}

describe("the time", () => {
  const at = (given: string, zone = ZONE) => wakeTime(zone, given, 0);

  test("is a day, which is 8:00 am, or a day and a time, in the Desk's zone", () => {
    expect(at("2026-01-05")).toBe(MONDAY);
    expect(at("2026-01-05", "Europe/Zurich")).toBe("2026-01-05T07:00:00.000Z");
    for (const given of ["2026-01-05 14:30", "2026-01-05T14:30", "2026-01-05T14:30:00"]) {
      expect(at(given)).toBe("2026-01-05T19:30:00.000Z");
    }
    expect(at("2026-01-05T14:30:00+01:00")).toBe("2026-01-05T13:30:00.000Z");
    expect(at("2026-01-05 14:30Z")).toBe("2026-01-05T14:30:00.000Z");
  });

  test("stays 8:00 am across a change of the clocks", () => {
    // They go ahead on March 8 and back on November 1.
    expect(at("2026-03-07")).toBe("2026-03-07T13:00:00.000Z");
    expect(at("2026-03-08")).toBe("2026-03-08T12:00:00.000Z");
    expect(at("2026-10-31")).toBe("2026-10-31T12:00:00.000Z");
    expect(at("2026-11-01")).toBe("2026-11-01T13:00:00.000Z");
  });

  test("that is skipped comes as much later, and one that comes twice is the first", () => {
    expect(at("2026-03-08 02:30")).toBe("2026-03-08T07:30:00.000Z");
    expect(at("2026-03-08 01:59")).toBe("2026-03-08T06:59:00.000Z");
    expect(at("2026-03-08 03:00")).toBe("2026-03-08T07:00:00.000Z");
    expect(at("2026-11-01 01:30")).toBe("2026-11-01T05:30:00.000Z");
    expect(at("2026-11-01 02:00")).toBe("2026-11-01T07:00:00.000Z");
    expect(at("2026-10-25 02:30", "Europe/Zurich")).toBe("2026-10-25T00:30:00.000Z");
    expect(at("2026-04-05 01:45", "Australia/Lord_Howe")).toBe("2026-04-04T14:45:00.000Z");
  });

  test("is shown with how far the zone is from UTC then", () => {
    expect(inZone(ZONE, "2026-03-07T13:00:00.000Z")).toBe("2026-03-07T08:00:00-05:00");
    expect(inZone(ZONE, "2026-03-08T12:00:00.000Z")).toBe("2026-03-08T08:00:00-04:00");
    expect(inZone("Asia/Kolkata", "2026-01-05T20:00:00Z")).toBe("2026-01-06T01:30:00+05:30");
  });

  test.each([
    "Monday",
    "2026-1-5",
    "2026-02-30",
    "2026-01-05 25:00",
    "2026-01-05 8am",
    "2026-01-05Z",
  ])("is not %s", (given) => expect(() => at(given)).toThrow("is not a time to wake at"));
});

describe("a card with a time", () => {
  test("is scheduled: nowhere owed now, in no count, and never stale", async () => {
    const it = await scheduled();
    expect(it.first).toMatchObject({ state: "open", wakes_at: "2026-01-05T08:00:00-05:00" });
    expect(it.row().owed).toBeNull();
    expect((await it.open()).count).toBe(0);
    const { count, items, scheduled: waiting } = await it.owing();
    expect([count, items]).toEqual([0, []]);
    expect(waiting).toMatchObject([{ message: it.posted.id, card: { owed: { id: it.first.id } } }]);
    it.later(3000);
    expect(await it.list()).toMatchObject([{ id: it.first.id, stale_periods: 0 }]);
    it.look();
    expect([it.woken(), await it.wakeLines()]).toEqual([[], []]);
  });

  test("is put on a thread without a message as well", async () => {
    const it = await scheduled();
    const url = `/api/bot/threads/${it.said.thread}/owed`;
    const made = await it.desk().bot("POST", url, { what: "Call", wakes_at: "2026-01-04 09:00" });
    expect(made.json()).toMatchObject({ wakes_at: "2026-01-04T09:00:00-05:00" });
    // The next to wake is first, and both come after what is owed now.
    await it.promise({ kind: "owed", what: "Now" });
    expect((await it.list()).map(({ what }) => what)).toEqual(["Now", "Call", WHAT]);
    expect(
      (await it.owing()).scheduled.map(({ card }) => card.kind === "owed" && card.owed.what),
    ).toEqual(["Call", WHAT]);
  });

  test("in the past is refused, and then nothing is posted or changed", async () => {
    const it = await scheduled();
    const count = () => it.store().messages(it.said.thread).messages.length;
    const before = count();
    for (const at of ["2026-01-01", "2026-01-02 07:00"]) {
      const reply = await it.promise({ kind: "owed", what: "Late", wakes_at: at });
      expect([reply.statusCode, reply.json().message]).toEqual([
        400,
        expect.stringContaining("is in the past"),
      ]);
      expect((await it.wake(at)).statusCode).toBe(400);
    }
    expect(count()).toBe(before);
    expect(it.now()).toEqual(it.first);
    expect(
      (await it.promise({ kind: "owed", what: "Now", wakes_at: "2026-01-02" })).statusCode,
    ).toBe(201);
  });

  test("is the bot's to set, move and clear, and each is known by its number", async () => {
    const it = await scheduled();
    const { id } = it.first;
    const url = `/api/bot/owed/${id}/wake`;
    expect((await it.desk().person("PUT", url, { at: null })).statusCode).toBe(403);
    expect((await it.desk().bot("PUT", url, {})).statusCode).toBe(400);
    expect((await it.wake("2026-01-06", "a".repeat(20))).statusCode).toBe(404);
    const from = it.store().latestCursor();
    expect((await it.wake("2026-01-05 08:00")).json()).toEqual(it.first);
    expect(it.store().latestCursor()).toBe(from);

    expect((await it.wake("2026-01-06")).json()).toMatchObject({
      wakes_at: "2026-01-06T08:00:00-05:00",
      rev: 1,
    });
    it.to(MONDAY);
    it.look();
    expect(it.woken()).toEqual([]);
    expect((await it.wake(null)).json()).toMatchObject({ wakes_at: null, woke_at: null, rev: 2 });
    it.to("2026-01-07T13:00:00Z");
    it.look();
    expect(it.woken()).toEqual([]);
    // Without a time it is a card as any other, and as old as its promise.
    expect((await it.owing()).count).toBe(1);
    expect((await it.list())[0]?.stale_periods).toBe(121);
  });

  test("can be nudged before its time, which changes nothing of that", async () => {
    const it = await scheduled();
    const reply = await it.desk().person("POST", `/api/owed/${it.first.id}/nudge`);
    expect(reply.json()).toMatchObject({ nudged: { number: 1 }, wakes_at: it.first.wakes_at });
    expect(it.store().nudgedOwed("2020-01-01")).toHaveLength(1);
  });

  test.each(["done", "drop"])("no longer wakes after %s", async (how) => {
    const it = await scheduled();
    const body = how === "done" ? { outcome: "There" } : { reason: "No need" };
    const reply = await it.desk().bot("POST", `/api/bot/owed/${it.first.id}/${how}`, body);
    expect(reply.json()).toMatchObject({ wakes_at: null, woke_at: null });
    it.to(MONDAY);
    it.look();
    expect([it.woken(), await it.wakeLines()]).toEqual([[], []]);
    expect(it.store().scheduledOwed()).toEqual([]);
    expect((await it.wake("2026-01-09")).json().error).toBe("already_settled");
  });
});

describe("waking", () => {
  test("happens once at the time, tells the loop, and makes it a card as any other", async () => {
    const it = await scheduled();
    it.to("2026-01-05T12:59:59.999Z");
    it.look();
    expect(it.woken()).toEqual([]);
    it.to(MONDAY);
    const from = it.store().latestCursor();
    it.look();
    it.look();
    expect(
      it
        .store()
        .changesAfter(from)
        ?.map(({ type }) => type),
    ).toEqual(["message.changed", "owed.woken"]);
    it.later(1);
    it.look();
    expect(await it.wakeLines()).toEqual([
      {
        at: MONDAY,
        thread: it.said.thread,
        message: it.posted.id,
        owed: { id: it.first.id, wake: 1 },
      },
    ] as object[]);
    expect(it.woken()).toMatchObject([{ id: it.first.id, wakes: 1, title: "The league" }]);
    expect(it.now()).toMatchObject({ state: "open", wakes_at: null, woke_at: MONDAY });
    expect(it.row()).toMatchObject({ owed: { open: 1, since: MONDAY }, unread: 1 });
    expect((await it.open()).open.owed).toMatchObject([{ since: MONDAY }]);
    expect(await it.owing()).toMatchObject({ count: 1, items: [{ since: MONDAY }], scheduled: [] });
    // It is stale by the time since it woke, and not since the promise.
    it.to("2026-01-05T13:59:00Z");
    expect((await it.list())[0]?.stale_periods).toBe(0);
    it.later(1);
    expect(await it.list()).toMatchObject([{ stale_periods: 1, age_ms: 60 * MINUTE }]);
    expect(it.desk().pushed).toEqual([]);
  });

  test("comes by itself, without anyone asking", async () => {
    const it = await scheduled();
    it.to(MONDAY);
    for (let i = 0; i < 100 && !it.woken().length; i++) await Bun.sleep(50);
    expect(it.woken()).toHaveLength(1);
  });

  test("that was missed while the server was down comes at its next start, and only once", async () => {
    const it = await scheduled();
    const up = await it.down();
    it.to("2026-01-06T02:00:00Z");
    await up();
    expect(it.now()).toMatchObject({ wakes_at: null, woke_at: "2026-01-06T02:00:00.000Z" });
    expect(await it.wakeLines()).toHaveLength(1);
    // Nothing of it is done again at another start.
    await (
      await it.down()
    )();
    it.later(600);
    it.look();
    expect(await it.wakeLines()).toHaveLength(1);
    expect(it.woken()).toMatchObject([{ wakes: 1, woke_at: "2026-01-06T02:00:00.000Z" }]);
  });

  test("can come again with another time, and is then the second", async () => {
    const it = await scheduled();
    it.to(MONDAY);
    it.look();
    await it.wake("2026-01-12");
    expect(it.woken()).toEqual([]);
    expect(it.row().owed).toBeNull();
    it.to("2026-01-12T13:00:00Z");
    it.look();
    expect(it.woken()).toMatchObject([{ wakes: 2 }]);
    expect((await it.wakeLines()).map(({ owed }) => owed?.wake)).toEqual([1, 2]);
  });
});

describe("the thread of one", () => {
  test("comes back from the archive, on top and quietly, and says why", async () => {
    const it = await scheduled("2026-01-05", "Run the standings.");
    expect((await it.archive()).statusCode).toBe(200);
    it.later(1);
    const other = await it.desk().say("Newer");
    expect(it.row().archived).not.toBeNull();
    // Another that is due at the same time adds no second line.
    it.store().owe(it.said.thread, { what: "Tell them", wakes_at: "2026-01-05" });
    expect(it.row().archived).not.toBeNull();
    it.to(MONDAY);
    it.look();
    expect(it.row()).toMatchObject({ archived: null, unread: 0, owed: { open: 2 } });
    expect(
      it
        .store()
        .threads(PERSON)
        .threads.map(({ id }) => id),
    ).toEqual([it.said.thread, other.thread]);
    const { messages } = it.store().messages(it.said.thread);
    expect(messages).toHaveLength(2);
    expect(messages.map(({ lines }) => lines)).toEqual([
      undefined,
      [{ at: MONDAY, text: "Back from the archive: Run the standings is due" }],
    ]);
    expect(it.desk().pushed).toEqual([]);
  });

  test("gets no line, and keeps its place, when it was not archived", async () => {
    const it = await scheduled();
    const { cursor } = it.row();
    it.to(MONDAY);
    it.look();
    expect(it.row().cursor).toBe(cursor);
    expect(it.store().message(it.said.thread, it.posted.id).lines).toBeUndefined();
  });

  test("can be said to be done and be archived by the bot, and neither cancels it", async () => {
    const it = await scheduled();
    const done = { kind: "done", summary: "The league is set up." };
    const reply = await it.desk().post(it.said, { cards: [done] });
    expect(reply.statusCode).toBe(201);
    it.store().owe(it.said.thread, { what: "Tell them", wakes_at: "2026-01-06" });
    expect(it.row().ready).toBe(true);
    const url = `/api/bot/threads/${it.said.thread}/archived`;
    expect((await it.desk().bot("PUT", url, {})).statusCode).toBe(200);
    it.to(MONDAY);
    it.look();
    expect(it.row().archived).toBeNull();
    expect(it.woken()).toHaveLength(1);
  });

  test("is no longer said to be done once one wakes, or loses its time", async () => {
    for (const how of ["wakes", "is cleared"]) {
      const it = await scheduled();
      await it.desk().post(it.said, { cards: [{ kind: "done", summary: "Set up." }] });
      expect(it.row().ready).toBe(true);
      if (how === "wakes") {
        it.to(MONDAY);
        it.look();
      } else {
        await it.wake(null);
      }
      expect([how, it.row().ready]).toEqual([how, false]);
    }
  });
});

test("a store from before cards had a time opens in place, and nothing in it wakes", () => {
  const dir = join(tempDir(), "data");
  const before = new Store(dir);
  const { thread } = startedByBot(before, "Old", { text: "I will look." });
  const { id } = before.owe(thread, { what: "Look" });
  before.close();
  const old = new Database(join(dir, DB_FILE));
  withoutWorkReferences(old);
  withoutActs(old);
  withoutWorkReports(old);
  withoutSentLines(old);
  withoutOwedWakes(old);
  withoutLooks(old);
  old.run(
    `PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes("ADD COLUMN wakes_at"))}`,
  );
  old.close();
  const store = new Store(dir);
  try {
    expect(store.wakeOwed()).toEqual([]);
    expect(store.thread(thread, PERSON).owed?.open).toBe(1);
    expect(store.scheduleOwed(id, "2999-01-01").wakes_at).toStartWith("2999-01-01T08:00:00");
    expect(store.integrityProblems()).toEqual([]);
  } finally {
    store.close();
  }
});
