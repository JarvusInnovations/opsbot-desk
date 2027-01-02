import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Desk } from "@/lib/desk.ts";
import { type DropZone, FileDrags, type Picked, filesIn } from "@/lib/file-drag.ts";
import { DropLayer } from "./DropTarget.tsx";

/* When a chat says that files can be dropped on it, and what becomes of those that are. */

interface Spot {
  parentElement: Spot | null;
  closest: (kind: string) => Spot | null;
}
/** A stand-in for an element: where it is, and whether it is a dialog. */
const spot = (parentElement: Spot | null, kind = "div"): Spot => {
  const it: Spot = {
    parentElement,
    closest: (wanted) => (wanted === kind ? it : (parentElement?.closest(wanted) ?? null)),
  };
  return it;
};
const body = spot(null);
const list = spot(body);
const chat = spot(body);
const message = spot(chat);
const word = spot(message);
const dialog = spot(chat, "dialog");

const contains = (other: unknown): boolean => {
  for (let at = other as Spot | null; at; at = at.parentElement) {
    if (at === chat) {
      return true;
    }
  }
  return false;
};

/** A clipboard or a drag with these files. A name that ends in a slash is a folder. */
const data = (names: string[], types = ["Files"]) =>
  ({
    types,
    dropEffect: "",
    items: names.map((name) => ({
      kind: "file",
      getAsFile: () => new File(["x"], name.replace("/", "")),
      webkitGetAsEntry: () => ({ isDirectory: name.endsWith("/") }),
    })),
  }) as unknown as DataTransfer;

describe("files dragged over the page", () => {
  let page: EventTarget;
  let told: boolean[];
  let dropped: Picked[];
  let marked: boolean;
  let stop: () => void;
  let drags: FileDrags;
  let remove: () => void;

  beforeEach(() => {
    page = new EventTarget();
    told = [];
    dropped = [];
    marked = false;
    drags = new FileDrags();
    stop = drags.watch(page, { toggleAttribute: (_, isOn) => (marked = Boolean(isOn)) });
    remove = drags.add({
      element: { contains } as DropZone["element"],
      onOver: (isOver) => told.push(isOver),
      onDrop: (picked) => dropped.push(picked),
    });
  });
  afterEach(() => stop());

  const send = (type: string, target: Spot, more: object = {}) => {
    const event = new Event(type, { cancelable: true });
    const all = { target, dataTransfer: data(["a.png"]), ...more };
    for (const [key, value] of Object.entries(all)) {
      Object.defineProperty(event, key, { value });
    }
    page.dispatchEvent(event);
    return event as DragEvent;
  };
  /** As a browser does: what is entered is told before what is left. */
  const go = (from: Spot | null, to: Spot | null, more?: object) => {
    if (to) {
      send("dragenter", to, more);
    }
    if (from) {
      send("dragleave", from, more);
    }
    return to && send("dragover", to, more);
  };

  test("are shown over a thread once, across everything in it, until they leave", () => {
    const over = go(null, message);
    expect(over?.defaultPrevented).toBe(true);
    expect(over?.dataTransfer?.dropEffect).toBe("copy");
    go(message, word);
    go(word, chat);
    go(chat, message);
    expect(told).toEqual([true]);
    expect(marked).toBe(true);
    go(message, null);
    expect(told).toEqual([true, false]);
    expect(marked).toBe(false);
  });

  test("text and links are left alone", () => {
    const text = { dataTransfer: data([], ["text/plain", "text/uri-list"]) };
    expect(go(null, message, text)?.defaultPrevented).toBe(false);
    expect(send("drop", message, text).defaultPrevented).toBe(false);
    expect(told).toEqual([]);
  });

  test("a picture of the page itself is not taken, and the next drag is", () => {
    send("dragstart", message);
    expect(go(null, message)?.dataTransfer?.dropEffect).toBe("none");
    send("drop", message);
    send("dragend", message);
    expect([told, dropped]).toEqual([[], []]);
    go(null, message);
    expect(told).toEqual([true]);
  });

  test("beside a thread, and over a dialog in it, they are refused and do not open", () => {
    for (const place of [list, dialog]) {
      const over = go(null, place);
      expect(over?.defaultPrevented).toBe(true);
      expect(over?.dataTransfer?.dropEffect).toBe("none");
      expect(send("drop", place).defaultPrevented).toBe(true);
    }
    expect([told, dropped]).toEqual([[], []]);
  });

  test("from the thread to the list it goes away, and comes back", () => {
    go(null, chat);
    go(chat, list);
    go(list, chat);
    expect(told).toEqual([true, false, true]);
  });

  test("Escape takes it away until the drag ends, and does nothing else", () => {
    expect(send("keydown", body, { key: "Escape" }).defaultPrevented).toBe(false);
    go(null, chat);
    expect(send("keydown", body, { key: "Escape" }).defaultPrevented).toBe(true);
    go(chat, message);
    send("drop", message);
    expect([told, dropped]).toEqual([[true, false], []]);
    go(null, chat);
    expect(told).toEqual([true, false, true]);
  });

  test("a drag that ended elsewhere is over once the pointer moves", () => {
    go(null, chat);
    send("pointermove", chat);
    expect(told).toEqual([true, false]);
    expect(marked).toBe(false);
  });

  test("a thread that closes meanwhile takes nothing", () => {
    go(null, chat);
    remove();
    send("drop", chat);
    expect([told, dropped]).toEqual([[true, false], []]);
  });

  test("a drop gives all the files, and says which are folders", () => {
    go(null, chat);
    send("drop", word, { dataTransfer: data(["a.png", "photos/", "b.pdf"]) });
    expect(told).toEqual([true, false]);
    expect(dropped).toHaveLength(1);
    expect(dropped[0]?.files.map(({ name }) => name)).toEqual(["a.png", "photos", "b.pdf"]);
    expect([...(dropped[0]?.folders ?? [])].map(({ name }) => name)).toEqual(["photos"]);
  });
});

describe("the layer over a thread", () => {
  test("says what a drop does, once for the eye and once for the ear", () => {
    const html = renderToStaticMarkup(<DropLayer isOver />);
    expect(html).toContain('<p role="status" class="sr-only">Drop to attach</p>');
    expect(html).toContain('<div aria-hidden="true"');
  });
  test("is not there otherwise, and what reads it out is", () => {
    const html = renderToStaticMarkup(<DropLayer isOver={false} />);
    expect(html).toBe('<p role="status" class="sr-only"></p>');
  });
});

describe("what is attached", () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });

  test("the refused ones say why, and the rest go up", async () => {
    globalThis.fetch = (async (path: string) => {
      const name = new URL(path, "http://desk").searchParams.get("name");
      return name === "run.exe"
        ? Response.json(
            { error: "type_refused", message: ".exe files are not accepted here." },
            { status: 415 },
          )
        : Response.json({ id: `id-${name}`, name });
    }) as unknown as typeof fetch;
    const desk = new Desk();
    desk.type("t", "See these.");
    const { files, folders } = filesIn(data(["a.pdf", "run.exe", "photos/", "b.pdf"]));
    desk.attach("t", files, folders);
    await Bun.sleep(10);
    const draft = desk.draft("t");
    expect(draft.text).toBe("See these.");
    expect(draft.files.map(({ name, state, problem }) => [name, state, problem])).toEqual([
      ["a.pdf", "ready", null],
      ["run.exe", "failed", ".exe files are not accepted here."],
      ["photos", "failed", "A folder cannot be attached."],
      ["b.pdf", "ready", null],
    ]);
  });
});
