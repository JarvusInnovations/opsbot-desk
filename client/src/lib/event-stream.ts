// A stream is read one chunk after another.
/* oxlint-disable no-await-in-loop */

export interface StreamMessage {
  event: string;
  data: string;
  /** The last id seen, as a browser's own EventSource keeps it. */
  id: string;
}

/**
 * Reads a text/event-stream body as the HTML Standard says to. A chunk can end anywhere: inside a
 * character, a line, or a CRLF pair. An event the stream did not finish is dropped.
 */
export async function* parseEventStream(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  onBytes: () => void = () => {},
): AsyncGenerator<StreamMessage> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  /** The last chunk ended in CR, so a line feed at the start of this one belongs to it. */
  let skipLineFeed = false;
  let event = "";
  let data = "";
  let id = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      onBytes();
      buffer += skipLineFeed && value.startsWith("\n") ? value.slice(1) : value;
      if (value) {
        skipLineFeed = value.endsWith("\r");
      }
      const lines = buffer.split(/\r\n|\r|\n/u);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          if (data) {
            yield { event: event || "message", data: data.slice(0, -1), id };
          }
          event = "";
          data = "";
          continue;
        }
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const text = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /u, "");
        if (field === "event") {
          event = text;
        } else if (field === "data") {
          data += `${text}\n`;
        } else if (field === "id" && !text.includes("\0")) {
          id = text;
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
