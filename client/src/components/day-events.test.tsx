import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { CalendarDay, DayEvent } from "@opsbot-desk/server/api";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { type DayRead, followDay, heardOfDays, hoursOn } from "@/lib/calendar.ts";
import { DayEvents } from "./DayEvents.tsx";

/* The meetings of a day, as the front page lists them. */

const DAY = "2027-03-14";
const now = Date.parse("2027-03-14T18:00:00Z");
const event = (id: string, start: string, end: string, more: object = {}): DayEvent => ({
  id,
  account: "work",
  calendar: "work",
  start,
  end,
  all_day: false,
  title: `Event ${id}`,
  cancelled: false,
  series: false,
  others: true,
  declined: false,
  kind: null,
  join: null,
  listed: true,
  pad: null,
  ...more,
});
const at = (time: string, day = DAY) => `${day}T${time}:00-04:00`;
const dayWith = (more: Partial<DayRead> = {}): DayRead => ({
  date: DAY,
  on: true,
  read_at: "2027-03-14T17:55:00Z",
  stale: false,
  accounts: [{ key: "work", state: "read", read_at: "2027-03-14T17:55:00Z" }],
  events: [],
  pads: [],
  ...more,
});
const html = (day: CalendarDay | null, failed = false) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <DayEvents day={day} failed={failed} now={now} />
    </MemoryRouter>,
  );

/** The pad an event has, or would get. */
const pad = (id: string, lines: number) => ({ pad: { key: `event:work--${id}`, lines } });

describe("the meetings of a day", () => {
  test("are nothing at all while the calendar is off or not known", () => {
    expect(html(null)).toBe("");
    expect(html(null, true)).toBe("");
    expect(html({ date: DAY, on: false })).toBe("");
  });

  test("are listed in the order they come, each with its hours and its title", () => {
    const said = html(
      dayWith({
        events: [
          event("hut", "2027-03-13", "2027-03-16", { all_day: true }),
          event("a", at("10:00"), at("10:30")),
          event("b", at("13:00"), at("14:00"), { title: "" }),
          event("gone", at("15:00"), at("16:00"), { listed: false }),
        ],
      }),
    );
    expect(said).toMatch(/All day<.*Event hut.*10:00 am – 10:30 am<.*Event a.*1:00 pm – 2:00 pm/u);
    expect(said).toContain("No title");
    expect(said).not.toContain("Event gone");
    // One calendar is not told apart from itself, and what is well is not said.
    expect(said).not.toContain(">work<");
    expect(said).not.toContain("As of");
    expect(said).not.toContain('role="status"');
  });

  test("have the way in where there is one, apart from the Desk, and nothing else", () => {
    const meet = "https://meet.example.com/abc";
    const said = html(
      dayWith({
        events: [
          event("a", at("10:00"), at("10:30"), { join: meet }),
          event("b", at("11:00"), at("12:00"), { calendar: "work-trips" }),
          event("c", at("13:00"), at("14:00"), { join: "javascript:alert(1)" }),
        ],
      }),
    );
    expect(said.match(/<a /gu)).toHaveLength(1);
    expect(said).toContain(`href="${meet}" target="_blank" rel="noreferrer"`);
    expect(said).toContain('aria-label="Join Event a in a new tab"');
    expect(said).not.toContain("work-trips");
  });

  test("lead to their notes, and say whether there are any", () => {
    const meet = "https://meet.example.com/abc";
    const said = html(
      dayWith({
        events: [
          event("a", at("10:00"), at("10:30"), { ...pad("a", 0), join: meet }),
          event("b", at("11:00"), at("12:00"), pad("b", 1)),
          event("c", at("13:00"), at("14:00"), pad("c", 3)),
        ],
      }),
    );
    expect(said).toContain(`href="/chat/event/work--a?day=${DAY}"`);
    expect(said).toMatch(
      /Event a.*Add notes.*Event b.*1 line of notes.*Event c.*3 lines of notes/u,
    );
    // The way in to the meeting is beside the link to the notes, and not in it.
    expect(said).toMatch(/Add notes<\/span><\/span><\/a><span[^>]*><a href="https:\/\/meet/u);
  });

  test("have among them, by their start, the pads whose events are gone", () => {
    const kept = { title: "Gone", lines: 2, cancelled: false };
    const said = html(
      dayWith({
        events: [event("a", at("10:00"), at("10:30")), event("b", at("12:00"), at("12:30"))],
        pads: [
          { ...kept, key: "event:work--x", start: at("11:00"), cancelled: true },
          { ...kept, key: "event:work--y", start: DAY, title: "Away" },
        ],
      }),
    );
    expect(said).toMatch(
      /All day<.*Away.*Event a.*11:00 am<.*line-through">Gone<.*Cancelled.*Event b/u,
    );
    expect(said.match(/Cancelled/gu)).toHaveLength(1);
  });

  test("are none on a day that has other events alone, and that is said", () => {
    const said = html(
      dayWith({ events: [event("hold", at("10:00"), at("11:00"), { listed: false })] }),
    );
    expect(said).toContain("No meetings");
    expect(said).not.toContain("Event hold");
  });

  test("say how old they are once they are stale, and which account is not whole", () => {
    const said = html(
      dayWith({
        stale: true,
        read_at: "2027-03-14T15:00:00Z",
        accounts: [
          { key: "work", state: "expired", read_at: "2027-03-14T15:00:00Z" },
          { key: "home", state: "read", read_at: "2027-03-14T17:55:00Z" },
        ],
      }),
    );
    expect(said).toContain("As of 3h ago");
    expect(said).toMatch(/>work<\/span> could not be read: its sign-in has ended\./u);
    expect(said).not.toContain(">home<");
    // What is not whole is not said to be empty.
    expect(said).not.toContain("No meetings");
    expect(html(dayWith())).toContain("No meetings");
    expect(html(dayWith(), true)).toContain("The Desk did not answer");
  });
});

const hours = (start: string, end: string) => hoursOn(DAY, event("a", start, end));

test("the hours are those of the Desk's zone, and only what is on the day", () => {
  expect(hours(at("00:15"), at("12:05"))).toBe("12:15 am – 12:05 pm");
  expect(hours(at("09:00"), at("09:00"))).toBe("9:00 am");
  expect(hours(at("23:00", "2027-03-13"), at("01:00"))).toBe("Until 1:00 am");
  expect(hours(at("23:00"), at("00:00", "2027-03-15"))).toBe("11:00 pm – 12:00 am");
  expect(hours(at("23:00"), at("01:00", "2027-03-15"))).toBe("From 11:00 pm");
  expect(hours(at("23:00", "2027-03-13"), at("00:00", "2027-03-15"))).toBe("All day");
  expect(hours(at("23:00", "2027-03-13"), at("09:00", "2027-03-16"))).toBe("All day");
});

describe("a day that is shown", () => {
  const real = { fetch: globalThis.fetch, document: globalThis.document };
  let asked: string[] = [];
  let answers: (() => Promise<Response>)[] = [];
  const sight = new EventTarget() as EventTarget & { visibilityState: string };

  beforeEach(() => {
    asked = [];
    answers = [];
    sight.visibilityState = "visible";
    globalThis.document = sight as unknown as Document;
    globalThis.fetch = (async (path: string) => {
      asked.push(path);
      return answers.shift()?.() ?? Response.json(dayWith());
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = real.fetch;
    globalThis.document = real.document;
  });

  test("is asked for when it is opened, when it changed and when the page is back", async () => {
    const found: (CalendarDay | null)[] = [];
    const stop = followDay(DAY, (day) => void found.push(day));
    await Bun.sleep(5);
    expect(asked).toEqual([`/api/calendar/days/${DAY}`]);
    expect(found).toEqual([dayWith()]);
    heardOfDays(new Set(["2027-03-15"]));
    expect(asked).toHaveLength(1);
    heardOfDays(new Set([DAY]));
    heardOfDays(null);
    expect(asked).toHaveLength(3);
    sight.visibilityState = "hidden";
    heardOfDays(null);
    sight.dispatchEvent(new Event("visibilitychange"));
    expect(asked).toHaveLength(3);
    sight.visibilityState = "visible";
    sight.dispatchEvent(new Event("visibilitychange"));
    expect(asked).toHaveLength(4);
    stop();
    heardOfDays(null);
    sight.dispatchEvent(new Event("visibilitychange"));
    expect(asked).toHaveLength(4);
  });

  test("shows the newest answer, whatever order they come in, and says when there is none", async () => {
    const found: (CalendarDay | null)[] = [];
    const late = Promise.withResolvers<Response>();
    answers = [() => late.promise, async () => Response.json(dayWith({ stale: true }))];
    const stop = followDay(DAY, (day) => void found.push(day));
    heardOfDays(null);
    await Bun.sleep(5);
    late.resolve(Response.json(dayWith()));
    await Bun.sleep(5);
    expect(found).toEqual([dayWith({ stale: true })]);
    answers = [() => Promise.reject(new TypeError("offline"))];
    heardOfDays(null);
    await Bun.sleep(5);
    expect(found.at(-1)).toBeNull();
    stop();
  });
});
