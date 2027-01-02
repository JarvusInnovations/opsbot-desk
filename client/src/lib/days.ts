/*
 * Days as pads are named by them, `2027-03-14`, and where each is on the page. A day is no moment:
 * which one is today is decided in the Desk's time zone, and all else here is counting.
 */

/**
 * Every screen is under /chat, which is the scope of the installed app. The front page is at its root,
 * and has another day in `?day=`. No id of a chat looks like the others.
 */
export const FRONT = "/chat";
/** Where the days were on a screen of their own. It leads to the front page. */
export const OLD_DAY = "/chat/day";
export const TODOS = "/chat/todos";
/** The pad of an event, by the id of the pad. Its day is in `?day=`, for one that has no record yet. */
export const EVENT_PAD = "/chat/event/:pad";

const two = (value: number) => String(value).padStart(2, "0");

const at = (day: string) => new Date(`${day}T00:00:00Z`);
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/** Whether it is a day of the calendar. The server takes years of four digits. */
export const isDay = (day: string): boolean =>
  /^\d{4}-\d\d-\d\d$/u.test(day) && !Number.isNaN(Date.parse(day)) && dayOf(at(day)) === day;

export function todayIn(zone: string, now: number): string {
  // The Swedish way to write a day is the one used here.
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short" }).format(now);
}

export function daysAfter(day: string, days: number): string {
  const date = at(day);
  date.setUTCDate(date.getUTCDate() + days);
  return dayOf(date);
}

/** The same day of another month, or that month's last. */
export function monthsAfter(day: string, months: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return `${dayOf(first).slice(0, 8)}${two(Math.min(date, last))}`;
}

export const weekdayOf = (day: string): number => at(day).getUTCDay();

/** The weeks a month touches, from Sunday, with the days of its neighbors that fill them. */
export function weeksOf(day: string): string[][] {
  const first = `${day.slice(0, 8)}01`;
  const start = daysAfter(first, -weekdayOf(first));
  const end = daysAfter(monthsAfter(first, 1), -1);
  const weeks: string[][] = [];
  for (let week = start; week <= end; week = daysAfter(week, 7)) {
    weeks.push([0, 1, 2, 3, 4, 5, 6].map((i) => daysAfter(week, i)));
  }
  return weeks;
}

const words = (day: string, how: Intl.DateTimeFormatOptions) =>
  at(day).toLocaleDateString("en-US", { ...how, timeZone: "UTC" });

/** “Sunday, March 14, 2027” */
export const fullDay = (day: string): string =>
  words(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** “Sun, Mar 14”, with the year when it is not this one. */
export const shortDay = (day: string, today: string): string =>
  words(day, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });

export const monthName = (day: string): string => words(day, { month: "long", year: "numeric" });
export const weekdayName = (day: string): string => words(day, { weekday: "long" });

/** How far a day is from today, in words, for the days that have one. */
export function nearWords(day: string, today: string): string | null {
  const names: Record<string, string> = {
    [today]: "Today",
    [daysAfter(today, -1)]: "Yesterday",
    [daysAfter(today, 1)]: "Tomorrow",
  };
  return names[day] ?? null;
}

export const dayKey = (day: string) => `day:${day}`;

/** Where a day is, at one of its lines if it is named. */
export function dayPath(day: string, today: string, line?: number | null): string {
  const query = [...(day === today ? [] : [`day=${day}`]), ...(line ? [`line=${line}`] : [])];
  return query.length > 0 ? `${FRONT}?${query.join("&")}` : FRONT;
}

/** Where an address of the old screen leads, with its line kept as it is. */
export function fromOldDay(day: string | undefined, search: string): string {
  const query = new URLSearchParams(search);
  query.delete("day");
  const line = query.toString();
  const named = day !== undefined && isDay(day) ? `day=${day}` : "";
  const all = [named, line].filter(Boolean).join("&");
  return all ? `${FRONT}?${all}` : FRONT;
}

const EVENT_KEY = "event:";
export const eventKey = (pad: string) => `${EVENT_KEY}${pad}`;

/** Said with the way from a day to one of its events, so that the way back is a step back. */
export const FROM_DAY = "fromDay";

/** Where a pad is shown, at one of its lines if it is named. */
export function padPath(
  { key, day }: { key: string; day: string },
  today: string,
  line?: number | null,
): string {
  if (!key.startsWith(EVENT_KEY)) {
    return dayPath(day, today, line);
  }
  const screen = EVENT_PAD.replace(":pad", encodeURIComponent(key.slice(EVENT_KEY.length)));
  return `${screen}?day=${day}${line ? `&line=${line}` : ""}`;
}

/** The todos of each day. They come in this order, so no two days are mixed. */
export function byDay<T extends { day: string }>(todos: T[]): { day: string; todos: T[] }[] {
  const days: { day: string; todos: T[] }[] = [];
  for (const todo of todos) {
    const last = days.at(-1);
    if (last?.day === todo.day) {
      last.todos.push(todo);
    } else {
      days.push({ day: todo.day, todos: [todo] });
    }
  }
  return days;
}
