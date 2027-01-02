const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

function clock(date: Date): string {
  return date
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .toLowerCase()
    .replaceAll("\u202f", " ");
}

/** How long ago, as short as it goes: now, 12m, 5h, 2d. */
export function age(at: string, now: number): string {
  const past = Math.max(0, now - Date.parse(at));
  if (past < MINUTE) {
    return "now";
  }
  if (past < HOUR) {
    return `${Math.floor(past / MINUTE)}m`;
  }
  if (past < DAY) {
    return `${Math.floor(past / HOUR)}h`;
  }
  return `${Math.floor(past / DAY)}d`;
}

/** How long until something ends, as short: 40 min, 3 h, 2 d. */
export function left(ends: string, now: number): string {
  const rest = Math.max(MINUTE, Date.parse(ends) - now);
  if (rest < HOUR) {
    return `${Math.floor(rest / MINUTE)} min`;
  }
  return rest < 2 * DAY ? `${Math.floor(rest / HOUR)} h` : `${Math.floor(rest / DAY)} d`;
}

/** When something was said: just now, 7:40 am, yesterday, Tuesday, then the date. */
export const when = (at: string, now: number): string =>
  now - Date.parse(at) < MINUTE ? "just now" : moment(at, now);

/** The same without "just now", for after a word such as "since". */
export function moment(at: string, now: number): string {
  const date = new Date(at);
  const days = Math.round((midnight(now) - midnight(date.getTime())) / DAY);
  if (days <= 0) {
    return clock(date);
  }
  if (days === 1) {
    return `yesterday, ${clock(date)}`;
  }
  if (days < 7) {
    return `${date.toLocaleDateString("en-US", { weekday: "long" })}, ${clock(date)}`;
  }
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const day = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `${day}, ${clock(date)}`;
}

const two = (value: number) => String(value).padStart(2, "0");

/** How long something took: 0:09, 21:50, 1:02:03. */
export function took(from: string, to: string): string {
  const seconds = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}:${two(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

export function size(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * A time to come, in full, since a weekday alone could be taken for the one before. The year is left
 * out only when it is this one.
 */
export function until(at: string, now: number): string {
  const date = new Date(at);
  return `${dayOf(date, now)}, ${clock(date)}`;
}

/** The day alone, by the same rule. */
export function dayOf(date: Date, now: number): string {
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
