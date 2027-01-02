import { beforeEach, describe, expect, test } from "bun:test";
import { type Read, readByList, readOnScreen } from "./notifications.ts";

/*
 * The real worker, in a stand-in for the browser around it.
 */

interface Data {
  path: string;
  thread?: string;
  landed?: number;
}
interface Shown {
  title: string;
  tag: string;
  data: Data;
  close: () => void;
}
type Listener = (event: object) => void;

const HUT = "0000000000000000aaaa";
const FERRY = "0000000000000000bbbb";

const source = await Bun.file(new URL("../../public/sw.js", import.meta.url)).text();
let listeners: Record<string, Listener>;
let shown: Shown[];
let registration: object;
let arriving = false;

const add = (title: string, tag: string, data: Data) => {
  const notification: Shown = {
    title,
    tag,
    data,
    close: () => {
      shown = shown.filter((other) => other !== notification);
    },
  };
  shown = [...shown.filter((other) => other.tag !== tag), notification];
};
const about = (title: string, thread: string, landed: number) =>
  add(title, thread, { path: `/chat/${thread}`, thread, landed });

beforeEach(() => {
  listeners = {};
  shown = [];
  registration = {
    // As in Chrome, one that is on its way to the screen is lost when the list is asked for.
    showNotification: async (title: string, { tag, data }: { tag: string; data: Data }) => {
      arriving = true;
      await Bun.sleep(20);
      if (arriving) {
        add(title, tag, data);
      }
      arriving = false;
    },
    getNotifications: async () => {
      arriving = false;
      return shown;
    },
  };
  const self = {
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
    registration,
    clients: { matchAll: async () => [], openWindow: async () => null },
    location: { origin: "https://desk.example.com" },
  };
  // oxlint-disable-next-line typescript/no-implied-eval -- a worker is a script, not a module
  new Function("self", source)(self);
});

/** Hands the worker an event and waits for all it does with it. */
async function happens(type: string, event: object) {
  const work: Promise<unknown>[] = [];
  listeners[type]?.({ ...event, waitUntil: (promise: Promise<unknown>) => work.push(promise) });
  await Promise.all(work);
}
const tell = (read: Read) => happens("message", { data: { read } });
const titles = () => shown.map(({ title }) => title);
const list = (unread_threads: string[], as_of: number) =>
  readByList({
    threads: [],
    archived: 0,
    next: null,
    unread: unread_threads.length,
    unread_threads,
    as_of,
  });

describe("which notifications are closed", () => {
  beforeEach(() => {
    about("Hut trip", HUT, 10);
    about("Ferry times", FERRY, 12);
  });

  test.each([
    ["one thread is unread", list([FERRY], 20), ["Ferry times"]],
    ["none is", list([], 20), []],
    ["both are", list([HUT, FERRY], 20), ["Hut trip", "Ferry times"]],
    ["the list is from before a message landed", list([], 11), ["Ferry times"]],
    ["a thread is on screen", readOnScreen(HUT, 10), ["Ferry times"]],
    ["it is not loaded that far", readOnScreen(HUT, 9), ["Hut trip", "Ferry times"]],
  ])("when %s", async (_, read, left) => {
    await tell(read);
    expect(titles()).toEqual(left);
  });

  test("one from an older worker goes by its path", async () => {
    add("Old", HUT, { path: `/chat/${HUT}` });
    await tell(list([HUT, FERRY], 20));
    expect(titles()).toEqual(["Ferry times", "Old"]);
    await tell(list([FERRY], 20));
    expect(titles()).toEqual(["Ferry times"]);
  });

  test("one about the Desk itself stays", async () => {
    add("The backup failed", "check-backup", { path: "/chat" });
    await tell(list([], 20));
    expect(titles()).toEqual(["The backup failed"]);
  });

  test("a tap closes that of its thread only", async () => {
    await happens("notificationclick", { notification: shown[0] });
    expect(titles()).toEqual(["Ferry times"]);
  });

  test("nothing happens where the browser cannot list them", async () => {
    Object.assign(registration, { getNotifications: undefined });
    await tell(list([], 20));
    expect(titles()).toEqual(["Hut trip", "Ferry times"]);
  });
});

test("one that is being shown is not lost to a closing", async () => {
  const notice = { title: "Hut trip", body: "", path: `/chat/${HUT}`, tag: HUT, thread: HUT };
  const arrives = happens("push", { data: { json: () => ({ ...notice, landed: 10 }) } });
  // By now it is on its way to the screen.
  await Bun.sleep(1);
  expect(arriving).toBe(true);
  await Promise.all([arrives, tell(list([], 9))]);
  expect(titles()).toEqual(["Hut trip"]);
  expect(shown[0]?.data).toMatchObject({ thread: HUT, landed: 10 });
});
