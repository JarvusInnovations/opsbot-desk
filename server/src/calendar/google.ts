import type { EventKind } from "../api.ts";
import { isDay, isDayOrTime } from "../time.ts";
import { plainLineFrom } from "../plain.ts";
import { daysOn, startOf } from "./days.ts";
import { Access, type AccessOptions, askedTooMuch, GoogleRefusal, send } from "./token.ts";

/*
 * Reads the events of one day from Google's Calendar API. It only reads, one request after another,
 * and each request names the version it has. It asks for the fields the page shows and for no other.
 */

export const GOOGLE_API = "https://www.googleapis.com/calendar/v3";
/**
 * With these Google leaves everything else out of its answer. Of an attendee it says whether they are
 * the person or a room and how they answered, so no name and no address of one ever comes here.
 */
const FIELDS =
  "etag,nextPageToken,items(id,status,summary,recurringEventId,start(date,dateTime),end(date,dateTime)," +
  "attendees(self,resource,responseStatus),attendeesOmitted,eventType,hangoutLink," +
  "conferenceData(entryPoints(entryPointType,uri)))";
const MOST_PAGES = 10;
const HOUR = 3_600_000;
/**
 * How far around the day is asked for. A calendar can be in another zone, where an all-day event of
 * this date begins and ends up to this much earlier or later. What is not on the day is left out here.
 */
const AROUND_MS = 26 * HOUR;
const TOO_MUCH = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"]);

/** One of an account's calendars: what the Desk calls it, and its id at Google. */
export interface CalendarName {
  key: string;
  id: string;
}

/** What Google says of an event. One that was cancelled can come without its time and its title. */
export interface FoundEvent {
  id: string;
  start: string | null;
  end: string | null;
  all_day: boolean;
  title: string | null;
  cancelled: boolean;
  series: boolean;
  /** Whether it has attendees besides the person. A room is none. */
  others: boolean;
  declined: boolean;
  kind: EventKind | null;
  join: string | null;
}

/** A calendar's events of a day, with the version they are. `same`: nothing of them is new. */
export type Found = { etag: string; events: FoundEvent[] } | "same" | "missing";

interface When {
  date?: string;
  dateTime?: string;
}
interface RawAttendee {
  self?: boolean;
  resource?: boolean;
  responseStatus?: string;
}
interface RawEvent {
  attendees?: RawAttendee[];
  attendeesOmitted?: boolean;
  eventType?: string;
  hangoutLink?: unknown;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: unknown }[] };
  id?: unknown;
  status?: string;
  summary?: unknown;
  recurringEventId?: string;
  start?: When;
  end?: When;
}
interface Page {
  etag?: string;
  nextPageToken?: string;
  items?: RawEvent[];
}

/** A day, and between which instants it is. */
interface Span {
  day: string;
  from: number;
  to: number;
}

const KINDS: readonly string[] = ["focusTime", "outOfOffice", "workingLocation"];
const LONGEST_LINK = 1300;

/** The address, when it is one that a page may lead to. */
function joinLink(given: unknown): string | null {
  if (typeof given !== "string" || given.length > LONGEST_LINK || !URL.canParse(given)) return null;
  const { protocol, href } = new URL(given);
  return protocol === "https:" ? href : null;
}

/** What says whether an event is a meeting. What is not as Google writes it counts as not there. */
function meetingFacts(raw: RawEvent): Pick<FoundEvent, "others" | "declined" | "kind" | "join"> {
  const listed = <T>(all: T[] | undefined): T[] => (Array.isArray(all) ? all.filter(Boolean) : []);
  const people = listed(raw.attendees).filter(({ resource }) => !resource);
  const links = listed(raw.conferenceData?.entryPoints)
    .filter(({ entryPointType: type }) => type === "video")
    .map(({ uri }) => uri);
  return {
    // With very many, Google can name the person alone and say that it left the others out.
    others: people.some(({ self }) => !self) || raw.attendeesOmitted === true,
    declined: people.some((one) => one.self && one.responseStatus === "declined"),
    kind: KINDS.includes(raw.eventType ?? "") ? (raw.eventType as EventKind) : null,
    join: [...links, raw.hangoutLink].map(joinLink).find(Boolean) ?? null,
  };
}

/** An event as it is on a day, or null when it is not on it. */
function eventOn(raw: RawEvent, { day, from: dayFrom, to: dayTo }: Span): FoundEvent | null {
  if (typeof raw.id !== "string" || !raw.id) return null;
  const cancelled = raw.status === "cancelled";
  const event = {
    id: raw.id,
    title: typeof raw.summary === "string" ? plainLineFrom(raw.summary, 300) : null,
    cancelled,
    series: Boolean(raw.recurringEventId),
    ...meetingFacts(raw),
  };
  const first = raw.start?.date;
  if (first !== undefined) {
    if (!isDay(first)) return null;
    // The day it ends on is the first that it is not on.
    const after = raw.end?.date && isDay(raw.end.date) ? raw.end.date : daysOn(first, 1);
    const isOn = first <= day && day < after;
    return isOn ? { ...event, start: first, end: after, all_day: true } : null;
  }
  const start = raw.start?.dateTime;
  if (start === undefined) {
    return cancelled ? { ...event, start: null, end: null, all_day: false } : null;
  }
  const end = raw.end?.dateTime ?? start;
  if (!isDayOrTime(start) || !isDayOrTime(end)) return null;
  const [from, to] = [Date.parse(start), Date.parse(end)];
  const isOn = from < dayTo && (to > dayFrom || from >= dayFrom);
  return isOn ? { ...event, start, end, all_day: false } : null;
}

export class Google {
  readonly #access: Access;
  readonly #options: AccessOptions & { api?: string | undefined; zone: string };

  constructor(options: AccessOptions & { api?: string | undefined; zone: string }) {
    this.#options = options;
    this.#access = new Access(options);
  }

  async #refusal(reply: Response): Promise<GoogleRefusal> {
    const { status } = reply;
    if (status === 429) return askedTooMuch(reply, this.#options.now());
    if (status === 403) {
      const said = (await reply.json().catch(() => null)) as {
        error?: { errors?: { reason?: string }[] };
      } | null;
      const reasons = Array.isArray(said?.error?.errors) ? said.error.errors : [];
      // Google says with the same number that it was asked too much and that something is not allowed.
      return reasons.some((one) => TOO_MUCH.has(one?.reason ?? "")) ||
        reply.headers.has("retry-after")
        ? askedTooMuch(reply, this.#options.now())
        : new GoogleRefusal("refused", "Google does not let this sign-in read the calendar.");
    }
    if (status === 404 || status === 410) {
      return new GoogleRefusal("not_found", "The calendar was not found.");
    }
    return new GoogleRefusal("trouble", `Google answered ${status}.`);
  }

  /** One answer. Null when it is the version that was named. */
  async #get(path: string, query: URLSearchParams, etag: string): Promise<Page | null> {
    const { api = GOOGLE_API, stop, onRequest } = this.#options;
    for (let isAgain = false; ; isAgain = true) {
      const token = await this.#access.token();
      onRequest();
      const reply = await send(
        `${api}${path}?${query}`,
        {
          headers: {
            accept: "application/json",
            authorization: `Bearer ${token}`,
            "user-agent": "opsbot-desk",
            ...(etag ? { "if-none-match": etag } : {}),
          },
        },
        stop,
      );
      if (reply.status === 304 && etag) return null;
      if (reply.status === 401) {
        // It may only have ended early. A new one that is refused as well says it is the sign-in.
        this.#access.drop();
        if (!isAgain) continue;
        throw new GoogleRefusal("refused", "Google does not take the sign-in.");
      }
      if (!reply.ok) throw await this.#refusal(reply);
      const page = (await reply.json().catch(() => null)) as Page | null;
      if (!page || typeof page !== "object" || (page.items && !Array.isArray(page.items))) {
        throw new GoogleRefusal("trouble", "Google's answer could not be read.");
      }
      return { ...page, etag: reply.headers.get("etag") ?? page.etag ?? "" };
    }
  }

  async #calendar(id: string, span: Span, etag: string): Promise<Found> {
    const query = new URLSearchParams({
      timeMin: new Date(span.from - AROUND_MS).toISOString(),
      timeMax: new Date(span.to + AROUND_MS).toISOString(),
      timeZone: this.#options.zone,
      // Each occurrence by itself, and also what was cancelled.
      singleEvents: "true",
      showDeleted: "true",
      maxResults: "2500",
      fields: FIELDS,
    });
    const path = `/calendars/${encodeURIComponent(id)}/events`;
    const events: FoundEvent[] = [];
    for (let n = 0; n < MOST_PAGES; n++) {
      const page = await this.#get(path, query, n === 0 ? etag : "");
      if (!page) return "same";
      for (const raw of page.items ?? []) {
        const event = raw && eventOn(raw, span);
        if (event) events.push(event);
      }
      // The version is that of one page. With several, the day is read whole each time.
      if (!page.nextPageToken) return { etag: n === 0 ? (page.etag ?? "") : "", events };
      query.set("pageToken", page.nextPageToken);
    }
    throw new GoogleRefusal("trouble", "A calendar has too many events in a day.");
  }

  /** What each calendar has on a day. `etags` are the versions of what is kept. */
  async day(
    calendars: CalendarName[],
    day: string,
    etags: Record<string, string>,
  ): Promise<Map<string, Found>> {
    const found = new Map<string, Found>();
    const { zone } = this.#options;
    const span = { day, from: startOf(day, zone), to: startOf(daysOn(day, 1), zone) };
    for (const { key, id } of calendars) {
      try {
        found.set(key, await this.#calendar(id, span, etags[key] ?? ""));
      } catch (error) {
        if (!(error instanceof GoogleRefusal) || error.kind !== "not_found") throw error;
        // The account's other calendars can be read all the same.
        found.set(key, "missing");
      }
    }
    return found;
  }
}
