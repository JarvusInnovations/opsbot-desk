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
