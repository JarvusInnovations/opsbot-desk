import { describe, expect, test } from "bun:test";
import type { ThreadTitle } from "@opsbot-desk/server/api";
import { dayPath } from "./days.ts";
import { type GroupName, type Places, type Row, daysNamed, fold, rank, slips } from "./jump.ts";
import { isJumpKey, withList } from "./quick-jump.ts";
import { screensIn, searchPath } from "./screens.ts";

/* What the quick jump finds and in which order, what opens it, and what it looks through. */

const NOW = Date.parse("2027-01-06T12:00:00.000Z");
const TODAY = "2027-01-06";

/** A chat by its title, which is its id here. */
const chat = (title: string, hours: number, change: Partial<ThreadTitle> = {}): ThreadTitle => ({
  id: title,
  title,
  icon: null,
  updated_at: new Date(NOW - hours * 3_600_000).toISOString(),
  cursor: 10_000 - hours,
  archived: false,
  ...change,
});
const old = (title: string, hours: number) => chat(title, hours, { archived: true });

const SCREENS = [
  { path: "/chat", name: "Chat", icon: "chat" },
  { path: "/chat/needs-you", name: "Needs you", icon: "step" },
  { path: "/chat/todos", name: "Open todos", icon: "task" },
];
const places = (change: Partial<Places> = {}): Places => ({
  chats: [],
  screens: [],
  todos: [],
  today: null,
  visited: [],
  current: null,
  dayPath,
  ...change,
});
const wordsOf = ({ parts }: Row) => parts.map(({ text }) => text).join("");
const found = (typed: string, change: Partial<Places>) =>
  rank(typed, places(change)).map(({ name, rows }) => [name, rows.map(wordsOf)]);

describe("the order", () => {
  test.each<[string, string, ThreadTitle[], [GroupName, string[]][]]>([
    [
      "the most recent direct match is first, and the others follow by time",
      "trip",
      [chat("Trip to the lake", 9), chat("Hut trip in May", 2), chat("A road trip", 5)],
      [["chats", ["Hut trip in May", "A road trip", "Trip to the lake"]]],
    ],
    [
      "a direct match is before a newer close one",
      "hut trip",
      [chat("Trip to the hut", 1), chat("Hut trip in May", 500), chat("Hut trap", 0)],
      [
        ["chats", ["Hut trip in May"]],
        ["close", ["Trip to the hut", "Hut trap"]],
      ],
    ],
    [
      "the middle of a word is as direct as its beginning",
      "arm",
      [chat("Armchair", 9), chat("The farm", 1)],
      [["chats", ["The farm", "Armchair"]]],
    ],
    [
      "a close match that is not archived is before an archived direct one",
      "receipts",
      [old("Receipts for the spring", 1), chat("Reciepts, again", 900)],
      [
        ["close", ["Reciepts, again"]],
        ["archived", ["Receipts for the spring"]],
      ],
    ],
    [
      "archived threads have the same tiers among themselves",
      "hut trip",
      [old("Trip to the hut", 1), old("Hut trip in May", 90), old("Hut trap", 0)],
      [["archived", ["Hut trip in May", "Trip to the hut", "Hut trap"]]],
    ],
    [
      "at the same moment, the one later in the log is first",
      "map",
      [chat("Map one", 3, { cursor: 7 }), chat("Map two", 3, { cursor: 9 })],
      [["chats", ["Map two", "Map one"]]],
    ],
    [
      "a title that has it twice is there once",
      "bike",
      [chat("Bike to the bike shop", 3), chat("New chain for the bike", 1)],
      [["chats", ["New chain for the bike", "Bike to the bike shop"]]],
    ],
    [
      "all words in any order come before a slip",
      "small legend",
      [chat("Smell of the legend", 1), chat("Legend on small phones", 50)],
      [["close", ["Legend on small phones", "Smell of the legend"]]],
    ],
    ["one word that is nowhere leaves it out", "hut trip zebra", [chat("Hut trip in May", 1)], []],
    [
      "case, accents, quotes and spaces make no difference",
      "  CAFE d'ete ",
      [chat("Café d’été", 1), chat("Cafe de Flore", 0)],
      [["chats", ["Café d’été"]]],
    ],
    [
      "a sign counts where it was typed",
      "#4",
      [chat("Leg #4", 1), chat("4 legs", 0)],
      [
        ["chats", ["Leg #4"]],
        ["close", ["4 legs"]],
      ],
    ],
    ["text that is nowhere finds nothing", "xylophone", [chat("Hut trip in May", 1)], []],
  ])("%s", (_, typed, chats, groups) => {
    expect(found(typed, { chats })).toEqual(groups);
    // However they come.
    expect(found(typed, { chats: chats.toReversed() })).toEqual(groups);
  });

  test("the open thread counts as any other", () => {
    const chats = [chat("Hut trip", 1), chat("Road trip", 2)];
    expect(found("trip", { chats, current: "Hut trip" })).toEqual([
      ["chats", ["Hut trip", "Road trip"]],
    ]);
  });

  test("days, screens and open todos follow the threads", () => {
    const todos = [
      { path: "/chat/day?line=2", text: "Call the hut today", day: TODAY },
      { path: "/chat/day?line=3", text: "Sort the todo boxes", day: TODAY },
    ];
    const chats = [old("Today, archived", 1), chat("What to do today", 4), chat("A tody mug", 0)];
    expect(found("today", { chats, todos, screens: SCREENS, today: TODAY })).toEqual([
      ["chats", ["What to do today"]],
      ["close", ["A tody mug"]],
      ["archived", ["Today, archived"]],
      ["days", ["Wednesday, January 6, 2027"]],
      ["todos", ["Call the hut today"]],
    ]);
    expect(found("todo", { screens: SCREENS, todos, today: TODAY })).toEqual([
      ["screens", ["Open todos"]],
      ["todos", ["Sort the todo boxes"]],
    ]);
  });

  test("with nothing typed it is where the person was last, without the open one, and the screens", () => {
    const chats = [chat("One", 1), chat("Two", 2), old("Three", 3), chat("Never", 0)];
    const given = { chats, visited: ["Two", "Three", "gone", "One"], screens: SCREENS };
    const screens = ["screens", ["Chat", "Needs you", "Open todos"]];
    for (const typed of ["", "   "]) {
      expect(found(typed, { ...given, current: "Two" })).toEqual([
        ["visited", ["Three", "One"]],
        screens,
      ] as never);
    }
    expect(found("", given)[0]).toEqual(["visited", ["Two", "Three", "One"]]);
    expect(found("", { ...given, visited: [] })).toEqual([screens] as never);
  });
});

describe("close matches are few", () => {
  test.each<[string, string, boolean]>([
    ["ma tr", "Trip in May", true],
    // Two letters in the middle of a word say nothing.
    ["ay tr", "Trip in May", false],
    ["eck rip", "Trip, check", true],
    ["wrok", "Work log", true],
    ["wrk", "Work log", false],
    ["qork", "Work log", false],
    ["recip", "Receipts", true],
    ["marmelaid", "Marmalade recipe", true],
    ["marmot", "Marmalade recipe", false],
    ["2026 plan", "Plan for 2027", false],
    ["invoice12", "Invoice13", false],
  ])("%s in %s: %p", (typed, title, isFound) => {
    expect(found(typed, { chats: [chat(title, 1)] })).toEqual(isFound ? [["close", [title]]] : []);
  });

  test("a slip is a letter wrong, missing, too many or swapped", () => {
    expect(["wark", "wok", "woork", "wokr", "kwor"].map((typed) => slips(typed, "work"))).toEqual([
      1, 1, 1, 1, 2,
    ]);
  });
});

const marked = (typed: string, title: string) =>
  rank(typed, places({ chats: [chat(title, 1)] }))[0]
    ?.rows[0]?.parts.map(({ text, hit }) => (hit ? `[${text}]` : text))
    .join("");

describe("what is emphasized", () => {
  test.each([
    ["bike", "Bike to the bike shop", "[Bike] to the [bike] shop"],
    ["ete", "Un e\u0301te\u0301 a\u0300 Paris", "Un [e\u0301te\u0301] a\u0300 Paris"],
    ["strasse", "Große Straße 9", "Große [Straße] 9"],
    ["a b", "a   b c", "[a   b] c"],
    ["may trip", "Trip in May", "[Trip] in [May]"],
    ["reciept", "All receipts", "All [receipts]"],
    ["tri trip", "Trips", "[Trip]s"],
    ["lake", "🏕️ Lake", "🏕️ [Lake]"],
  ])("%s in %s", (typed, title, words) => {
    expect(marked(typed, title)).toBe(words);
  });
  test("folding keeps a place for each letter", () => {
    const { text, from, to } = fold("ÉßX");
    expect([text, from, to]).toEqual(["essx", [0, 1, 1, 2], [1, 2, 2, 3]]);
  });
});

describe("days", () => {
  test.each<[string, string[]]>([
    ["today", [TODAY]],
    ["yes", ["2027-01-05"]],
    ["tomorrow", ["2027-01-07"]],
    ["to", []],
    ["monday", ["2027-01-04", "2027-01-11"]],
    ["wed", [TODAY, "2027-01-13"]],
    ["2027-03-14", ["2027-03-14"]],
    ["2027-3-4", ["2027-03-04"]],
    ["3/14", ["2027-03-14"]],
    // The nearest one, which was last year.
    ["12/30", ["2026-12-30"]],
    ["3/14/25", ["2025-03-14"]],
    ["3/14/2025", ["2025-03-14"]],
    ["mar 14", ["2027-03-14"]],
    ["14 march", ["2027-03-14"]],
    ["march 3rd, 2026", ["2026-03-03"]],
    ["thu, jan 7", ["2027-01-07"]],
    ["feb 29", ["2028-02-29"]],
    ["feb 30", []],
    ["13/1", []],
    ["march", []],
    ["14", []],
    ["hut trip", []],
  ])("%s", (typed, days) => {
    expect(daysNamed(typed, TODAY)).toEqual(days);
  });
});

test("5,000 chats are ranked between two keys", () => {
  const some = ["hut", "trip", "receipts", "spring", "legend", "phones", "relay", "marmalade"];
  const chats = Array.from({ length: 5000 }, (_, i) =>
    chat([0, 1, 2, 3, 4].map((n) => some[(i * (n + 3) + n) % 8]).join(` ${i % 97} `), i),
  );
  const all = places({ chats });
  const typed = ["r", "re", "rec", "reci", "recie", "reciepts", "reciepts spr", "zzzz"];
  for (const text of typed) {
    rank(text, all);
  }
  const from = process.cpuUsage();
  for (let i = 0; i < 5; i += 1) {
    for (const text of typed) {
      rank(text, all);
    }
  }
  const { user, system } = process.cpuUsage(from);
  const each = (user + system) / 1000 / (5 * typed.length);
  console.info(`ranking 5,000 chats: ${each.toFixed(1)} ms`);
  // By the time of the processor. It is far over what it takes, so only a real slip fails here.
  expect(each).toBeLessThan(60);
});

describe("the keys", () => {
  const none = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  const key = (change: Partial<KeyboardEvent>) => ({ key: "k", code: "KeyK", ...none, ...change });
  test.each<[string, Partial<KeyboardEvent>, apple: boolean, elsewhere: boolean]>([
    ["Ctrl", { ctrlKey: true }, false, true],
    ["Cmd", { metaKey: true }, true, false],
    ["both", { metaKey: true, ctrlKey: true }, false, false],
    ["neither", {}, false, false],
    ["Ctrl and Shift", { ctrlKey: true, shiftKey: true }, false, false],
    ["Cmd and Alt", { metaKey: true, altKey: true }, false, false],
    ["Ctrl with capitals locked", { ctrlKey: true, key: "K" }, false, true],
    ["Ctrl on a Russian keyboard", { ctrlKey: true, key: "л" }, false, true],
    ["Ctrl where that key is a T", { ctrlKey: true, key: "t" }, false, false],
  ])("%s", (_, held, apple, elsewhere) => {
    expect(isJumpKey(key(held), true)).toBe(apple);
    expect(isJumpKey(key(held), false)).toBe(elsewhere);
  });
});

test("of the titles and the thread list, the newer one counts", () => {
  const titles = { as_of: 5, threads: [chat("One", 1), old("Two", 2)] };
  const row = { ...chat("Two", 0), title: "Two, renamed", archived: null };
  expect(withList(titles, { as_of: 6, threads: [row] }).map(({ title }) => title)).toEqual([
    "One",
    "Two, renamed",
  ]);
  expect(withList(titles, { as_of: 4, threads: [row] })).toEqual(titles.threads);
  expect(withList(null, { as_of: 4, threads: [row] })).toHaveLength(1);
  expect(withList(null, null)).toEqual([]);
});

const routes = [
  { path: "/front", handle: { name: "Front", icon: "day", needs: "pads" } },
  { path: "/talk", handle: { name: "Chat", hasSearch: true } },
  { path: "/talk/owed", handle: { name: (bot: string) => `${bot} owes`, hasSearch: true } },
  { path: "/talk/:id", handle: { hasSearch: true } },
  { path: "*" },
];
const names = (pads: boolean) =>
  screensIn(routes, "Robin", { pads, archived: false }).map(({ name }) => name);
const to = (pathname: string, search = "") => searchPath(routes, { pathname, search }, "a b");

describe("the router's screens", () => {
  test("are those with a name, where what they need is there", () => {
    expect(names(true)).toEqual(["Front", "Chat", "Robin owes"]);
    expect(names(false)).toEqual(["Chat", "Robin owes"]);
  });
  test("say where the search is", () => {
    expect(to("/talk/7", "?picture=00000000000000000000&archived=no")).toBe("/talk/7?find=a+b");
    expect(to("/front")).toBe("/talk?find=a+b");
  });
});
