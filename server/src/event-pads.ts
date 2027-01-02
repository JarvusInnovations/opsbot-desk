import { createHash } from "node:crypto";
import { type Annotation, type CalendarEvent, LIMITS, type PadEvent } from "./api.ts";
import { isPlainLine } from "./plain.ts";
import { isDay } from "./time.ts";

/*
 * What is particular to the pad of a calendar event: its id, how it follows its event, and the
 * annotations it carries. Nothing here reads or writes.
 */

const CALENDAR = 60;
const EVENT = 100;
const HASH = 8;

/**
 * An id as a part of a path: letters, digits, `-` and `_` stay. One that had to change, or that is too
 * long, ends in a hash of what it was, so that no two become the same. So does one with the `--` that
 * stands between the parts.
 */
function madeSafe(id: string, longest: number): string {
  if (/^[\w-]+$/.test(id) && !id.includes("--") && id.length <= longest) return id;
  const hash = createHash("sha256").update(id).digest("hex").slice(0, HASH);
  return `${id.replaceAll(/[^\w]/g, "_").slice(0, longest - HASH - 1)}-${hash}`;
}

/** The id of an event's pad. `day`: for an occurrence of one that repeats, the day it starts on. */
export const eventPadId = (calendar: string, event: string, day: string | null): string =>
  [madeSafe(calendar, CALENDAR), madeSafe(event, EVENT), ...(day === null ? [] : [day])].join("--");

/** The id that the pad of an event in the calendar gets, when it has none yet. */
export const newPadId = (
  { calendar, id, start, series }: Pick<CalendarEvent, "calendar" | "id" | "start" | "series">,
  dayOf: (start: string) => string,
): string => eventPadId(calendar, id, series ? dayOf(start) : null);

/** What the calendar says now of an event that may have a pad. */
export type SeenEvent = Pick<CalendarEvent, "calendar" | "id" | "start" | "title" | "cancelled">;

/** A time is written with its seconds, which the folder is worked out from. */
export const withSeconds = (start: string): string =>
  start.replace(/(T\d\d:\d\d)(?=[Z+-])/, "$1:00");

const isSameStart = (a: string, b: string): boolean =>
  isDay(a) === isDay(b) && Date.parse(a) === Date.parse(b);

/**
 * The event of a pad as it is seen now, or null when that is nothing new. One that was cancelled keeps
 * the day and the title it had.
 */
export function asSeen(event: PadEvent, { start, title, cancelled }: SeenEvent): PadEvent | null {
  if (cancelled) return event.cancelled ? null : { ...event, cancelled };
  const isMoved = !isSameStart(event.start, start);
  if (!isMoved && event.title === title && !event.cancelled) return null;
  const { cancelled: _, ...rest } = event;
  return { ...rest, title, start: isMoved ? withSeconds(start) : event.start };
}

// -------------------------------------------------------------------------- annotations

const isLine = (value: unknown, longest: number): value is string =>
  typeof value === "string" &&
  value !== "" &&
  [...value].length <= longest &&
  value.isWellFormed() &&
  isPlainLine(value);

/** A label has no `=`, which is what ends it in the command. */
export const isLabel = (value: unknown): value is string =>
  isLine(value, LIMITS.annotationLabel) && !value.includes("=");
export const isAnnotationValue = (value: unknown): value is string =>
  isLine(value, LIMITS.annotationValue);

/**
 * The annotations of a record. The branch is in the bot's repository and can be written to with git, so
 * what is not within the limits counts as not there.
 */
export function annotationsIn(given: unknown): Annotation[] {
  const found = new Map<string, string>();
  for (const one of Array.isArray(given) ? given : []) {
    const { label, value } = (one ?? {}) as Partial<Annotation>;
    if (isLabel(label) && isAnnotationValue(value) && !found.has(label)) found.set(label, value);
  }
  return [...found].slice(0, LIMITS.annotations).map(([label, value]) => ({ label, value }));
}

/** Those that are set take the place they had, or come after the others. */
export function annotated(had: Annotation[], set: Annotation[], unset: string[]): Annotation[] {
  const now = new Map(had.map(({ label, value }) => [label, value]));
  for (const label of unset) now.delete(label);
  for (const { label, value } of set) now.set(label, value);
  return [...now].map(([label, value]) => ({ label, value }));
}
