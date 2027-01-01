import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Message, MessagePage, ThreadList } from "@opsbot-desk/server/api";
import { Desk, newSince } from "./desk.ts";
import { topIn } from "./scroll.ts";

const said = (id: string, landed: number | null, author: Message["author"] = "bot") =>
  ({
    id,
    thread: "t",
    author,
    text: id,
    landed,
    created_at: id,
    answers: [],
    cards: [],
    references: [],
    run: null,
    stage: null,
  }) as unknown as Message;

const pageOf = (messages: Message[], readTo: number): MessagePage => {
  const unread = messages.filter((one) => one.author === "bot" && (one.landed ?? 0) > readTo);
  return {
    messages,
    earlier: null,
    unread: unread[0] ? { first: unread[0].id, count: unread.length } : null,
  };
};

const at = (top: number) => ({ getBoundingClientRect: () => ({ top }) });
const settled = () => Bun.sleep(10);

async function opened() {
  const desk = new Desk();
  desk.open("t");
  desk.lookedAt();
  await settled();
  return desk;
}

describe("what landed while the page was hidden", () => {
  test("is counted from the first of it", () => {
    const page = pageOf([said("a", 1), said("b", 5), said("c", 6)], 1);
    expect(newSince(page, 1)).toEqual({ first: "b", count: 2 });
  });
  test("is nothing when it was seen here, read elsewhere, or not landed yet", () => {
    expect(newSince(pageOf([said("a", 1), said("b", 5)], 1), 5)).toBeNull();
    expect(newSince(pageOf([said("a", 1), said("b", 5)], 5), 1)).toBeNull();
    expect(newSince(pageOf([said("a", 1), said("b", null)], 1), 1)).toBeNull();
    expect(newSince(pageOf([said("a", 1), said("b", 5, "person")], 1), 1)).toBeNull();
  });
});

test("something is put below the top of its box by moving that box alone", () => {
  const box = { ...at(100), scrollTop: 500 };
  topIn(box as unknown as HTMLElement, at(40) as unknown as HTMLElement, 14);
  expect(box.scrollTop).toBe(426);
});

describe("a thread that is open while the page is hidden", () => {
  /** What the server has, and every place it was told the thread is read to. */
  let messages: Message[];
  let readTo: number;
  let marks: number[];
  let isOffline: boolean;
  const sight = { visibilityState: "visible" };
  const real = { fetch: globalThis.fetch, document: globalThis.document };

  beforeEach(() => {
    messages = [said("a", 1), said("b", 2)];
    readTo = 2;
    marks = [];
    isOffline = false;
    sight.visibilityState = "visible";
    const answer = (path: string, init?: RequestInit) => {
      if (path.endsWith("/read")) {
        readTo = (JSON.parse(String(init?.body)) as { cursor: number }).cursor;
        marks.push(readTo);
        return {};
      }
      if (path.startsWith("/api/threads/t/messages")) {
        return pageOf(messages, readTo);
      }
      if (path.startsWith("/api/threads?")) {
        const unread = pageOf(messages, readTo).unread?.count ?? 0;
        return {
          threads: [{ id: "t", unread }],
          unread,
          unread_threads: unread ? ["t"] : [],
          as_of: 9,
        } as unknown as ThreadList;
      }
      return null;
    };
    globalThis.fetch = (async (path: string, init?: RequestInit) => {
      const body = isOffline ? null : answer(path, init);
      if (!body) {
        throw new TypeError("offline");
      }
      return Response.json(body);
    }) as unknown as typeof fetch;
    globalThis.document = sight as unknown as Document;
  });
  afterEach(() => {
    globalThis.fetch = real.fetch;
    globalThis.document = real.document;
  });

  const turn = async (desk: Desk, state: "visible" | "hidden") => {
    sight.visibilityState = state;
    desk.lookedAt();
    await settled();
  };

  test("keeps its read mark until the person is back, and then has the line", async () => {
    const desk = await opened();
    await turn(desk, "hidden");
    messages.push(said("c", 5), said("d", 6));
    // The list is asked for again, as when the feed tells of something.
    desk.showMore();
    await settled();
    expect(desk.state().list?.unread).toBe(2);
    expect(marks).toEqual([]);
    expect(desk.state().thread).toMatchObject({ away: true, unread: null, returns: 0 });

    await turn(desk, "visible");
    expect(desk.state().thread).toMatchObject({
      away: false,
      unread: { first: "c", count: 2 },
      returns: 1,
    });
    expect(marks.at(-1)).toBe(6);

    // Gone and back with nothing new: the line stays, and nobody is led to it again.
    await turn(desk, "hidden");
    await turn(desk, "visible");
    expect(desk.state().thread).toMatchObject({
      away: false,
      unread: { first: "c", count: 2 },
      returns: 1,
    });
  });

  test("marks nothing read while it cannot learn what landed", async () => {
    const desk = await opened();
    await turn(desk, "hidden");
    messages.push(said("c", 5));
    desk.showMore();
    await settled();
    isOffline = true;
    await turn(desk, "visible");
    expect(marks).toEqual([]);
    expect(desk.state().thread?.away).toBe(true);
    isOffline = false;
    await turn(desk, "visible");
    expect(desk.state().thread).toMatchObject({ away: false, unread: { first: "c", count: 1 } });
    expect(marks.at(-1)).toBe(5);
  });

  test("has the line for what it opened at, when it was opened meanwhile", async () => {
    sight.visibilityState = "hidden";
    messages.push(said("c", 5));
    const desk = await opened();
    expect(marks).toEqual([]);
    await turn(desk, "visible");
    expect(desk.state().thread).toMatchObject({ away: false, unread: { first: "c", count: 1 } });
    expect(marks.at(-1)).toBe(5);
  });
});
