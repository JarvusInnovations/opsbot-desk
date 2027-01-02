import { expect, test } from "bun:test";
import { type StreamMessage, parseEventStream } from "./event-stream.ts";

async function parse(chunks: Uint8Array<ArrayBuffer>[]): Promise<StreamMessage[]> {
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return Array.fromAsync(parseEventStream(body));
}

test.each(["\n", "\r\n", "\r"])(
  "reads the same events wherever the bytes are cut (%j)",
  async (end) => {
    const lines = [
      "retry: 1200",
      "",
      "id: e.1",
      "event: ready",
      "data: {}",
      "",
      ": keep-alive",
      "",
      "id: e.2",
      'data: {"text":"café ☕"}',
      "",
      "data:one",
      "data: two",
      "",
      "data: cut off before its blank line",
    ];
    const bytes = new TextEncoder().encode(lines.join(end));
    const expected = [
      { event: "ready", data: "{}", id: "e.1" },
      { event: "message", data: '{"text":"café ☕"}', id: "e.2" },
      { event: "message", data: "one\ntwo", id: "e.2" },
    ];
    for (let cut = 0; cut <= bytes.length; cut++) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await parse([bytes.slice(0, cut), bytes.slice(cut)])).toEqual(expected);
    }
    expect(await parse([...bytes].map((byte) => Uint8Array.of(byte)))).toEqual(expected);
  },
);
