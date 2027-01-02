import type { CalendarAccountState, CalendarDay, CalendarEvent } from "@opsbot-desk/server/api";
import { useEffect, useState } from "react";
import { api } from "./api.ts";

/*
 * The events of one day, as the server last read them. The page asks for the day it shows, again and
 * again while it does, which is how the server knows that it is open.
 */

/** More often than the server forgets that a day is open, which is after 5 minutes. */
export const ASK_AGAIN_MS = 4 * 60_000;

/** The same as a day, once it is known to be on. */
export type DayRead = Extract<CalendarDay, { on: true }>;

/** Called with the days that are not what they were, or with null when that can be any. */
type Hears = (days: Set<string> | null) => void;
const listeners = new Set<Hears>();

/** What the live feed said of the calendar. */
export function heardOfDays(days: Set<string> | null): void {
  for (const listener of listeners) {
    listener(days);
  }
}

/**
 * Keeps a day for as long as it is shown. `onDay` gets each answer, and null when there was none. Returns
 * the way to stop.
 */
export function followDay(date: string, onDay: (day: CalendarDay | null) => void): () => void {
  let asked = 0;
  let shown = 0;
  let isOver = false;
  const load = async () => {
    asked += 1;
    const mine = asked;
    const day = await api.calendarDay(date).catch(() => null);
    // Answers can come in another order than they were asked for.
    if (!isOver && mine > shown) {
      shown = mine;
      onDay(day);
    }
  };
  // A page out of sight shows no day. It asks at once when it is back.
  const onSeen = () => {
    if (document.visibilityState !== "hidden") {
      void load();
    }
  };
  const hears: Hears = (days) => {
    if (!days || days.has(date)) {
      onSeen();
    }
  };
  const timer = setInterval(onSeen, ASK_AGAIN_MS);
  document.addEventListener("visibilitychange", onSeen);
  listeners.add(hears);
  void load();
  return () => {
    isOver = true;
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onSeen);
    listeners.delete(hears);
  };
}

/** The day to show, null until it is known, and whether the latest question got no answer. */
export function useCalendarDay(date: string): { day: CalendarDay | null; failed: boolean } {
  const [found, setFound] = useState<{ day: CalendarDay | null; failed: boolean }>({
    day: null,
    failed: false,
  });
  useEffect(
    () =>
      followDay(date, (day) =>
        // What is there stays there while the server does not answer.
        setFound((before) => (day ? { day, failed: false } : { ...before, failed: true })),
      ),
    [date],
  );
  // The one from before is not this one.
  return found.day && found.day.date !== date ? { day: null, failed: false } : found;
}

/** Why an account's part of the day is not all there, after its name. Null: nothing is wrong. */
const PROBLEMS: Record<CalendarAccountState, string | null> = {
  read: null,
  waiting: "has not been read yet.",
  incomplete: "has a calendar that was not found.",
  limited: "is waiting, because Google said to.",
  refused: "could not be read: Google refused.",
  expired: "could not be read: its sign-in has ended.",
  unreachable: "could not be read: Google did not answer.",
  unreadable: "could not be read: its sign-in here is no use.",
};

export const problemsOf = ({ accounts }: DayRead): { key: string; words: string }[] =>
  accounts.flatMap(({ key, state }) => {
    const words = PROBLEMS[state];
    return words ? [{ key, words }] : [];
  });

/** The clock in a time as it is written, so the hour is that of the Desk's zone and not the device's. */
function clockIn(time: string): string {
  const [, hour = "0", minute = "00"] = /T(\d\d):(\d\d)/u.exec(time) ?? [];
  const n = Number(hour);
  return `${n % 12 || 12}:${minute} ${n < 12 ? "am" : "pm"}`;
}

const dayAfter = (date: string) =>
  new Date(Date.parse(date) + 24 * 60 * 60_000).toISOString().slice(0, 10);

/** When an event is on this day. One that began before it or ends after it says only what is on it. */
export function hoursOn(date: string, { all_day: isAllDay, start, end }: CalendarEvent): string {
  const startsBefore = start.slice(0, 10) < date;
  const isMidnight = end.slice(0, 10) === dayAfter(date) && /T00:00/u.test(end);
  const endsAfter = end.slice(0, 10) > date && !isMidnight;
  if (isAllDay || (startsBefore && (endsAfter || isMidnight))) {
    return "All day";
  }
  if (startsBefore) {
    return `Until ${clockIn(end)}`;
  }
  if (endsAfter) {
    return `From ${clockIn(start)}`;
  }
  return start === end ? clockIn(start) : `${clockIn(start)} – ${clockIn(end)}`;
}
