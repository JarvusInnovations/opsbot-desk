import { StoreError } from "./store/errors.ts";

/**
 * A time from a request, in the one form that is stored. The schema lets some through that no clock
 * here can hold, such as a leap second.
 */
export function timeFrom(given: string): string {
  const at = Date.parse(given);
  if (Number.isNaN(at))
    throw new StoreError("invalid", `“${given}” is not a time the Desk can use.`);
  return new Date(at).toISOString();
}

/** A day of the calendar, such as `2026-01-09`. */
export const isDay = (value: string): boolean =>
  /^\d{4}-\d\d-\d\d$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

/** Says on which day a day or a time is in a time zone. */
export function dayIn(zone: string): (given: string | Date) => string {
  // The Swedish way to write a day is the one used here.
  const days = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" });
  return (given) =>
    typeof given === "string" && isDay(given) ? given : days.format(new Date(given));
}

/** A day, or a time with its zone. */
export const isDayOrTime = (value: string): boolean =>
  isDay(value) ||
  (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) &&
    isDay(value.slice(0, 10)) &&
    !Number.isNaN(Date.parse(value)));

/** How far the clocks of a zone are ahead of UTC at a moment, in milliseconds. */
function offsetAt(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((one) => one.type === type)?.value);
  const shown = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return shown - Math.floor(at / 1000) * 1000;
}

const HALF_A_DAY = 12 * 60 * 60_000;

/**
 * When the clocks of a zone show a time, which is given as if it were UTC. One they show twice is the
 * first of the two, and one they skip is as much later as they skip.
 */
function whenShown(zone: string, shown: number): number {
  const before = shown - offsetAt(zone, shown - HALF_A_DAY);
  const after = shown - offsetAt(zone, shown + HALF_A_DAY);
  const isShown = (at: number) => at + offsetAt(zone, at) === shown;
  return isShown(before) || !isShown(after) ? before : after;
}

/** A moment as the clocks of a zone show it, with how far they are from UTC. */
export function inZone(zone: string, at: string): string {
  const moment = Date.parse(at);
  const offset = Math.round(offsetAt(zone, moment) / 60_000);
  const shown = new Date(moment + offset * 60_000).toISOString().slice(0, 19);
  const two = (value: number) => String(value).padStart(2, "0");
  const ahead = Math.abs(offset);
  return `${shown}${offset < 0 ? "-" : "+"}${two(Math.floor(ahead / 60))}:${two(ahead % 60)}`;
}

/** The hour at which a day begins that is given without a time. */
const MORNING = "08:00";

/**
 * When the bot wants something of its own to come back: `2026-01-09`, which is 8:00 am, or
 * `2026-01-09 14:30`, both by the clocks of the zone, or a time with a zone of its own.
 */
export function wakeTime(zone: string, given: string, now: number): string {
  const [, day = "", time, own] =
    /^(\d{4}-\d\d-\d\d)(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/.exec(
      given,
    ) ?? [];
  if (!isDay(day)) {
    throw new StoreError(
      "invalid",
      `“${given}” is not a time to wake at. Give a day, such as 2026-01-09, or a day and a time, such as 2026-01-09 14:30.`,
    );
  }
  const at = own
    ? Date.parse(given.replace(" ", "T"))
    : whenShown(zone, Date.parse(`${day}T${time ?? MORNING}:00Z`));
  const wakes = Number.isNaN(at) ? "" : new Date(at).toISOString();
  if (!wakes) throw new StoreError("invalid", `“${given}” is not a time the Desk can use.`);
  if (at <= now) {
    throw new StoreError(
      "invalid",
      `${inZone(zone, wakes)} is in the past. Give a time to come, or none when you can do it now.`,
    );
  }
  return wakes;
}
