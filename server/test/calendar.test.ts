import { Database } from "bun:sqlite";
import { BotRepository } from "./bot-repository.ts";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Batch, CalendarDay } from "../src/api.ts";
import { makeBackup, restoreBackup } from "../src/backup.ts";
import { dayAt, daysOn, startOf } from "../src/calendar/days.ts";
import { PER_MINUTE } from "../src/calendar/follow.ts";
import { resolveConfig } from "../src/config.ts";
import { MIGRATIONS } from "../src/store/schema.ts";
import { DB_FILE, Store } from "../src/store/store.ts";
import { CLIENT, type FakeEvent, testGoogle } from "./fake-google.ts";
import {
  TestDesk,
  startedByBot,
  tempDir,
  testConfig,
  withoutBotStarts,
  withoutCalendar,
  withoutLooks,
  withoutOwedWakes,
  withoutActs,
  withoutWorkReferences,
  withoutSentLines,
  withoutWorkReports,
} from "./helpers.ts";

const MINUTE = 60_000;
const DAY = "2027-03-10";
const ZONE = "America/New_York";
const WORK = "made-up-sign-in-work-01";
const HOME = "made-up-sign-in-home-01";
const TRIPS = "trips@calendar.example.com";

const timed = (id: string, start: string, end: string, more: object = {}): FakeEvent => ({
  id,
  summary: `Event ${id}`,
  status: "confirmed",
  start: { dateTime: start },
  end: { dateTime: end },
  ...more,
});
const allDay = (id: string, from: string, after: string, more: object = {}): FakeEvent => ({
  id,
  summary: `Event ${id}`,
  start: { date: from },
  end: { date: after },
  ...more,
});
const at = (hour: string, day = DAY) => `${day}T${hour}:00-05:00`;

/** The files of the settings, private as `calendar setup` makes them. */
function files(signIns: Record<string, string>) {
  const dir = tempDir();
  const write = (name: string, words: string) => {
    writeFileSync(join(dir, name), words, { mode: 0o600 });
    return join(dir, name);
  };
  const client = write("client", JSON.stringify(CLIENT));
  const paths = Object.entries(signIns).map(([key, words]) => [key, write(key, `${words}\n`)]);
  return { dir, client, of: Object.fromEntries(paths) as Record<string, string> };
}

/** A Desk that reads a stand-in for Google, and whose time moves only when it is told to. */
async function reading(accounts = true, env: Record<string, string> = {}, repo?: BotRepository) {
  let now = Date.parse(`${DAY}T12:00:00Z`);
  const google = testGoogle();
  const work = google.account(WORK, { primary: [], [TRIPS]: [] });
  const home = google.account(HOME, { primary: [] });
  const { client, of } = files({ work: WORK, home: HOME });
  const lines: string[] = [];
  const config = testConfig({
    DESK_TIME_ZONE: ZONE,
    DESK_LOG_LEVEL: "trace",
    ...(accounts
      ? {
          DESK_GOOGLE_CLIENT_FILE: client,
          DESK_GOOGLE_ACCOUNTS: `work=${of.work};primary;trips:${TRIPS}, home=${of.home};primary`,
        }
      : {}),
    ...env,
  });
  if (repo) config.records = repo.config().records;
  const desk = await TestDesk.start(config, () => new Date(now), {
    google,
    logTo: { write: (line) => void lines.push(line) },
  });
  const { store, calendar } = desk.app;
  const open = async (date = DAY) =>
    (await desk.person("GET", `/api/calendar/days/${date}`)).json() as CalendarDay;
  const day = async (date = DAY) => {
    await open(date);
    await calendar.look();
    const found = await open(date);
    if (!found.on) throw new Error("It is off.");
    return found;
  };
  await calendar.look();
  return {
    desk,
    google,
    work,
    home,
    config,
    lines,
    store,
    calendar,
    open,
    /** The day once all that is due was read. */
    day,
    look: () => calendar.look(),
    async pass(minutes: number) {
      now += minutes * MINUTE;
      await calendar.look();
    },
    health: async () => (await desk.bot("GET", "/api/bot/health")).json().calendar,
    put(account: typeof work, id: string, events: FakeEvent[]) {
      account.calendars.set(id, events);
    },
    /** The notices since a cursor. */
    notices: (from: number) =>
      store.changesAfter(from)?.map(({ type, subjects }) => ({ type, subjects })),
  };
}

describe("the days of a zone", () => {
  test("begin at its midnight, also when its clock is moved", () => {
    expect(new Date(startOf("2027-03-14", ZONE)).toISOString()).toBe("2027-03-14T05:00:00.000Z");
    expect(new Date(startOf("2027-03-15", ZONE)).toISOString()).toBe("2027-03-15T04:00:00.000Z");
    expect(new Date(startOf("2027-03-14", "Pacific/Kiritimati")).toISOString()).toBe(
      "2027-03-13T10:00:00.000Z",
    );
    // There the clock went from midnight to one.
    const start = startOf("2018-11-04", "America/Sao_Paulo");
    expect(new Date(start).toISOString()).toBe("2018-11-04T03:00:00.000Z");
    expect(dayAt(start - 1, "America/Sao_Paulo")).toBe("2018-11-03");
  });
  test("follow one another", () => {
    expect(daysOn("2027-02-28", 1)).toBe("2027-03-01");
    expect(daysOn("2027-01-01", -1)).toBe("2026-12-31");
  });
});

describe("the settings", () => {
  const settings = (env: Record<string, string>) =>
    resolveConfig({
      DESK_ALLOWED_IDENTITY: "a@b.example",
      DESK_ALLOWED_HOSTS: "desk.example.com",
      ...env,
    });
  test("name the accounts, their files and their calendars", () => {
    const { client, of } = files({ work: WORK, home: HOME });
    const { calendar } = settings({
      DESK_GOOGLE_CLIENT_FILE: client,
      DESK_GOOGLE_ACCOUNTS: `work = ${of.work} ; primary ; trips:${TRIPS}, sam@example.com=${of.home};primary,`,
    });
    expect(calendar).toEqual({
      client: { id: CLIENT.client_id, secret: CLIENT.client_secret },
      accounts: [
        {
          key: "work",
          calendars: [
            { key: "work", id: "primary" },
            { key: "work-trips", id: TRIPS },
          ],
          signIn: WORK,
          problem: null,
        },
        {
          key: "sam@example.com",
          calendars: [{ key: "sam@example.com", id: "primary" }],
          signIn: HOME,
          problem: null,
        },
      ],
    });
  });
  test.each([
    [WORK],
    [`work=${WORK}`],
    [`work=${WORK};`],
    [`work=;primary`],
    [`work=/x;a:b:c${WORK}`],
    [`-a=/x;primary`],
    [`work=/x;${Array.from({ length: 21 }, (_, i) => `c${i}:${i}`).join(";")}`],
  ])("that cannot be read stop the server, and are not repeated: %s", (value) => {
    let said = "";
    try {
      settings({ DESK_GOOGLE_ACCOUNTS: `ok=/x;primary,${value}`, DESK_GOOGLE_CLIENT_FILE: "/x" });
    } catch (error) {
      said = String(error);
    }
    expect(said).toContain("DESK_GOOGLE_ACCOUNTS must be");
    expect(said).toContain("entry 2");
    expect(said).not.toContain(WORK);
  });
  test("refuse two things under one name, accounts without the application, and no such zone", () => {
    const refuses = (accounts: string, why: RegExp) =>
      expect(() =>
        settings({ DESK_GOOGLE_ACCOUNTS: accounts, DESK_GOOGLE_CLIENT_FILE: "/x" }),
      ).toThrow(why);
    refuses("work=/x;primary,Work=/y;primary", /twice/);
    refuses("work=/x;primary;other", /under one name/);
    refuses("work=/x;a:one;A:two", /twice/);
    refuses("work=/x;trips:one,work-trips=/y;primary", /twice/);
    expect(() => settings({ DESK_GOOGLE_ACCOUNTS: "work=/x;primary" })).toThrow(
      /DESK_GOOGLE_CLIENT_FILE is not/,
    );
    expect(() => settings({ DESK_TIME_ZONE: "Mars/Base" })).toThrow(/DESK_TIME_ZONE/);
  });
  test("keep an account whose file is no use, beside the others, and say nothing of what is in it", () => {
    const { client, of, dir } = files({ good: WORK, two: `${WORK}\n${HOME}`, open: WORK });
    Bun.spawnSync(["chmod", "640", of.open ?? ""]);
    const accounts = ["good", "two", "open", "gone"].map((key) => `${key}=${dir}/${key};primary`);
    const env = { DESK_GOOGLE_ACCOUNTS: accounts.join(","), DESK_GOOGLE_CLIENT_FILE: client };
    expect(settings(env).calendar.accounts.map(({ signIn, problem }) => [signIn, problem])).toEqual(
      [
        [WORK, null],
        [null, "The file must hold one sign-in and nothing else."],
        [null, "Other users of this host can open the file. Give it mode 600."],
        [null, "The file cannot be read (ENOENT)."],
      ],
    );
    writeFileSync(client, CLIENT.client_secret);
    const { calendar } = settings(env);
    expect(calendar.client).toBeNull();
    expect(calendar.accounts[0]?.problem).toBe(
      "The application's file is no use. It must hold client_id and client_secret.",
    );
  });
});

test("with no settings it is off, and nothing is asked of Google", async () => {
  const it = await reading(false);
  expect(await it.open()).toEqual({ date: DAY, on: false });
  await it.pass(31);
  expect(it.google.asked).toEqual([]);
  expect(await it.health()).toEqual({ on: false, problem: null, accounts: [] });
});

test("only the person is given a day, and it has to be one", async () => {
  const { desk } = await reading(false);
  expect((await desk.bot("GET", `/api/calendar/days/${DAY}`)).statusCode).toBe(403);
  for (const bad of ["2027-02-30", "today", "2027-3-1"]) {
    const reply = await desk.person("GET", `/api/calendar/days/${bad}`);
    expect(reply.statusCode).toBe(400);
    expect(reply.json().message).toContain("must be a day");
  }
});

describe("a day", () => {
  test("has the events of two accounts and three calendars in one list", async () => {
    const it = await reading();
    it.put(it.work, "primary", [
      timed("late", at("15"), at("16")),
      timed("early", "2027-03-10T14:00:00Z", "2027-03-10T15:00:00Z"),
    ]);
    it.put(it.work, TRIPS, [allDay("hut", "2027-03-09", "2027-03-12")]);
    it.put(it.home, "primary", [
      timed("between", at("12"), at("13")),
      allDay("birthday", DAY, "2027-03-11"),
    ]);
    await it.pass(5);
    await it.pass(25);
    const day = await it.day();
    expect(day.events.map(({ id, account, calendar }) => [id, account, calendar])).toEqual([
      ["hut", "work", "work-trips"],
      ["birthday", "home", "home"],
      ["early", "work", "work"],
      ["between", "home", "home"],
      ["late", "work", "work"],
    ]);
    expect(day.events[0]).toEqual({
      id: "hut",
      account: "work",
      calendar: "work-trips",
      start: "2027-03-09",
      end: "2027-03-12",
      all_day: true,
      title: "Event hut",
      cancelled: false,
      series: false,
      others: false,
      declined: false,
      kind: null,
      join: null,
      listed: false,
      pad: null,
    });
    expect(day).toMatchObject({
      date: DAY,
      on: true,
      stale: false,
      read_at: "2027-03-10T12:30:00.000Z",
      accounts: [
        { key: "work", state: "read" },
        { key: "home", state: "read" },
      ],
    });
  });

  test("asks for the fields it shows, and keeps nothing else Google says", async () => {
    const it = await reading();
    const secret = "Bring the blue folder";
    it.put(it.work, "primary", [
      timed("a", at("09"), at("10"), {
        description: secret,
        location: secret,
        attendees: [{ email: "someone@example.com", displayName: secret, comment: secret }],
        organizer: { email: "someone@example.com" },
        hangoutLink: secret,
        conferenceData: {
          notes: secret,
          entryPoints: [{ entryPointType: "video", uri: `http://${secret}`, passcode: secret }],
        },
      }),
    ]);
    await it.pass(30);
    expect((await it.day()).events).toHaveLength(1);
    const asked = it.google.asked.filter(({ path }) => path.endsWith("/events"));
    expect(new Set(asked.map(({ query }) => query.get("fields")))).toEqual(
      new Set([
        "etag,nextPageToken,items(id,status,summary,recurringEventId,start(date,dateTime),end(date,dateTime),attendees(self,resource,responseStatus),attendeesOmitted,eventType,hangoutLink,conferenceData(entryPoints(entryPointType,uri)))",
      ]),
    );
    const { path } = await makeBackup(it.config.dataDir, tempDir());
    const kept = readFileSync(join(path, DB_FILE), "latin1");
    expect(kept).toContain("Event a");
    for (const text of [kept, JSON.stringify(await it.open()), ...it.lines]) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain("someone@example.com");
    }
    for (const line of it.lines) expect(line).not.toContain("Event a");
  });

  test("lists what is a meeting, and nothing else", async () => {
    const it = await reading();
    const me = { self: true, responseStatus: "accepted" };
    const other = { email: "kim@example.com", responseStatus: "needsAction" };
    const meet = "https://meet.example.com/abc-defg-hij";
    const video = (uri: string, entryPointType = "video") => ({
      conferenceData: { entryPoints: [{ entryPointType, uri }] },
    });
    const all = {
      others: { attendees: [me, other] },
      crowd: { attendees: [me], attendeesOmitted: true },
      link: video(meet),
      hangout: { hangoutLink: meet },
      hold: {},
      room: { attendees: [me, { resource: true }] },
      phone: video("tel:+1-555-0100", "phone"),
      plain: video("http://meet.example.com/abc"),
      script: video("javascript:alert(1)"),
      focus: { eventType: "focusTime", attendees: [me, other], hangoutLink: meet },
      away: { eventType: "outOfOffice", attendees: [me, other] },
      place: { eventType: "workingLocation", hangoutLink: meet },
      declined: {
        attendees: [{ self: true, responseStatus: "declined" }, other],
        hangoutLink: meet,
      },
      gone: { attendees: [me, other], status: "cancelled" },
    };
    it.put(it.work, "primary", [
      allDay("marker", DAY, "2027-03-11", { attendees: [me, other], hangoutLink: meet }),
      ...Object.entries(all).map(([id, more]) => timed(id, at("09"), at("10"), more)),
    ]);
    await it.pass(30);
    const { events } = await it.day();
    expect(events).toHaveLength(15);
    expect(events.filter(({ listed }) => listed).map(({ id }) => id)).toEqual([
      "crowd",
      "hangout",
      "link",
      "others",
    ]);
    const links = Object.fromEntries(events.map((event) => [event.id, event.join]));
    expect(links).toMatchObject({
      link: meet,
      hangout: meet,
      phone: null,
      plain: null,
      script: null,
    });
    expect(events.find(({ id }) => id === "declined")).toMatchObject({ declined: true });
    expect(events.find(({ id }) => id === "focus")).toMatchObject({ kind: "focusTime" });
    const { path } = await makeBackup(it.config.dataDir, tempDir());
    expect(readFileSync(join(path, DB_FILE), "latin1")).not.toContain("kim@example.com");
  });

  test("lists an event that has a pad, whatever it is", async () => {
    const it = await reading(true, {}, new BotRepository());
    await it.desk.app.records.sync();
    it.put(it.work, "primary", [timed("hold", at("09"), at("10")), timed("b", at("11"), at("12"))]);
    await it.pass(30);
    const listed = async () =>
      (await it.day()).events.filter((event) => event.listed).map(({ id }) => id);
    expect(await listed()).toEqual([]);
    const { pads } = it.desk.app;
    const name = { key: "event:work--hold", kind: "event", of: "work--hold" } as const;
    pads.lock(name, "device-0123456789", "A browser", true);
    await pads.save(
      name,
      { name: "Sam", email: "sam@example.com" },
      {
        body: "- Bring the map",
        base: null,
        device: "device-0123456789",
        event: { calendar: "work", event: "hold", start: at("09"), title: "Event hold" },
      },
    );
    expect(await listed()).toEqual(["hold"]);
  });

  test("has each occurrence of what repeats, on its own day", async () => {
    const it = await reading();
    const series = { recurringEventId: "standup" };
    it.put(it.work, "primary", [
      timed("standup_1", at("09"), at("10"), series),
      timed("standup_2", at("09", "2027-03-11"), at("10", "2027-03-11"), series),
      timed("once", at("11"), at("12")),
    ]);
    await it.pass(30);
    expect((await it.day()).events.map(({ id, series: is }) => [id, is])).toEqual([
      ["standup_1", true],
      ["once", false],
    ]);
    expect((await it.day("2027-03-11")).events.map(({ id }) => id)).toEqual(["standup_2"]);
    const asked = it.google.asked.find(({ path }) => path.endsWith("/events"));
    expect(asked?.query.get("singleEvents")).toBe("true");
  });

  test("is one of the Desk's zone, whatever the host's zone and an event's are", async () => {
    const it = await reading();
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).not.toBe(ZONE);
    it.put(it.work, "primary", [
      // 11 pm here, and the next day in UTC.
      timed("eleven", "2027-03-11T04:00:00Z", "2027-03-11T04:30:00Z"),
      timed("midnight", "2027-03-11T05:00:00Z", "2027-03-11T05:00:00Z"),
      timed("until midnight", "2027-03-11T03:00:00Z", "2027-03-11T05:00:00Z"),
      timed("over midnight", "2027-03-11T04:30:00Z", "2027-03-11T06:00:00Z"),
      // Of a calendar far away. Its day is the date it says, here as well.
      allDay("holiday", "2027-03-11", "2027-03-12"),
    ]);
    await it.pass(30);
    const on = async (date: string) => (await it.day(date)).events.map(({ id }) => id);
    expect(await on(DAY)).toEqual(["until midnight", "eleven", "over midnight"]);
    expect(await on("2027-03-11")).toEqual(["holiday", "over midnight", "midnight"]);
    const { query } = it.google.asked.find(({ path }) => path.endsWith("/events")) ?? {};
    expect(query?.get("timeZone")).toBe(ZONE);
  });

  test("keeps what was cancelled for as long as Google says so, with what it last said", async () => {
    const it = await reading();
    const event = timed("a", at("09"), at("10"));
    it.put(it.work, "primary", [event, timed("b", at("11"), at("12"))]);
    await it.pass(30);
    it.put(it.work, "primary", [
      { id: "a", status: "cancelled" },
      { id: "never seen", status: "cancelled" },
      timed("b", at("11"), at("12"), { status: "cancelled" }),
    ]);
    await it.pass(30);
    expect((await it.day()).events).toMatchObject([
      { id: "a", cancelled: true, start: at("09"), title: "Event a" },
      { id: "b", cancelled: true, start: at("11"), title: "Event b" },
    ]);
    it.put(it.work, "primary", []);
    await it.pass(30);
    expect((await it.day()).events).toEqual([]);
  });

  test("is read over all its pages", async () => {
    const it = await reading();
    it.google.pageSize = 2;
    const hours = ["09", "10", "11", "12", "13"];
    it.put(
      it.work,
      "primary",
      hours.map((hour) => timed(hour, at(hour), at(hour))),
    );
    await it.pass(30);
    expect((await it.day()).events.map(({ id }) => id)).toEqual(hours);
    // The first page alone does not say that the others are as they were.
    it.put(
      it.work,
      "primary",
      hours.slice(0, 4).map((hour) => timed(hour, at(hour), at(hour))),
    );
    await it.pass(30);
    expect((await it.day()).events.map(({ id }) => id)).toEqual(hours.slice(0, 4));
  });

  test("has a title in one line with nothing hidden, or none", async () => {
    const it = await reading();
    it.put(it.work, "primary", [
      timed("a", at("09"), at("10"), { summary: "Trail\ncommittee\u202e " }),
      timed("b", at("10"), at("11"), { summary: undefined }),
    ]);
    await it.pass(30);
    expect((await it.day()).events.map(({ title }) => title)).toEqual(["Trail committee", ""]);
  });
});

describe("the pace", () => {
  test("today and the next 7 days are asked for every 30 minutes", async () => {
    const it = await reading();
    // Three calendars, eight days.
    expect(it.google.lately()).toHaveLength(24);
    expect(new Set(it.google.asked.map(({ method }) => method)).size).toBe(0);
    await it.pass(29);
    expect(it.google.lately()).toEqual([]);
    await it.pass(1);
    const again = it.google.lately();
    expect(again).toHaveLength(24);
    // Each names the version it has.
    expect(again.every((line) => line.startsWith("304 "))).toBe(true);
  });

  test("the open day is asked for every 5 minutes, and only while a page shows it", async () => {
    const it = await reading();
    const far = "2027-06-01";
    it.google.lately();
    await it.day(far);
    expect(it.google.lately()).toHaveLength(3);
    await it.pass(4);
    await it.open(far);
    await it.look();
    expect(it.google.lately()).toEqual([]);
    await it.pass(1);
    expect(it.google.lately()).toHaveLength(3);
    // No page asks any more.
    await it.pass(6);
    expect(it.google.lately()).toEqual([]);
  });

  test("a past day is asked for only when it is opened", async () => {
    const it = await reading();
    it.google.lately();
    const past = "2027-03-01";
    await it.pass(30);
    const starts = it.google.asked.map(({ query }) => query.get("timeMax") ?? "");
    expect(starts.every((to) => to === "" || to > `${DAY}T`)).toBe(true);
    it.google.lately();
    await it.day(past);
    expect(it.google.lately()).toHaveLength(3);
    await it.pass(20);
    expect(it.google.lately()).toEqual([]);
    await it.day(past);
    expect(it.google.lately()).toHaveLength(3);
  });

  test("an account makes no more than its requests in a minute", async () => {
    const it = await reading();
    for (let n = 1; n <= 60; n++) await it.open(daysOn("2027-07-01", n));
    await it.look();
    const mine = () =>
      it.google.asked.filter(({ authorization, form }) =>
        authorization ? authorization.endsWith("1") : form.get("refresh_token") === WORK,
      ).length;
    expect(mine()).toBeLessThanOrEqual(PER_MINUTE);
    const all = it.google.asked.length;
    await it.pass(1);
    expect(it.google.asked.length).toBeGreaterThan(all);
  });

  test("access is traded for once in an hour, and again when Google ends it early", async () => {
    const it = await reading();
    const trades = () => it.google.asked.filter(({ path }) => path === "/token").length;
    expect(trades()).toBe(2);
    await it.pass(30);
    expect(trades()).toBe(2);
    it.google.endAccess();
    await it.pass(30);
    expect(trades()).toBe(4);
    expect((await it.health()).problem).toBeNull();
  });

  test.each([
    ["429", () => new Response("{}", { status: 429, headers: { "retry-after": "600" } })],
    [
      "403",
      () =>
        new Response(JSON.stringify({ error: { errors: [{ reason: "rateLimitExceeded" }] } }), {
          status: 403,
          headers: { "retry-after": "600" },
        }),
    ],
  ])(
    "a %s stops its account for as long as Google says, and the other goes on",
    async (_, refusal) => {
      const it = await reading();
      it.google.refuses.set(WORK, refusal);
      it.google.lately();
      await it.pass(30);
      // One request of that account, and all eight of the other.
      expect(it.google.lately()).toHaveLength(9);
      expect((await it.health()).accounts).toMatchObject([
        { key: "work", state: "limited", last_error: { state: "limited" } },
        { key: "home", state: "read", last_error: null },
      ]);
      it.google.refuses.clear();
      await it.pass(9);
      expect(it.google.lately()).toEqual([]);
      await it.pass(1);
      expect(it.google.lately()).toHaveLength(16);
      expect((await it.health()).accounts[0]).toMatchObject({
        state: "read",
        problem: null,
        last_error: { state: "limited", at: "2027-03-10T12:30:00.000Z" },
      });
    },
  );

  test("waits longer each time when Google does not say how long", async () => {
    const it = await reading();
    it.google.refuses.set(WORK, () => new Response("no", { status: 503 }));
    it.google.lately();
    await it.pass(30);
    const tries: number[] = [];
    for (let minute = 1; minute <= 16; minute++) {
      it.google.lately();
      await it.pass(1);
      if (it.google.lately().length) tries.push(minute);
    }
    expect(tries).toEqual([1, 3, 7, 15]);
    expect((await it.health()).accounts[0].state).toBe("unreachable");
  });
});

describe("an account that cannot be read", () => {
  test.each([
    ["ended", "expired", "Google ended the sign-in. It has to be allowed again."],
    ["refused", "refused", "Google does not let this sign-in read the calendar."],
  ] as const)("is %s by itself, and keeps what it had", async (how, state, problem) => {
    const it = await reading();
    it.put(it.work, "primary", [timed("a", at("09"), at("10"))]);
    it.put(it.home, "primary", [timed("b", at("11"), at("12"))]);
    await it.pass(30);
    await it.day();
    const from = it.store.latestCursor();
    if (how === "ended") it.work.ended = true;
    else it.google.refuses.set(WORK, () => new Response("{}", { status: 403 }));
    it.google.endAccess();
    it.put(it.home, "primary", [timed("c", at("11"), at("12"))]);
    await it.pass(5);
    const day = await it.day();
    expect(day.events.map(({ id }) => id)).toEqual(["a", "c"]);
    expect(day.accounts).toEqual([
      { key: "work", state, read_at: "2027-03-10T12:30:00.000Z" },
      { key: "home", state: "read", read_at: "2027-03-10T12:35:00.000Z" },
    ]);
    // The open page hears of both.
    expect(it.notices(from)).toContainEqual({ type: "calendar.day", subjects: { date: DAY } });
    expect(await it.health()).toMatchObject({
      problem: `work: ${problem}`,
      accounts: [
        { key: "work", state, problem, read_at: "2027-03-10T12:30:00.000Z" },
        { state: "read" },
      ],
    });
    // It is not asked again with each look.
    it.google.lately();
    const { length } = it.google.asked;
    await it.pass(1);
    expect(it.google.asked.length).toBe(length);
    await it.pass(60);
    expect(await it.open()).toMatchObject({ stale: true });
  });

  test("says so when its file is no use, and Google is not asked for it", async () => {
    const { client, of } = files({ home: HOME });
    const it = await reading(false, {
      DESK_GOOGLE_CLIENT_FILE: client,
      DESK_GOOGLE_ACCOUNTS: `work=${of.home}-gone;primary,home=${of.home};primary`,
    });
    expect((await it.health()).accounts).toMatchObject([
      { key: "work", state: "unreadable", problem: "The file cannot be read (ENOENT)." },
      { key: "home", state: "read" },
    ]);
    expect(it.google.asked.some(({ form }) => form.get("refresh_token") === WORK)).toBe(false);
  });

  test("is not whole when one of its calendars is gone, and the others are read", async () => {
    const it = await reading();
    it.put(it.work, TRIPS, [timed("old", at("08"), at("09"))]);
    await it.pass(30);
    it.work.calendars.delete(TRIPS);
    it.put(it.work, "primary", [timed("new", at("09"), at("10"))]);
    await it.pass(30);
    const day = await it.day();
    expect(day.events.map(({ id }) => id)).toEqual(["old", "new"]);
    expect(day.accounts[0]).toMatchObject({
      state: "incomplete",
      read_at: "2027-03-10T12:30:00.000Z",
    });
    expect((await it.health()).problem).toBe("work: One of its calendars was not found.");
  });
});

test("no part of a credential is in an answer, the log, the store or a request but its own", async () => {
  const it = await reading();
  const said: string[] = [];
  const ask = async () => {
    said.push((await it.desk.bot("GET", "/api/bot/health")).body);
    said.push((await it.desk.person("GET", `/api/calendar/days/${DAY}`)).body);
  };
  await ask();
  const echo = `${WORK} ${CLIENT.client_secret} made-up-access-0001`;
  const answers = [
    () => new Response(echo, { status: 200 }),
    () => new Response(echo, { status: 500 }),
    () => new Response(JSON.stringify({ error: { message: echo } }), { status: 403 }),
    () => new Response(null, { status: 302, headers: { location: `${it.google.api}/elsewhere` } }),
    () => new Response(echo, { status: 401 }),
  ];
  for (const answer of answers) {
    it.google.refuses.set(WORK, answer);
    await it.pass(60);
    await ask();
  }
  it.google.endAccess();
  it.google.refuses.clear();
  for (const status of [200, 400, 401, 500]) {
    it.google.tokenRefusals.push(new Response(echo, { status }), new Response(echo, { status }));
    await it.pass(60);
    await ask();
  }
  expect(it.google.asked.some(({ path }) => path.includes("elsewhere"))).toBe(false);
  // Every request is a read, but for the trade of a sign-in for access.
  for (const { method, path, authorization, form, query } of it.google.asked) {
    expect(method).toBe(path === "/token" ? "POST" : "GET");
    if (path === "/token") expect(form.get("grant_type")).toBe("refresh_token");
    else expect(authorization).toStartWith("Bearer made-up-access-");
    expect(String(query)).not.toContain("made-up");
  }
  const { path } = await makeBackup(it.config.dataDir, tempDir());
  const kept = readFileSync(join(path, DB_FILE), "latin1");
  expect(said.join("")).toContain("Google answered 302.");
  for (const text of [...said, ...it.lines, kept]) {
    for (const secret of [WORK, HOME, CLIENT.client_secret, CLIENT.client_id, "made-up-access"]) {
      expect(text).not.toContain(secret);
    }
  }
});

test("a mirror that is more than an hour old is stale, and is not once it is read again", async () => {
  const it = await reading();
  it.google.refuses.set(WORK, () => new Response("no", { status: 503 }));
  await it.pass(60);
  expect(await it.open()).toMatchObject({ stale: false, read_at: "2027-03-10T12:00:00.000Z" });
  await it.pass(1);
  expect(await it.open()).toMatchObject({ stale: true, read_at: "2027-03-10T12:00:00.000Z" });
  const from = it.store.latestCursor();
  it.google.refuses.clear();
  await it.pass(30);
  expect(await it.open()).toMatchObject({ stale: false });
  expect(it.notices(from)).toContainEqual({ type: "calendar.day", subjects: { date: DAY } });
});

test("a change is a notice for its day alone: no check item, no wake, no push", async () => {
  const it = await reading();
  const from = it.store.latestCursor();
  await it.pass(30);
  expect(it.notices(from)).toEqual([]);
  it.put(it.work, "primary", [timed("a", at("09"), at("10"))]);
  await it.pass(30);
  expect(it.notices(from)).toEqual([{ type: "calendar.day", subjects: { date: DAY } }]);
  const live = (await it.desk.person("GET", "/api/live")).json() as Batch;
  const [epoch] = live.cursor.split(".");
  const { events } = (
    await it.desk.person("GET", `/api/live?after=${epoch}.${from}`)
  ).json() as Batch;
  expect(events).toMatchObject([{ type: "calendar.day", subjects: { date: DAY } }]);
  expect(JSON.stringify(events)).not.toContain("Event a");
  const inbox = (await it.desk.bot("GET", "/api/bot/inbox?since=2027-01-01T00:00:00Z")).json();
  expect(inbox.messages).toEqual([]);
  expect(it.desk.pushed).toEqual([]);
  expect(await Bun.file(it.config.wakeFile ?? "").exists()).toBe(false);
});

describe("the mirror", () => {
  test("is in a backup, and is there before Google answers again", async () => {
    const it = await reading();
    it.put(it.work, "primary", [timed("a", at("09"), at("10"))]);
    await it.pass(30);
    const { path } = await makeBackup(it.config.dataDir, tempDir());
    const target = join(tempDir(), "restored");
    await restoreBackup(path, target);
    it.google.refuses.set(WORK, () => new Response("no", { status: 503 }));
    const config = { ...it.config, dataDir: target, logLevel: "silent" };
    const again = await TestDesk.start(config, () => new Date(`${DAY}T12:40:00Z`), {
      google: it.google,
    });
    const day = (await again.person("GET", `/api/calendar/days/${DAY}`)).json();
    expect(day).toMatchObject({ events: [{ id: "a" }], read_at: "2027-03-10T12:30:00.000Z" });
  });

  test("loses what belongs to an account or a calendar that is not set any more", async () => {
    const it = await reading();
    it.put(it.work, "primary", [timed("a", at("09"), at("10"))]);
    it.put(it.home, "primary", [timed("b", at("09"), at("10"))]);
    await it.pass(30);
    await it.desk.app.close();
    const [work, home] = it.config.calendar.accounts;
    if (!work || !home) throw new Error("There are two.");
    const google = { api: "http://127.0.0.1:1", token: "http://127.0.0.1:1" };
    const kept = async (accounts: (typeof work)[]) => {
      const calendar = { ...it.config.calendar, accounts };
      const config = { ...it.config, calendar, logLevel: "silent" };
      const desk = await TestDesk.start(config, undefined, { google });
      const ids = ["work", "home"].flatMap((key) =>
        desk.app.store.calendar.events(key, DAY).map(({ id }) => id),
      );
      await desk.app.close();
      return ids;
    };
    expect(await kept([work, home])).toEqual(["a", "b"]);
    // A file that is no use for now loses nothing.
    expect(await kept([{ ...work, signIn: null, problem: "Gone." }, home])).toEqual(["a", "b"]);
    expect(await kept([{ ...work, calendars: [{ key: "work", id: TRIPS }] }, home])).toEqual(["b"]);
    expect(await kept([])).toEqual([]);
  });

  test("from before it knew what a meeting is, is dropped once and read whole again", async () => {
    const it = await reading();
    it.put(it.work, "primary", [
      timed("a", at("09"), at("10"), { hangoutLink: "https://a.example" }),
    ]);
    await it.pass(30);
    await it.desk.app.close();
    const old = new Database(join(it.config.dataDir, DB_FILE));
    withoutWorkReferences(old);
    withoutActs(old);
    withoutWorkReports(old);
    for (const name of ["others", "declined", "kind", "join"]) {
      old.run(`ALTER TABLE calendar_events DROP COLUMN "${name}"`);
    }
    old.run(`PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes('"join" TEXT'))}`);
    old.close();
    it.google.lately();
    const config = { ...it.config, logLevel: "silent" };
    const now = () => new Date(`${DAY}T12:31:00Z`);
    const again = await TestDesk.start(config, now, { google: it.google });
    await again.app.calendar.look();
    const day = (await again.person("GET", `/api/calendar/days/${DAY}`)).json() as CalendarDay;
    expect(day).toMatchObject({ events: [{ id: "a", join: "https://a.example/", listed: true }] });
    // Whole, and not "nothing is new". The sign-in is the one it had.
    expect(it.google.lately().every((line) => line.startsWith("200 "))).toBe(true);
    expect(again.app.store.integrityProblems()).toEqual([]);
    await again.app.close();
    // Once: the next start has it, and asks nothing.
    const third = await TestDesk.start(config, now, { google: it.google });
    await third.app.calendar.look();
    expect(it.google.lately()).toEqual([]);
    expect(third.app.store.calendar.events("work", DAY)).toHaveLength(1);
  });

  test("is added to a store from the version before, in place", () => {
    const dataDir = join(tempDir(), "data");
    const before = new Store(dataDir);
    const { thread } = startedByBot(before, "Hut trip", { text: "An old one" });
    before.close();
    const old = new Database(join(dataDir, DB_FILE));
    withoutWorkReferences(old);
    withoutActs(old);
    withoutWorkReports(old);
    withoutSentLines(old);
    withoutOwedWakes(old);
    withoutLooks(old);
    withoutBotStarts(old);
    withoutCalendar(old);
    old.run(
      `PRAGMA user_version = ${MIGRATIONS.findIndex((sql) => sql.includes("calendar_days"))}`,
    );
    old.close();
    const now = new Store(dataDir);
    try {
      expect(now.thread(thread, "").title).toBe("Hut trip");
      expect(now.calendar.day("work", DAY)).toBeNull();
      expect(now.changesAfter(0)?.[0]?.subjects).toEqual({ thread });
      expect(now.integrityProblems()).toEqual([]);
    } finally {
      now.close();
    }
  });
});
