import { expect, test } from "bun:test";
import { Store } from "../src/store/store.ts";
import { PERSON, TestDesk, cleanUp, tempDir } from "./helpers.ts";

interface Event {
  id: string;
  event: string;
  data: Record<string, unknown>;
}

const subjects = (event?: Event) => event?.data.subjects as Record<string, string>;

/** Reads a stream until `count` events have come. */
async function open(desk: TestDesk, options: { after?: string; header?: string } = {}) {
  if (!desk.app.server.listening) await desk.app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = desk.app.server.address() as { port: number };
  const abort = new AbortController();
  cleanUp(() => abort.abort());
  const query = options.after ? `?after=${options.after}` : "";
  const reply = await fetch(`http://127.0.0.1:${port}/api/live/stream${query}`, {
    signal: abort.signal,
    headers: {
      "tailscale-user-login": PERSON,
      ...(options.header ? { "last-event-id": options.header } : {}),
    },
  });
  expect(reply.headers.get("content-type")).toStartWith("text/event-stream");
  expect(reply.headers.get("incremental")).toBe("?1");
  expect(reply.headers.get("x-accel-buffering")).toBe("no");
  const reader = reply.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  const queue: Event[] = [];
  return {
    async take(count: number): Promise<Event[]> {
      while (queue.length < count) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(block)?.[1] ?? "";
          if (field("data")) {
            queue.push({
              id: field("id"),
              event: field("event") || "message",
              data: JSON.parse(field("data")),
            });
          }
        }
      }
      return queue.splice(0, count);
    },
    close: () => abort.abort(),
  };
}

test("an open page hears what changed and never what it says", async () => {
  const desk = await TestDesk.start();
  const stream = await open(desk);
  expect((await stream.take(1))[0]).toMatchObject({ event: "ready" });
  const asked = await desk.say("a private thought");
  await desk.post(asked, { step: "a private step" });
  const events = await stream.take(3);
  expect(events.map((e) => [e.event, e.data.type, subjects(e).thread])).toEqual([
    ["message", "thread.created", asked.thread],
    ["message", "message.created", asked.thread],
    ["message", "message.created", asked.thread],
  ]);
  expect(subjects(events[1]).message).toBe(asked.id);
  expect(JSON.stringify(events)).not.toContain("private");
});

test("a stream resumes from the last event seen, by header or by query", async () => {
  const desk = await TestDesk.start();
  const stream = await open(desk);
  const [ready] = await stream.take(1);
  stream.close();
  const asked = await desk.say("while you were away");
  for (const from of [{ header: ready!.id }, { after: ready!.id }]) {
    const again = await open(desk, from);
    const events = await again.take(2);
    expect(events.map((e) => e.data.type)).toEqual(["thread.created", "message.created"]);
    expect(subjects(events[1]).message).toBe(asked.id);
  }
});

test("a cursor from another copy of the store, from the future, or nonsense gets a reset", async () => {
  const desk = await TestDesk.start();
  await desk.say("hello");
  const epoch = desk.app.store.epoch();
  for (const after of ["aaaaaaaaaaaaaaaaaaaa.1", `${epoch}.999`, "nonsense"]) {
    const stream = await open(desk, { after });
    const [event] = await stream.take(1);
    expect(event).toMatchObject({
      event: "reset",
      id: `${epoch}.${desk.app.store.latestCursor()}`,
    });
  }
});

test("a cursor older than the log keeps gets a reset, and the log stays bounded", () => {
  const store = new Store(tempDir());
  cleanUp(() => store.close());
  for (let i = 0; i < 5600; i++) store.recordCheck("integrity", true, "ok");
  expect(store.changesAfter(1)).toBeNull();
  expect(store.changesAfter(store.latestCursor() - 10)).toHaveLength(10);
  expect(store.latestCursor()).toBe(5600);
}, 60_000);

test("every change arrives once and in order through drops and resumes", async () => {
  const desk = await TestDesk.start();
  const first = await open(desk);
  let [{ id }] = (await first.take(1)) as [Event];
  first.close();
  const seen: string[] = [];
  const thread = (await desk.say("0")).thread;
  for (let i = 1; i <= 12; i++) {
    const stream = await open(desk, { after: id });
    if (i % 2) await desk.say(String(i), thread);
    const events = await stream.take(1);
    stream.close();
    if (!(i % 2)) await desk.say(String(i), thread);
    id = events[0]?.id ?? "";
    seen.push(id);
  }
  const rest = await (await open(desk, { after: id })).take(2);
  seen.push(...rest.map((event) => event.id));
  const numbers = seen.map((cursor) => Number(cursor.split(".")[1]));
  expect(numbers).toEqual(numbers.map((_, i) => (numbers[0] ?? 0) + i));
  expect(numbers.at(-1)).toBe(desk.app.store.latestCursor());
});

test("a HEAD request does not hold a stream, and closed pages give theirs back", async () => {
  const desk = await TestDesk.start();
  expect((await desk.person("HEAD", "/api/live/stream")).statusCode).toBe(404);
  for (let round = 0; round < 3; round++) {
    const streams = [];
    for (let i = 0; i < 20; i++) streams.push(await open(desk));
    const url = `http://127.0.0.1:${(desk.app.server.address() as { port: number }).port}`;
    const extra = await fetch(`${url}/api/live/stream`, {
      headers: { "tailscale-user-login": PERSON },
    });
    expect(extra.status).toBe(429);
    for (const stream of streams) stream.close();
    await Bun.sleep(100);
  }
});

test("closing the server ends the open streams", async () => {
  const desk = await TestDesk.start();
  const stream = await open(desk);
  await stream.take(1);
  await desk.app.close();
  expect(await stream.take(1)).toEqual([]);
});
