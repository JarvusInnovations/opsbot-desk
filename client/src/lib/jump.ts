import type { ThreadTitle } from "@opsbot-desk/server/api";
import { daysAfter, fullDay, isDay, nearWords, weekdayOf } from "./days.ts";

/*
 * What the quick jump finds for what is typed, and in which order. That is all in `rank`, which knows
 * no clock and no page. The order is the one in specs/model.md, *Quick jump*.
 */

/** A screen of the Desk, as its route says it. */
export interface ScreenPlace {
  path: string;
  name: string;
  icon: string;
}

/** An open todo of a pad. */
export interface TodoPlace {
  path: string;
  text: string;
  day: string;
}

/** All that can be gone to. */
export interface Places {
  chats: ThreadTitle[];
  screens: ScreenPlace[];
  todos: TodoPlace[];
  /** Null where there are no days. */
  today: string | null;
  /** The ids of the chats the person was in, the last one first. */
  visited: string[];
  /** The chat that is open. */
  current: string | null;
  /** Where a day is. */
  dayPath: (day: string, today: string) => string;
}

/** A piece of a title. `hit`: it is what was typed. */
export interface Part {
  text: string;
  hit: boolean;
}

export type Row = { key: string; path: string; parts: Part[] } & (
  | { kind: "chat"; icon: string | null; at: string; archived: boolean }
  | { kind: "day"; near: string | null }
  | { kind: "screen"; icon: string }
  | { kind: "todo"; day: string }
);

export type GroupName = "visited" | "chats" | "close" | "archived" | "days" | "screens" | "todos";
export interface Group {
  name: GroupName;
  rows: Row[];
}

type Range = [from: number, to: number];

// ------------------------------------------------------------------- the letters

/** What a phone's keyboard or an author puts in place of the plain key, and letters with no accent to take off. */
const PLAIN: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "‐": "-",
  "‑": "-",
  "–": "-",
  "—": "-",
  ß: "ss",
  ς: "σ",
  ø: "o",
  đ: "d",
  ł: "l",
  æ: "ae",
  œ: "oe",
  ı: "i",
};

/** Words without case, accents and doubled spaces, and where in the original each character was. */
interface Folded {
  text: string;
  from: number[];
  to: number[];
}

export function fold(original: string): Folded {
  let text = "";
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const char of original) {
    const end = at + char.length;
    const small = char.toLowerCase();
    const plain = /\s/u.test(char)
      ? " "
      : (PLAIN[small] ?? small.normalize("NFD").replaceAll(/\p{M}/gu, ""));
    if (to.length > 0 && (plain === "" || (plain === " " && text.endsWith(" ")))) {
      // An accent of its own belongs to the letter before it.
      to[to.length - 1] = end;
    } else {
      text += plain;
      for (let i = 0; i < plain.length; i += 1) {
        from.push(at);
        to.push(end);
      }
    }
    at = end;
  }
  return { text, from, to };
}

/** The title in pieces, with what was found in it marked. */
function partsOf(title: string, { from, to }: Folded, found: Range[]): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (const [first, end] of found.toSorted((a, b) => a[0] - b[0])) {
    const start = Math.max(at, from[first] ?? title.length);
    const stop = to[end - 1] ?? title.length;
    if (stop > start) {
      if (start > at) {
        parts.push({ text: title.slice(at, start), hit: false });
      }
      const last = parts.at(-1);
      // Two typed words can have parts of one word.
      if (last?.hit) {
        last.text += title.slice(start, stop);
      } else {
        parts.push({ text: title.slice(start, stop), hit: true });
      }
      at = stop;
    }
  }
  if (at < title.length) {
    parts.push({ text: title.slice(at), hit: false });
  }
  return parts;
}

// ------------------------------------------------------------------- the match

/** How well a title fits: `direct` has it as it was typed. The lower the better. */
const TIERS = { direct: 0, words: 1, slips: 2 } as const;
type Tier = (typeof TIERS)[keyof typeof TIERS];
interface Match {
  tier: Tier;
  found: Range[];
}

/** From how many letters on a typed word may be in the middle of one, be a slip off, or two. */
const INSIDE = 3;
const ONE_SLIP = 4;
/** With so few letters a slip off the beginning of a word would fit almost anything. */
const BEGINNING_SLIP = 5;
const TWO_SLIPS = 8;

interface Word {
  text: string;
  at: number;
}
const wordsOf = (text: string): Word[] =>
  [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((found) => ({ text: found[0], at: found.index }));

/** How many letters are wrong, missing, too many or swapped with the next. */
export function slips(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const isSame = a[i - 1] === b[j - 1];
      const isSwapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row[j] = Math.min(
        (last[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (last[j - 1] ?? 0) + (isSame ? 0 : 1),
        isSwapped ? (before[j - 2] ?? 0) + 1 : Infinity,
      );
    }
    before = last;
    last = row;
  }
  return last[b.length] ?? 0;
}

function isSlipOff(typed: string, word: string): boolean {
  if (typed.length < ONE_SLIP || typed[0] !== word[0] || /\p{N}/u.test(typed + word)) {
    return false;
  }
  const most = typed.length < TWO_SLIPS ? 1 : 2;
  if (Math.abs(typed.length - word.length) <= most && slips(typed, word) <= most) {
    return true;
  }
  if (typed.length < BEGINNING_SLIP) {
    return false;
  }
  for (let length = typed.length - most; length <= typed.length + most; length += 1) {
    if (length < word.length && slips(typed, word.slice(0, length)) <= most) {
      return true;
    }
  }
  return false;
}

/** A typed word, and which words of titles were looked at for a slip. Titles share most of theirs. */
interface Wanted {
  text: string;
  near: Map<string, boolean>;
}

/** Where one typed word is in a title. */
function placeOf(
  { text: typed, near: known }: Wanted,
  text: string,
  words: Word[],
): { at: Range; isSlip: boolean } | null {
  const begun = words.find((word) => word.text.startsWith(typed));
  const inside = begun?.at ?? (typed.length < INSIDE ? -1 : text.indexOf(typed));
  if (inside >= 0) {
    return { at: [inside, inside + typed.length], isSlip: false };
  }
  const near = words.find((word) => {
    const isNear = known.get(word.text) ?? isSlipOff(typed, word.text);
    known.set(word.text, isNear);
    return isNear;
  });
  return near ? { at: [near.at, near.at + near.text.length], isSlip: true } : null;
}

/** What is looked through: the title as it was, folded, and its words. */
interface Title {
  original: string;
  folded: Folded;
  words: Word[];
}
/** A title is taken apart once and not at each key, for as long as what it belongs to is there. */
const titles = new WeakMap<object, Title>();
function titleOf(thing: object, original: string): Title {
  const known = titles.get(thing);
  if (known?.original === original) {
    return known;
  }
  const folded = fold(original);
  const title = { original, folded, words: wordsOf(folded.text) };
  titles.set(thing, title);
  return title;
}

/** How a title fits what was typed, with its words. Null: not at all. */
function match(typed: string, wanted: Wanted[], { folded: title, words }: Title): Match | null {
  const found: Range[] = [];
  for (let at = title.text.indexOf(typed); at >= 0; at = title.text.indexOf(typed, at)) {
    found.push([at, at + typed.length]);
    at += typed.length;
  }
  if (found.length > 0) {
    return { tier: TIERS.direct, found };
  }
  if (wanted.length === 0) {
    return null;
  }
  let tier: Tier = TIERS.words;
  for (const word of wanted) {
    const place = placeOf(word, title.text, words);
    if (!place) {
      return null;
    }
    found.push(place.at);
    if (place.isSlip) {
      tier = TIERS.slips;
    }
  }
  return { tier, found };
}

/** What fits, the best first. What fits equally well stays in the order it came in. */
function fitting<T extends object>(things: T[], typed: string, nameOf: (thing: T) => string) {
  const wanted = wordsOf(typed).map(({ text }) => ({ text, near: new Map<string, boolean>() }));
  return things
    .flatMap((thing) => {
      const title = titleOf(thing, nameOf(thing));
      const fits = match(typed, wanted, title);
      return fits ? [{ thing, ...fits }] : [];
    })
    .toSorted((a, b) => a.tier - b.tier)
    .map(({ thing, tier, found }) => {
      const { original, folded } = titleOf(thing, nameOf(thing));
      return { thing, tier, parts: partsOf(original, folded, found) };
    });
}

// --------------------------------------------------------------------- the days

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** Which of the names this is the beginning of, from three letters on. */
const named = (names: string[], typed: string): number =>
  typed.length < 3 ? -1 : names.findIndex((name) => name.startsWith(typed));

const two = (n: number) => String(n).padStart(2, "0");
const dayFrom = (year: number, month: number, date: number): string | null => {
  const day = `${String(year).padStart(4, "0")}-${two(month)}-${two(date)}`;
  return isDay(day) ? day : null;
};

/** The day of that date which is nearest to today. */
function nearest(month: number, date: number, today: string): string | null {
  const year = Number(today.slice(0, 4));
  const off = (day: string) => Math.abs(Date.parse(day) - Date.parse(today));
  // February 29 is there every fourth year.
  return (
    [0, -1, 1, -2, 2, -3, 3, -4, 4]
      .flatMap((years) => dayFrom(year + years, month, date) ?? [])
      .toSorted((a, b) => off(a) - off(b))[0] ?? null
  );
}

/** The days that the typed text names. It is folded. */
export function daysNamed(typed: string, today: string): string[] {
  const near = named(["today", "yesterday", "tomorrow"], typed);
  if (near >= 0) {
    return [daysAfter(today, [0, -1, 1][near] ?? 0)];
  }
  const weekday = named(WEEKDAYS, typed);
  if (weekday >= 0) {
    const last = daysAfter(today, -((weekdayOf(today) - weekday + 7) % 7));
    return [last, daysAfter(last, 7)];
  }
  const [first = "", ...rest] = typed.replaceAll(/[,.]/gu, " ").trim().split(/ +/u);
  const words = named(WEEKDAYS, first) < 0 ? [first, ...rest] : rest;
  const [one = "", other = "", year, more] = words;
  if (more !== undefined || (year !== undefined && !/^\d{4}$/u.test(year))) {
    return [];
  }
  const day = (() => {
    if (!other) {
      const iso = /^(\d{4})-(\d\d?)-(\d\d?)$/u.exec(one);
      if (iso) {
        return dayFrom(Number(iso[1]), Number(iso[2]), Number(iso[3]));
      }
      const slashed = /^(\d\d?)\/(\d\d?)(?:\/(\d{4}|\d\d))?$/u.exec(one);
      if (!slashed) {
        return null;
      }
      const [, month, date, of] = slashed;
      return of === undefined
        ? nearest(Number(month), Number(date), today)
        : dayFrom(Number(of.length === 2 ? `20${of}` : of), Number(month), Number(date));
    }
    const [name, number] = /^\d/u.test(one) ? [other, one] : [one, other];
    const month = named(MONTHS, name) + 1;
    const date = Number(/^(\d\d?)(?:st|nd|rd|th)?$/u.exec(number)?.[1]);
    if (month === 0 || !date) {
      return null;
    }
    return year === undefined ? nearest(month, date, today) : dayFrom(Number(year), month, date);
  })();
  return day === null ? [] : [day];
}

// -------------------------------------------------------------------- the order

const whole = (text: string): Part[] => [{ text, hit: false }];

const chatRow = (chat: ThreadTitle, parts: Part[] = whole(chat.title)): Row => ({
  kind: "chat",
  key: `chat ${chat.id}`,
  path: `/chat/${chat.id}`,
  parts,
  icon: chat.icon,
  at: chat.updated_at,
  archived: chat.archived,
});
const screenRow = (screen: ScreenPlace, parts: Part[] = whole(screen.name)): Row => ({
  kind: "screen",
  key: `screen ${screen.path}`,
  path: screen.path,
  parts,
  icon: screen.icon,
});

/** The chat in which something happened last is first. What happened at once is in the order of the log. */
const byRecency = (a: ThreadTitle, b: ThreadTitle): number =>
  // The server writes all its times in one form, whose order is that of the letters.
  a.updated_at === b.updated_at ? b.cursor - a.cursor : a.updated_at < b.updated_at ? 1 : -1;

const groupsOf = (rows: Partial<Record<GroupName, Row[]>>): Group[] =>
  (Object.entries(rows) as [GroupName, Row[]][])
    .filter(([, some]) => some.length > 0)
    .map(([name, some]) => ({ name, rows: some }));

/** The rows for what is typed, in groups, the best first. A group with nothing in it is left out. */
export function rank(typed: string, places: Places): Group[] {
  const { chats, screens, todos, today, visited, current, dayPath } = places;
  const text = fold(typed).text.trim();
  if (!text) {
    const byId = new Map(chats.map((chat) => [chat.id, chat]));
    return groupsOf({
      visited: visited.flatMap((id) => {
        const chat = id === current ? undefined : byId.get(id);
        return chat ? [chatRow(chat)] : [];
      }),
      screens: screens.map((screen) => screenRow(screen)),
    });
  }
  // The order they are given in holds within each tier, so the most recent of the first is the first of all.
  const found = fitting(chats.toSorted(byRecency), text, (chat) => chat.title);
  const rowsOf = (some: typeof found) => some.map(({ thing, parts }) => chatRow(thing, parts));
  const listed = found.filter(({ thing }) => !thing.archived);
  return groupsOf({
    chats: rowsOf(listed.filter(({ tier }) => tier === TIERS.direct)),
    close: rowsOf(listed.filter(({ tier }) => tier !== TIERS.direct)),
    archived: rowsOf(found.filter(({ thing }) => thing.archived)),
    days:
      today === null
        ? []
        : daysNamed(text, today).map((day) => ({
            kind: "day",
            key: `day ${day}`,
            path: dayPath(day, today),
            parts: whole(fullDay(day)),
            near: nearWords(day, today),
          })),
    screens: fitting(screens, text, (screen) => screen.name).map(({ thing, parts }) =>
      screenRow(thing, parts),
    ),
    todos: fitting(todos, text, (todo) => todo.text).map(({ thing, parts }) => ({
      kind: "todo",
      key: `todo ${thing.path}`,
      path: thing.path,
      parts,
      day: thing.day,
    })),
  });
}
