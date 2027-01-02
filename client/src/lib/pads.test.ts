import { afterEach, describe, expect, test } from "bun:test";
import type { OpenedPad, Pad, PadLock, PadSaved } from "@opsbot-desk/server/api";
import { CallFailed } from "./api.ts";
import { enter } from "./outline.ts";
import { type DraftStorage, PadDrafts } from "./pad-draft.ts";
import { OpenPad, type PadServer, checkOff } from "./pads.ts";

/* A pad on the page against a server that is made up here: when it saves, who may type, what is kept. */

const KEY = "day:2027-03-14";
const HERE = "here-000000000000";
const THERE = "there-00000000000";
const NAMES: Record<string, string> = { [HERE]: "Chrome on Mac", [THERE]: "Safari on iPhone" };

/** As server/src/pads.ts, without a repository. */
class FakeServer implements PadServer {
  body = "";
  version: string | null = null;
  holder: string | null = null;
  saves: { body: string; device: string }[] = [];
  locks = 0;
  /** What the next save does in place of saving. */
  fails: (() => void) | null = null;

  #lockFor(device: string): PadLock | null {
    const { holder } = this;
    return holder
      ? { device: holder, name: NAMES[holder] ?? "", mine: holder === device, until: "" }
      : null;
  }
  #refuse(status: number, error: string, more: object, message = error): never {
    throw new CallFailed(error, message, status, { error, message, ...more });
  }
  /** Saved from another device. */
  write(body: string) {
    this.body = body;
    this.version = `v${this.saves.length}-${body.length}-${Math.random()}`;
  }
  async pad(key: string, device: string): Promise<OpenedPad> {
    const { body, version } = this;
    const pad: Pad = {
      key,
      kind: "day",
      day: "2027-03-14",
      body,
      version,
      lines: 0,
      open_todos: 0,
      saved_at: null,
    };
    return { pad, lock: this.#lockFor(device) };
  }
  async savePad(
    _: string,
    { body, base, device }: { body: string; base: string | null; device: string },
  ): Promise<PadSaved> {
    const { fails } = this;
    this.fails = null;
    fails?.();
    if (this.holder !== device) {
      this.#refuse(423, "lock_lost", { lock: this.#lockFor(device) });
    }
    if (base !== this.version) {
      this.#refuse(409, "stale_version", { version: this.version });
    }
    this.saves.push({ body, device });
    this.write(body);
    return { version: this.version, lines: 1, open_todos: 0, saved_at: "2027-03-14T09:00:00Z" };
  }
  async lockPad(_: string, device: string, take: boolean) {
    if (this.holder && this.holder !== device && !take) {
      this.#refuse(423, "locked", { lock: this.#lockFor(device) });
    }
    this.holder = device;
    this.locks += 1;
    return { lock: this.#lockFor(device) as PadLock };
  }
  async unlockPad(_: string, device: string) {
    if (this.holder === device) {
      this.holder = null;
    }
  }
}

class FakeStorage implements DraftStorage {
  readonly items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}

const settled = () => Bun.sleep(5);
const open: OpenPad[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((pad) => pad.leave()));
});

async function opened(
  { body = "", server = new FakeServer(), storage = new FakeStorage(), saveMs = 20_000 } = {},
  device = HERE,
) {
  if (body) {
    server.write(body);
  }
  const pad = new OpenPad(KEY, {
    server,
    device: async () => device,
    drafts: new PadDrafts(storage),
    saveMs,
  });
  open.push(pad);
  await pad.load();
  pad.goTo();
  return { pad, server, storage };
}
const text = (pad: OpenPad) =>
  pad
    .state()
    .outline.lines.map((line) => line.text)
    .join("/");
/** Puts words at the end of the line with the cursor, as the browser does. */
function write(pad: OpenPad, words: string) {
  const { lines, cursor } = pad.state().outline;
  const line = lines.find(({ id }) => id === cursor?.line);
  const value = `${line?.text}${words}`;
  return pad.type(line?.id ?? 0, value, value.length, false);
}

describe("saving", () => {
  test("takes the lock at the first letter, counts down, and saves the whole", async () => {
    const { pad, server } = await opened({ saveMs: 30 });
    expect(pad.state()).toMatchObject({ state: "ready", isDirty: false, saveAt: null, lock: null });
    write(pad, "One");
    expect(pad.state().isDirty).toBe(true);
    await settled();
    expect(pad.state().lock?.mine).toBe(true);
    pad.edit(enter);
    write(pad, "Two");
    expect(server.saves).toEqual([]);
    await Bun.sleep(60);
    expect(server.saves.map(({ body }) => body)).toEqual(["- One\n- Two"]);
    expect(pad.state()).toMatchObject({ isDirty: false, saveAt: null, saveProblem: null });
    // The one lock was enough for all of it.
    expect(server.locks).toBe(1);
  });

  test("starts the countdown again at each change", async () => {
    const { pad, server } = await opened({ saveMs: 60 });
    write(pad, "a");
    await Bun.sleep(40);
    write(pad, "b");
    await Bun.sleep(40);
    expect(server.saves).toEqual([]);
    await Bun.sleep(80);
    expect(server.saves).toHaveLength(1);
  });

  test("has nothing to save once what was typed is taken back", async () => {
    const { pad } = await opened({ body: "- One" });
    write(pad, "!");
    pad.undo();
    expect(text(pad)).toBe("One");
    expect(pad.state()).toMatchObject({ isDirty: false, saveAt: null });
    pad.redo();
    expect(text(pad)).toBe("One!");
    expect(pad.state().isDirty).toBe(true);
  });

  test("keeps the text and says why when it fails, and tries again", async () => {
    const { pad, server } = await opened();
    write(pad, "One");
    server.fails = () => {
      throw new CallFailed("offline", "The Desk did not answer.");
    };
    await pad.save();
    expect(pad.state()).toMatchObject({
      isDirty: true,
      isSaving: false,
      saveAt: null,
      saveProblem: "The Desk did not answer.",
    });
    write(pad, "!");
    expect(pad.state().saveProblem).toBeNull();
    await pad.save();
    expect(server.body).toBe("- One!");
  });

  test("takes the lock again when nobody has it, with the same base", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, "!");
    await settled();
    server.holder = null;
    await pad.save();
    expect(server.body).toBe("- One!");
    expect(pad.state().reading).toBeNull();
  });

  test("saves what was typed while it saved", async () => {
    const { pad, server } = await opened();
    write(pad, "One");
    const first = pad.save();
    await Bun.sleep(0);
    write(pad, " more");
    await first;
    await pad.save();
    expect(server.body).toBe("- One more");
    expect(pad.state().isDirty).toBe(false);
  });

  test("knows its own save again when only the answer was lost", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, "!");
    await settled();
    server.write("- One!");
    await pad.save();
    expect(pad.state()).toMatchObject({ isDirty: false, reading: null, kept: [] });
  });

  test("does not send more than a pad can have", async () => {
    const { pad, server } = await opened();
    write(pad, "a".repeat(100_000));
    await pad.save();
    expect(pad.state().saveProblem).toContain("100,000");
    expect(server.saves).toEqual([]);
    pad.undo();
  });

  test("leaving saves and gives the lock up", async () => {
    const { pad, server } = await opened();
    write(pad, "One");
    await pad.leave();
    expect(server.body).toBe("- One");
    expect(server.holder).toBeNull();
  });

  test("a screen opened right after has what the one before saved", async () => {
    const { pad, server, storage } = await opened();
    write(pad, "One");
    const left = pad.leave();
    const next = await opened({ server, storage });
    await left;
    expect(text(next.pad)).toBe("One");
    expect(next.pad.state().kept).toEqual([]);
  });
});

describe("Discard", () => {
  test("goes back to what is saved, and what was typed can be restored until the next save", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, " and more");
    pad.discard();
    expect(text(pad)).toBe("One");
    expect(pad.state()).toMatchObject({ isDirty: false, saveAt: null });
    const [kept] = pad.state().kept;
    expect(kept).toMatchObject({ why: "discarded", body: "- One and more" });
    if (!kept) {
      throw new Error("Nothing was kept.");
    }
    expect(pad.canRestore(kept)).toBe(true);
    pad.restore(kept);
    expect(text(pad)).toBe("One and more");
    expect(pad.state().kept).toEqual([]);
    pad.discard();
    write(pad, "!");
    await pad.save();
    expect(server.body).toBe("- One!");
    expect(pad.state().kept).toEqual([]);
  });

  test("is there again after the page was loaded again", async () => {
    const { pad, server, storage } = await opened({ body: "- One" });
    write(pad, "!");
    pad.discard();
    const again = await opened({ server, storage });
    expect(again.pad.state().kept).toMatchObject([{ why: "discarded", body: "- One!" }]);
  });
});

describe("one device at a time", () => {
  test("a pad that another device edits can only be read, until it is free", async () => {
    const server = new FakeServer();
    server.holder = THERE;
    const { pad } = await opened({ body: "- One", server });
    expect(pad.state()).toMatchObject({ reading: "locked", lock: { name: "Safari on iPhone" } });
    expect(write(pad, "!")).toBe(false);
    server.write("- One\n- Two");
    await pad.load();
    expect(text(pad)).toBe("One/Two");
    server.holder = null;
    await pad.load();
    expect(pad.state().reading).toBeNull();
    expect(write(pad, "!")).toBe(true);
  });

  test("Edit here takes it, with what is saved by then", async () => {
    const server = new FakeServer();
    server.holder = THERE;
    const { pad } = await opened({ body: "- One", server });
    server.write("- One\n- Two");
    expect(await pad.take()).toBeNull();
    expect(server.holder).toBe(HERE);
    expect(pad.state().reading).toBeNull();
    expect(text(pad)).toBe("One/Two");
  });

  test("the one that lost it says so, shows what is saved, and keeps what was typed", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, " unsaved");
    await settled();
    server.holder = THERE;
    await pad.load();
    expect(pad.state()).toMatchObject({
      reading: "lost",
      isDirty: false,
      saveAt: null,
      lock: { name: "Safari on iPhone" },
      kept: [{ why: "lost", body: "- One unsaved" }],
    });
    expect(text(pad)).toBe("One");
    // It is theirs to copy, and is never put back.
    const [kept] = pad.state().kept;
    expect(kept && pad.canRestore(kept)).toBe(false);
    // It does not become a page to type in by itself.
    server.holder = null;
    await pad.load();
    expect(pad.state().reading).toBe("lost");
    await pad.take();
    expect(pad.state().reading).toBeNull();
    expect(pad.state().kept).toHaveLength(1);
  });

  test("a letter typed just as another took it is not lost", async () => {
    const { pad, server } = await opened({ body: "- One" });
    server.holder = THERE;
    write(pad, "!");
    await settled();
    expect(pad.state()).toMatchObject({ reading: "lost", kept: [{ body: "- One!" }] });
  });

  test("a save that another took the lock from writes nothing", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, "!");
    await settled();
    server.holder = THERE;
    await pad.save();
    expect(server.saves).toEqual([]);
    expect(pad.state()).toMatchObject({ reading: "lost", kept: [{ why: "lost", body: "- One!" }] });
  });

  test("a pad that changed underneath is shown as it is, with what was typed beside it", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, "!");
    await settled();
    server.write("- Other");
    await pad.save();
    expect(pad.state()).toMatchObject({
      reading: "stale",
      kept: [{ why: "lost", body: "- One!" }],
    });
    expect(text(pad)).toBe("Other");
    expect(server.body).toBe("- Other");
    expect(server.holder).toBeNull();
  });

  test("a save from elsewhere never changes what is being typed", async () => {
    const { pad, server } = await opened({ body: "- One" });
    write(pad, "!");
    await settled();
    server.write("- Other");
    await pad.load();
    expect(text(pad)).toBe("One!");
  });
});

const left = (body: string, base: string | null) => {
  const storage = new FakeStorage();
  const draft = { body, base, device: THERE, at: "2027-03-14T09:00:00Z" };
  new PadDrafts(storage).change(KEY, { draft });
  return storage;
};

describe("text that a closed page left", () => {
  test("is offered, and can be put back where nothing was saved since", async () => {
    const server = new FakeServer();
    server.write("- One");
    const { pad } = await opened({ server, storage: left("- One more", server.version) });
    const [kept] = pad.state().kept;
    expect(kept).toMatchObject({ why: "unsaved", body: "- One more" });
    if (kept) {
      pad.restore(kept);
    }
    expect(text(pad)).toBe("One more");
  });
  test("is not when it was saved after all, or while its tab is still there", async () => {
    const saved = await opened({ body: "- One", storage: left("- One", null) });
    expect(saved.pad.state().kept).toEqual([]);
    const server = new FakeServer();
    server.holder = THERE;
    const other = await opened({ server, storage: left("- One more", null) });
    expect(other.pad.state().kept).toEqual([]);
    expect(other.storage.items.size).toBe(1);
  });
  test("goes when its save arrives a moment later", async () => {
    const server = new FakeServer();
    const { pad } = await opened({ server, storage: left("- One", null) });
    expect(pad.state().kept).toHaveLength(1);
    server.write("- One");
    await pad.load();
    expect(pad.state().kept).toEqual([]);
  });
});

describe("checking a todo off in the list of them", () => {
  const todo = { key: KEY, line: 2, text: "Ask ^bot" };
  const check = (server: FakeServer) => checkOff(todo, server, async () => HERE);
  test("changes that line alone and gives the lock up", async () => {
    const server = new FakeServer();
    server.write("-   odd\n  - [ ] Ask ^bot\n-");
    expect(await check(server)).toBeNull();
    expect(server.body).toBe("-   odd\n  - [x] Ask ^bot\n-");
    expect(server.holder).toBeNull();
  });
  test("changes nothing while another device edits the pad, or when the line is another", async () => {
    const server = new FakeServer();
    server.write("- a\n- [ ] Ask ^bot");
    server.holder = THERE;
    expect(await check(server)).toContain("Safari on iPhone");
    expect(server.holder).toBe(THERE);
    server.holder = null;
    server.write("- [ ] Ask ^bot\n- a");
    expect(await check(server)).toContain("changed");
    expect(server.saves).toEqual([]);
    expect(server.holder).toBeNull();
  });
});
