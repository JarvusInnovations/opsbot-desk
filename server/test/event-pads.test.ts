import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Annotation,
  type CalendarDay,
  LIMITS,
  type OpenedPad,
  type Pad,
  type PadTodo,
} from "../src/api.ts";
import { annotationsIn, asSeen, eventPadId } from "../src/event-pads.ts";
import { BotRepository } from "./bot-repository.ts";
import { CLIENT, type FakeEvent, testGoogle } from "./fake-google.ts";
import { ME, TestDesk, sendKey, tempDir } from "./helpers.ts";
import { CHROME, IS_OLD, LAPTOP, PHONE } from "./pad-desk.ts";

/*
 * The pads of events, with a stand-in for Google on one side and the bot's repository on the other. As
 * the other tests of pads they run twice: with the server's clone, and in the bot's checkout.
 */

const MINUTE = 60_000;
const DAY = "2027-03-10";
const NEXT = "2027-03-12";
const at = (hour: string, day = DAY) => `${day}T${hour}:00-05:00`;
const PLACE = "room: 3B";
const GUEST = { email: "kim@example.com", displayName: "Kim Guest", responseStatus: "accepted" };
const attendees = [{ self: true, responseStatus: "accepted" }, GUEST];

const timed = (id: string, hour = "09", day = DAY, more: object = {}): FakeEvent => ({
  id,
  summary: `Event ${id}`,
  status: "confirmed",
  start: { dateTime: at(`${hour}:00`, day) },
  end: { dateTime: at(`${hour}:30`, day) },
  attendees,
  ...more,
});

async function calendarDesk() {
  let now = Date.parse(`${DAY}T12:00:00Z`);
  const google = testGoogle();
  const work = google.account("made-up-work-01", { primary: [] });
  const home = google.account("made-up-home-01", { primary: [] });
  const dir = tempDir();
  const file = (name: string, words: string) => {
    writeFileSync(join(dir, name), words, { mode: 0o600 });
    return join(dir, name);
  };
  const env = {
    DESK_TIME_ZONE: "America/New_York",
    DESK_GOOGLE_CLIENT_FILE: file("client", JSON.stringify(CLIENT)),
    DESK_GOOGLE_ACCOUNTS: `work=${file("work", "made-up-work-01")};primary,home=${file("home", "made-up-home-01")};primary`,
  };
  const bot = new BotRepository();
  const config = IS_OLD ? bot.oldConfig(env) : bot.config(env);
  const desk = await TestDesk.start(config, () => new Date(now), { google });
  const { calendar, pads, records } = desk.app;
  await records.sync();
  await calendar.look();
  const repository = IS_OLD ? bot.checkout : join(config.dataDir, "records.git");
  const git = (...args: string[]) => bot.at(repository, ...args);
  const url = (key: string) => `/api/pads/${encodeURIComponent(key)}`;
  const read = async (key: string, device = LAPTOP): Promise<OpenedPad> =>
    (await desk.person("GET", `${url(key)}?device=${device}`)).json();
  const lock = (key: string, device = LAPTOP, take = false) =>
    desk.app.inject({
      method: "POST",
      url: `${url(key)}/lock`,
      headers: { ...ME, "x-desk": "1", "user-agent": CHROME },
      payload: { device, take },
    });
  const put = (key: string, payload: object) =>
    desk.person("PUT", url(key), { base: null, device: LAPTOP, ...payload });
  const day = async (date = DAY) => {
    const found = (await desk.person("GET", `/api/calendar/days/${date}`)).json() as CalendarDay;
    if (!found.on) throw new Error("It is off.");
    return found;
  };
  const annotate = (event: string, set: Record<string, string>, more: object = {}) =>
    desk.bot("POST", "/api/bot/pads/annotations", {
      event,
      set: Object.entries(set).map(([label, value]) => ({ label, value })),
      ...more,
    });
  return {
    desk,
    bot,
    git,
    day,
    read,
    lock,
    put,
    annotate,
    url,
    /** What the calendars have from now on, once the server has read it and the pads have followed. */
    async has(events: FakeEvent[], others: FakeEvent[] = []) {
      work.calendars.set("primary", events);
      home.calendars.set("primary", others);
      now += 31 * MINUTE;
      await calendar.look();
      await pads.follow([]);
    },
    /** Opens the pad of an event from its day and saves it, as the page does. */
    async note(id: string, body: string, date = DAY): Promise<string> {
      const event = (await day(date)).events.find((one) => one.id === id);
      const key = event?.pad?.key;
      if (!event || !key) throw new Error("There is no such event.");
      await lock(key);
      const { pad } = await read(key);
      const { calendar: of, start, title } = event;
      const sent = { calendar: of, event: id, start, title };
      const reply = await put(key, { body, base: pad.version, event: sent });
      if (reply.statusCode !== 200) throw new Error(reply.body);
      return key;
    },
    files: () => {
      const tree = git("for-each-ref", "refs/heads/desk/pads")
        ? git("ls-tree", "-r", "--name-only", "desk/pads", "pads/")
        : "";
      return tree ? tree.split("\n") : [];
    },
    commits: () => git("log", "--format=%an|%s", "desk/pads").split("\n"),
    listed: async (date = DAY) =>
      (await day(date)).events.filter((event) => event.listed).map(({ id }) => id),
  };
}

describe("the id of an event's pad", () => {
  test("keeps what is safe, and tells apart what becomes the same", () => {
    expect(eventPadId("work", "evt7f3a", null)).toBe("work--evt7f3a");
    expect(eventPadId("work", "evt_2027", DAY)).toBe(`work--evt_2027--${DAY}`);
    const ids = ["a/b", "a.b", "a_b", "a b", "a--b", "é", "_"].map((id) =>
      eventPadId("work", id, null),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toMatch(/^work--a_b-[0-9a-f]{8}$/);
    expect(ids[2]).toBe("work--a_b");
    expect(eventPadId("work", "x", null)).not.toBe(eventPadId("work-trips", "x", null));
  });

  test("cannot lead out of its folder, and fits in an address", () => {
    for (const id of [
      "../../x",
      "/etc/x",
      "..",
      ".",
      "a\0b",
      "a\nb",
      "%2e%2e%2f",
      "x".repeat(1024),
    ]) {
      const made = eventPadId("sam@example.com", id, DAY);
      expect(made).toMatch(/^[\w-]+$/);
      expect(made.length).toBeLessThanOrEqual(LIMITS.padId);
    }
    const long = "x".repeat(1000);
    expect(eventPadId("work", `${long}a`, null)).not.toBe(eventPadId("work", `${long}b`, null));
  });
});

test("what is seen of an event changes its pad only where it is news", () => {
  const event = {
    calendar: "work",
    event: "a",
    first_start: at("09:00"),
    start: at("09:00"),
    title: "A",
  };
  const now = { calendar: "work", id: "a", start: at("09:00"), title: "A", cancelled: false };
  expect(asSeen(event, now)).toBeNull();
  expect(asSeen(event, { ...now, start: "2027-03-10T14:00:00.000Z" })).toBeNull();
  expect(asSeen(event, { ...now, start: DAY })?.start).toBe(DAY);
  expect(asSeen(event, { ...now, title: "", start: DAY, cancelled: true })).toEqual({
    ...event,
    cancelled: true,
  });
  expect(asSeen({ ...event, cancelled: true }, now)).toEqual(event);
});

describe("the pad of an event", () => {
  test("is offered by the day, and is a record once something was typed", async () => {
    const { has, day, read, note, files, git } = await calendarDesk();
    await has([timed("a"), timed("hold", "11", DAY, { attendees: [] })]);
    expect((await day()).events.map(({ id, listed, pad }) => [id, listed, pad])).toEqual([
      ["a", true, { key: "event:work--a", lines: 0 }],
      ["hold", false, { key: "event:work--hold", lines: 0 }],
    ]);
    expect((await read("event:work--a")).pad).toMatchObject({ version: null, day: null, body: "" });
    await note("a", "");
    expect(files()).toEqual([]);
    await note("a", "- The sign\n- [ ] Paint it");
    expect(files()).toEqual(["pads/events/2027/03/work--a.md"]);
    expect((await day()).events[0]?.pad).toEqual({ key: "event:work--a", lines: 2 });
    // Of who comes nothing is anywhere, and neither is the way to join.
    const all = git("log", "-p", "--format=%B", "desk/pads");
    expect(all).toContain("The sign");
    expect(all).not.toMatch(/kim|guest|attendee|others|join/i);
  });

  test("is one for each occurrence, and one for each calendar", async () => {
    const { has, day, note, files } = await calendarDesk();
    const series = { recurringEventId: "weekly" };
    await has(
      [timed("weekly_1", "09", DAY, series), timed("weekly_2", "09", NEXT, series)],
      [timed("weekly_1")],
    );
    const first = await note("weekly_1", "- First");
    const second = await note("weekly_2", "- Second", NEXT);
    expect([first, second]).toEqual([
      `event:work--weekly_1--${DAY}`,
      `event:work--weekly_2--${NEXT}`,
    ]);
    expect((await day()).events.map(({ calendar, pad }) => [calendar, pad])).toEqual([
      ["work", { key: first, lines: 1 }],
      ["home", { key: "event:home--weekly_1", lines: 0 }],
    ]);
    expect(files()).toHaveLength(2);
  });

  test("is not saved under a name that is not its event's", async () => {
    const { lock, put, files } = await calendarDesk();
    const event = {
      calendar: "work",
      event: "../../days/2027/03/x",
      start: at("09:00"),
      title: "",
    };
    for (const key of ["event:work--other", "event:home--a", "event:work--a--2027-03-11"]) {
      await lock(key);
      const reply = await put(key, { body: "- a", event: { ...event, event: "a" } });
      expect([reply.statusCode, reply.json().message]).toEqual([
        400,
        "This is not the pad of that event.",
      ]);
    }
    const key = `event:${eventPadId("work", event.event, null)}`;
    await lock(key);
    expect((await put(key, { body: "- a", event })).statusCode).toBe(200);
    expect(files()).toEqual([`pads/events/2027/03/${key.slice(6)}.md`]);
  });

  test("goes with its event to another day, and its text and its file stay", async () => {
    const { has, day, read, note, files, commits, listed, desk, lock, put } = await calendarDesk();
    await has([timed("a", "09", DAY, { recurringEventId: "s" })]);
    const key = await note("a", "- [ ] The sign");
    const before = await read(key);
    await has([timed("a", "15", NEXT, { recurringEventId: "s", summary: "Another name" })]);
    expect(await listed()).toEqual([]);
    expect((await day()).pads).toEqual([]);
    // It is the same pad, though a new one would have another name.
    expect((await day(NEXT)).events[0]?.pad).toEqual({ key, lines: 1 });
    const { pad } = await read(key);
    expect(pad).toMatchObject({
      body: "- [ ] The sign",
      version: before.pad.version,
      day: NEXT,
      event: { first_start: at("09:00"), start: at("15:00", NEXT), title: "Another name" },
    });
    expect(files()).toEqual([`pads/events/2027/03/work--a--${DAY}.md`]);
    expect(commits()[0]).toBe(`Desk|pads: Another name (now on ${NEXT})`);
    const { todos } = (await desk.person("GET", "/api/pads/todos")).json() as { todos: PadTodo[] };
    expect(todos).toMatchObject([{ key, day: NEXT, title: "Another name" }]);
    // Who was typing meanwhile goes on from the text they had.
    await lock(key);
    const reply = await put(key, { body: "- [x] The sign", base: before.pad.version });
    expect(reply.statusCode).toBe(200);
    expect((await read(key)).pad.event?.start).toBe(at("15:00", NEXT));
    const count = commits().length;
    await has([timed("a", "15", NEXT, { recurringEventId: "s", summary: "Another name" })]);
    expect(commits()).toHaveLength(count);
  });

  test("that was moved while its first words were typed is on the new day at once", async () => {
    const { has, day, lock, put, read, desk } = await calendarDesk();
    await has([timed("a")]);
    const [event] = (await day()).events;
    const key = event?.pad?.key ?? "";
    await has([timed("a", "09", NEXT)]);
    await lock(key);
    const sent = { calendar: "work", event: "a", start: event?.start, title: event?.title };
    await put(key, { body: "- a", event: sent });
    await desk.app.pads.follow([]);
    expect((await read(key)).pad.day).toBe(NEXT);
  });

  test("of a cancelled event stays on its day, and says so until it is on again", async () => {
    const { has, day, read, note, listed, commits } = await calendarDesk();
    await has([timed("a"), timed("b", "10")]);
    const key = await note("a", "- The sign");
    await has([{ id: "a", status: "cancelled" }, timed("b", "10", DAY, { status: "cancelled" })]);
    expect(await listed()).toEqual([]);
    expect((await day()).pads).toEqual([
      { key, title: "Event a", start: at("09:00"), lines: 1, cancelled: true },
    ]);
    expect(commits()[0]).toBe("Desk|pads: Event a (cancelled)");
    expect((await read(key)).pad).toMatchObject({ body: "- The sign", event: { cancelled: true } });
    // Google forgets it, and the pad does not.
    await has([]);
    expect((await day()).pads).toMatchObject([{ key, cancelled: true }]);
    await has([timed("a")]);
    expect((await day()).pads).toEqual([]);
    expect((await read(key)).pad.event).not.toHaveProperty("cancelled");
  });

  test("stays on its day without a word when its event is gone without one", async () => {
    const { has, day, note } = await calendarDesk();
    await has([timed("a")]);
    const key = await note("a", "- The sign");
    await has([]);
    expect((await day()).pads).toMatchObject([{ key, title: "Event a", cancelled: false }]);
  });

  test.skipIf(!IS_OLD)("follows once pads are back, when they were off meanwhile", async () => {
    const { has, note, read, desk, bot } = await calendarDesk();
    await has([timed("a")]);
    const key = await note("a", "- The sign");
    bot.git("checkout", "-q", "desk/pads");
    await has([timed("a", "09", NEXT)]);
    bot.git("checkout", "-q", "main");
    await desk.app.pads.follow([]);
    expect((await read(key)).pad.day).toBe(NEXT);
  });

  test("keeps an event in sight that is no meeting, until it is emptied", async () => {
    const { has, note, listed } = await calendarDesk();
    await has([timed("hold", "09", DAY, { attendees: [] })]);
    expect(await listed()).toEqual([]);
    await note("hold", "- Bring the map");
    expect(await listed()).toEqual(["hold"]);
    await note("hold", "");
    expect(await listed()).toEqual([]);
  });

  test("takes sent marks and the bot's lines as a day's does", async () => {
    const { has, note, read, desk, url } = await calendarDesk();
    await has([timed("a")]);
    const key = await note("a", "- [ ] The sign");
    const { pad } = await read(key);
    const sent = await desk.person("POST", `${url(key)}/send`, {
      lines: [1],
      version: pad.version,
      device: LAPTOP,
      thread: null,
      key: sendKey(),
    });
    expect(sent.statusCode).toBe(201);
    const { message } = sent.json();
    expect(message.pad).toMatchObject({ key, title: "Event a", day: DAY });
    await desk.person("DELETE", `${url(key)}/lock`, { device: LAPTOP });
    const added = await desk.bot("POST", `/api/bot/pads/${key}/lines`, {
      lines: [{ text: "Paint is in the shed" }],
    });
    expect(added.statusCode).toBe(201);
    expect((await read(key)).pad.body).toBe(
      `- [ ] The sign [sent](/chat/${message.thread})\n- Paint is in the shed ^bot`,
    );
  });
});

describe("annotations", () => {
  test("make a blank pad with its header filled, as one commit of the bot's", async () => {
    const { has, annotate, read, day, files, commits, git, desk } = await calendarDesk();
    await has([timed("a"), timed("hold", "11", DAY, { attendees: [] })]);
    const reply = await annotate("hold", { room: "3B", agenda: "https://example.com/a" });
    expect([reply.statusCode, reply.json()]).toEqual([
      200,
      {
        key: "event:work--hold",
        day: DAY,
        annotations: [
          { label: "room", value: "3B" },
          { label: "agenda", value: "https://example.com/a" },
        ],
        made: true,
      },
    ]);
    expect(files()).toEqual(["pads/events/2027/03/work--hold.md"]);
    expect(commits()).toEqual([
      "Assistant|pads: Event hold (annotations)",
      "Desk|feat(desk): define the pad sheets",
    ]);
    const { pad } = await read("event:work--hold");
    expect(pad).toMatchObject({ body: "", lines: 0, day: DAY });
    // In the order they were given, which a table of TOML would not keep.
    expect(pad.event?.annotations?.map(({ label }) => label)).toEqual(["room", "agenda"]);
    expect((await day()).events.map(({ id, listed }) => [id, listed])).toEqual([
      ["a", true],
      ["hold", true],
    ]);
    expect(git("show", "desk/pads:pads/events/2027/03/work--hold.md")).toContain('value = "3B"');
    const since = encodeURIComponent("2020-01-01T00:00:00Z");
    expect((await desk.bot("GET", `/api/bot/inbox?since=${since}`)).json().messages).toEqual([]);
    await Bun.sleep(30);
    expect(existsSync(desk.app.config.wakeFile ?? "")).toBe(false);
    expect(desk.pushed).toEqual([]);
  });

  test("are changed in their place and taken off, and the same again is no commit", async () => {
    const { has, annotate, commits, listed } = await calendarDesk();
    await has([timed("hold", "11", DAY, { attendees: [] })]);
    await annotate("hold", { room: "3B", door: "west" });
    const changed = await annotate("hold", { room: "4A", code: "none" }, { unset: ["door"] });
    expect(changed.json()).toMatchObject({
      annotations: [
        { label: "room", value: "4A" },
        { label: "code", value: "none" },
      ],
      made: false,
    });
    const count = commits().length;
    await annotate("event:work--hold", { room: "4A" });
    await annotate("work--hold", {}, { unset: ["never there"] });
    expect(commits()).toHaveLength(count);
    await annotate("hold", {}, { unset: ["room", "code"] });
    expect(await listed()).toEqual([]);
  });

  test("past a limit, or with something hidden, are refused and nothing is written", async () => {
    const { has, annotate, files, desk } = await calendarDesk();
    await has([timed("a")]);
    const refused = async (set: Record<string, string>, more?: object) => {
      const reply = await annotate("a", set, more);
      expect(reply.statusCode).toBe(400);
      return reply.json().message;
    };
    const many = Object.fromEntries(
      Array.from({ length: LIMITS.annotations + 1 }, (_, i) => [`label ${i}`, "x"]),
    );
    expect(await refused(many)).toContain("6 annotations at most, and this would be 7");
    for (const label of ["", " a", "a\nb", "a\u200bb", "a=b", "x".repeat(31), "\u202ea"]) {
      expect(await refused({ [label]: "x" })).toContain("A label is one line");
    }
    for (const value of ["", "a\nb", "a\tb", "a\u2028b", "a\u200bb", "\u202eb", "x".repeat(301)]) {
      expect(await refused({ room: value })).toContain("The value of “room” is one line");
    }
    expect(await refused({})).toContain("Say what to set");
    expect(await refused({ room: "3B" }, { unset: ["room"] })).toContain("twice");
    expect(await refused({ room: "\ud83c" })).toContain("half a character");
    const extra = { event: "a", set: [{ label: "a", value: "b", html: "<b>" }] };
    expect((await desk.bot("POST", "/api/bot/pads/annotations", extra)).statusCode).toBe(400);
    expect(files()).toEqual([]);
    const most = { ["x".repeat(30)]: "y".repeat(300) };
    expect((await annotate("a", most)).statusCode).toBe(200);
    expect(await refused(many)).toContain("at most");
  });

  test("do not wait for the device that types there, and take nothing from it", async () => {
    const { has, annotate, day, lock, put, read, note } = await calendarDesk();
    await has([timed("a"), timed("b", "10")]);
    const key = (await day()).events[0]?.pad?.key ?? "";
    await lock(key);
    expect((await annotate("a", { room: "3B" })).json().made).toBe(true);
    // The page opened it when it had no record.
    const event = { calendar: "work", event: "a", start: at("09:00"), title: "Event a" };
    expect((await put(key, { body: "- Typed", event })).statusCode).toBe(200);
    expect((await read(key)).pad).toMatchObject({
      body: "- Typed",
      event: { annotations: [{ label: "room", value: "3B" }] },
    });
    const other = await note("b", "- One");
    const { pad } = await read(other);
    await annotate("b", { room: "3B" });
    expect((await put(other, { body: "- Two", base: pad.version })).statusCode).toBe(200);
    // Text that somebody else saved is still not overwritten.
    await lock(other, PHONE, true);
    const late = await put(other, { body: "- Three", base: pad.version, device: PHONE });
    expect(late.json().error).toBe("stale_version");
    const blank = await put(other, { body: "- Three", device: PHONE });
    expect(blank.json().error).toBe("stale_version");
  });

  test("go with their event, and stay on its day when it is cancelled", async () => {
    const { has, annotate, read, day } = await calendarDesk();
    await has([timed("a", "09", DAY, { attendees: [] })]);
    const { key } = (await annotate("a", { room: "3B" })).json();
    await has([timed("a", "09", NEXT, { attendees: [] })]);
    expect((await day(NEXT)).events).toMatchObject([{ id: "a", listed: true }]);
    await has([timed("a", "09", NEXT, { status: "cancelled" })]);
    expect((await day(NEXT)).pads).toMatchObject([{ key, cancelled: true }]);
    expect((await read(key)).pad.event?.annotations).toEqual([{ label: "room", value: "3B" }]);
    // One that is there can still be changed.
    expect((await annotate("a", { room: "none" })).statusCode).toBe(200);
  });

  test("say which event is not known, and which calendar has to be named", async () => {
    const { has, annotate, files } = await calendarDesk();
    await has([timed("a"), timed("gone", "10", DAY, { status: "cancelled" })], [timed("a")]);
    const unknown = await annotate("nobody", { room: "3B" });
    expect([unknown.statusCode, unknown.json().error]).toEqual([404, "event_unknown"]);
    expect((await annotate("gone", { room: "3B" })).json().message).toContain("was cancelled");
    const both = await annotate("a", { room: "3B" });
    expect([both.statusCode, both.json().message]).toEqual([
      400,
      "That event is in several calendars: home, work. Say which one.",
    ]);
    expect(files()).toEqual([]);
    const one = await annotate("a", { room: "3B" }, { calendar: "home" });
    expect(one.json().key).toBe("event:home--a");
    // Having a pad in one of them does not make that one the one that is meant.
    expect((await annotate("a", { room: "3B" })).statusCode).toBe(400);
  });

  test("that were written past the server count only where they keep to the limits", () => {
    const given: unknown[] = [
      { label: "room", value: "3B" },
      { label: "room", value: "again" },
      { label: "hidden", value: "a\u202eb" },
      { label: 1, value: "x" },
      null,
      "text",
      ...Array.from({ length: 10 }, (_, i) => ({ label: `l${i}`, value: "v" })),
    ];
    const found: Annotation[] = annotationsIn(given);
    expect(found.map(({ label }) => label)).toEqual(["room", "l0", "l1", "l2", "l3", "l4"]);
    expect(annotationsIn({ room: "3B" })).toEqual([]);
    expect(annotationsIn(undefined)).toEqual([]);
  });
});

test("the bot has its own routes to an event's pad and no others", async () => {
  const { has, note, desk, url, commits } = await calendarDesk();
  await has([timed("a")]);
  const key = await note("a", "- The sign");
  const before = commits();
  const own = { device: PHONE };
  for (const [method, path, body] of [
    ["GET", url(key), undefined],
    ["PUT", url(key), { ...own, body: "- Mine", base: null }],
    ["POST", `${url(key)}/lock`, { ...own, take: true }],
    ["DELETE", `${url(key)}/lock`, own],
    ["POST", `${url(key)}/send`, {}],
    ["GET", `/api/calendar/days/${DAY}`, undefined],
    ["GET", "/api/pads/todos", undefined],
  ] as const) {
    expect((await desk.bot(method, path, body)).statusCode).toBe(403);
  }
  // And the person is not the bot.
  const set = [{ label: "room", value: "3B" }];
  const person = await desk.person("POST", "/api/bot/pads/annotations", { event: "a", set });
  expect(person.statusCode).toBe(403);
  // An annotation cannot bring lines along, nor another start or title.
  for (const more of [{ body: "- Mine" }, { title: "Mine" }, { start: DAY }, { lines: [] }]) {
    const reply = await desk.bot("POST", "/api/bot/pads/annotations", { event: "a", set, ...more });
    expect(reply.statusCode).toBe(400);
  }
  expect(commits()).toEqual(before);
  const { pad } = (await desk.bot("GET", `/api/bot/pads/${key}`)).json() as { pad: Pad };
  expect(pad.body).toBe("- The sign");
});

test("a branch whose sheet knows no annotations yet takes them", async () => {
  const { has, annotate, note, read, git, bot } = await calendarDesk();
  await has([timed("a")]);
  const key = await note("a", "- The sign");
  const path = ".gitsheets/pad-events.toml";
  const now = git("show", `desk/pads:${path}`);
  const old = `${now.slice(0, now.indexOf("[gitsheet.schema.properties.annotations]"))}${now.slice(now.indexOf("[gitsheet.schema.properties.lines]"))}\n`;
  // As an earlier server left it.
  const dir = join(tempDir(), "pads");
  const repository = git("rev-parse", "--absolute-git-dir");
  bot.at(repository, "worktree", "add", "-q", "--detach", dir, "desk/pads");
  writeFileSync(join(dir, path), old);
  bot.at(dir, "commit", "-qam", "An earlier one");
  const head = bot.at(dir, "rev-parse", "HEAD");
  bot.at(repository, "worktree", "remove", "--force", dir);
  git("update-ref", "refs/heads/desk/pads", head);
  expect((await read(key)).pad.body).toBe("- The sign");
  expect((await annotate("a", { place: PLACE })).statusCode).toBe(200);
  expect((await read(key)).pad.event?.annotations).toEqual([{ label: "place", value: PLACE }]);
  expect(git("show", `desk/pads:${path}`)).toBe(now);
});
