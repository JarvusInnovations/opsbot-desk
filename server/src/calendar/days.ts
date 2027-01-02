import { dayIn } from "../time.ts";

/*
 * The days of a time zone. A day is written as `2027-03-14`, and which instants are on it is asked of
 * the zone, whatever the zone of the host is.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** No zone is further from UTC than this. */
const FURTHEST = 15 * 60 * MINUTE;

const zones = new Map<string, ReturnType<typeof dayIn>>();

/** The day an instant is on. */
export function dayAt(at: number, zone: string): string {
  const day = zones.get(zone) ?? dayIn(zone);
  zones.set(zone, day);
  return day(new Date(at));
}

/** So many days later, or earlier. */
export const daysOn = (day: string, n: number): string =>
  new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

/**
 * When a day begins: its first minute there. Searched for and not computed, because a clock can be
 * moved at midnight, and then the day begins at another time.
 */
export function startOf(day: string, zone: string): number {
  const utc = Date.parse(day);
  let [before, from] = [(utc - FURTHEST) / MINUTE, (utc + FURTHEST) / MINUTE];
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2);
    if (dayAt(middle * MINUTE, zone) < day) before = middle;
    else from = middle;
  }
  return from * MINUTE;
}
