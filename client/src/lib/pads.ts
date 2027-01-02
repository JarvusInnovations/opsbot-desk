import {
  LIMITS,
  type OpenedPad,
  type Pad,
  type PadLock,
  type PadSaved,
  type PadSent,
  type PadTodo,
} from "@opsbot-desk/server/api";
import { CallFailed, type NewPadEvent, type PadSave, type PadSending, api } from "./api.ts";
import { type Target, countOf, linesWords, moveTo, startOf, without } from "./arrange.ts";
import { type Choice, choose, saysAnything, topsOf } from "./choose.ts";
import {
  type Cursor,
  type Line,
  type Outline,
  additionsTo,
  keptLines,
  readLines,
  toggle,
  typed,
  withAdditions,
  withKnownLines,
  wordsOfLine,
  writeLines,
} from "./outline.ts";
import { type Kept, PadDrafts, tabName } from "./pad-draft.ts";

/*
 * A pad that is open on the page: its text, whether it is saved, and who may type in it. It knows of
 * no element, so a pad of either kind goes through here, and a test can drive it with a server of its
 * own. React reads it through `subscribe` and `state`.
 */

/** The countdown to a save, from the last change. */
export const SAVE_MS = 20_000;
/** How often the lock is renewed while the person types. It lasts 2 minutes. */
const RENEW_MS = 30_000;
/** Typing without a pause this long is one step to undo. */
const PAUSE_MS = 1000;
const MOST_STEPS = 500;

/** What a pad needs of the server. */
export interface PadServer {
  pad: (key: string, device: string) => Promise<OpenedPad>;
  savePad: (key: string, save: PadSave) => Promise<PadSaved>;
  lockPad: (key: string, device: string, take: boolean) => Promise<{ lock: PadLock }>;
  unlockPad: (key: string, device: string) => Promise<void>;
  sendPad: (key: string, sending: PadSending) => Promise<PadSent>;
}

export interface PadState {
  state: "loading" | "ready" | "failed";
  /** Why it could not be opened. */
  problem: string | null;
  pad: Pad | null;
  outline: Outline;
  /** Grows each time the cursor was put somewhere by more than the browser's own typing. */
  placed: number;
  /** Grows each time the line with the cursor is to have the focus, wherever that is. */
  called: number;
  lock: PadLock | null;
  /**
   * Why nothing can be typed. `locked`: another device edits it. `lost`: that one took it from this.
   * `stale`: it was changed while this was typed. Null: it can be typed in.
   */
  reading: "locked" | "lost" | "stale" | null;
  isDirty: boolean;
  /** When it is saved by itself. Null: nothing is counting. */
  saveAt: number | null;
  isSaving: boolean;
  /** Why the last save did not go through. */
  saveProblem: string | null;
  kept: Kept[];
  /** The lines that are selected. While they are, nothing can be typed. */
  choice: Choice | null;
  /** Where the selected lines go once the person says so. `isAlone`: it began at one line's menu. */
  moving: { to: Target; isAlone: boolean } | null;
  /** The lines that are deleted once the person says so. */
  deleting: readonly number[] | null;
  /** The lines that go once the person says where to. `key`: sent again, they are one message. */
  asked: { ids: readonly number[]; key: string } | null;
  /** What was just done. `lines`: how they are since, while it can be undone from there. */
  told: { words: string; lines: Line[] | null } | null;
}

/** Nothing is selected, and nothing is about to be done. */
const NONE = { choice: null, moving: null, deleting: null, asked: null } as const;

const wordsOf = (error: unknown) =>
  error instanceof CallFailed ? error.message : "Something went wrong on this page.";

/** What a tab asks about one pad goes one after the other, also from a screen that was just left. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const mine = (turns.get(key) ?? Promise.resolve()).then(work, work);
  turns.set(key, mine);
  void mine
    .catch(() => {})
    .then(() => {
      if (turns.get(key) === mine) {
        turns.delete(key);
      }
    });
  return mine;
}

export class OpenPad {
  readonly key: string;
  readonly #server: PadServer;
  readonly #device: () => Promise<string>;
  readonly #drafts: PadDrafts;
  readonly #saveMs: number;
  readonly #listeners = new Set<() => void>();
  #state: PadState = {
    state: "loading",
    problem: null,
    pad: null,
    outline: { lines: [], cursor: null },
    placed: 0,
    called: 0,
    lock: null,
    reading: null,
    isDirty: false,
    saveAt: null,
    isSaving: false,
    saveProblem: null,
    kept: [],
    ...NONE,
    told: null,
  };
  /** Of an event's pad: its event, which the first save has to name. */
  #event: NewPadEvent | null = null;
  /** The text the server has, as it is and as lines, and its version. */
  #saved = "";
  #savedLines: Line[] = [];
  #base: string | null = null;
  /** Whether this tab has the lock, as far as it knows, and when it last said that it types. */
  #isHeld = false;
  #renewedAt = 0;
  /** It asked for the lock, and has no answer yet. */
  #isAsking = false;
  #renewing: ReturnType<typeof setTimeout> | undefined;
  #counting: ReturnType<typeof setTimeout> | undefined;
  /** Counts what this tab changed at the server, so an answer from before it is known to be old. */
  #changes = 0;
  #asked = 0;
  #saving: Promise<void> | null = null;
  #past: Outline[] = [];
  #future: Outline[] = [];
  /** The line that is being typed in, and when its last letter came. */
  #typing: { line: number; at: number } | null = null;

  constructor(
    key: string,
    {
      server = api,
      device = tabName,
      drafts = new PadDrafts(),
      saveMs = SAVE_MS,
    }: {
      server?: PadServer;
      device?: () => Promise<string>;
      drafts?: PadDrafts;
      saveMs?: number;
    } = {},
  ) {
    this.key = key;
    this.#server = server;
    this.#device = device;
    this.#drafts = drafts;
    this.#saveMs = saveMs;
  }

  state = (): PadState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Which event it is for, as the page last saw it. */
  isFor(event: NewPadEvent): void {
    this.#event = event;
  }

  #set(change: Partial<PadState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) {
      listener();
    }
  }

  // ------------------------------------------------------------------ what the server has

  /** Asks how the pad stands. Also when the feed says that it was saved, or its lock changed. */
  async load(): Promise<void> {
    this.#asked += 1;
    const asked = this.#asked;
    const before = this.#changes;
    const device = await this.#device();
    let opened: OpenedPad;
    try {
      opened = await inTurn(this.key, () => this.#server.pad(this.key, device));
    } catch (error) {
      // Once it is open, the feed asks again when it is back.
      if (this.#state.state !== "ready") {
        this.#set({ state: "failed", problem: wordsOf(error) });
      }
      return;
    }
    if (asked !== this.#asked) {
      return;
    }
    if (before !== this.#changes) {
      await this.load();
      return;
    }
    this.#stands(opened, device);
  }

  #stands({ pad, lock }: OpenedPad, device: string): void {
    const isFirst = this.#state.state !== "ready";
    if (lock && !lock.mine) {
      if (!this.#state.reading && (this.#isHeld || this.#state.isDirty)) {
        this.#lose("lost", lock);
      } else if (!this.#state.reading) {
        this.#set({ reading: "locked", ...NONE });
      }
    } else if (this.#state.reading === "locked") {
      this.#set({ reading: null });
    }
    // That nobody has it may be from before this tab asked for it, which is then still to be sent.
    this.#isHeld = lock ? lock.mine : this.#isAsking;
    this.#set({ lock });
    if (isFirst || this.#state.reading || !(this.#state.isDirty || this.#state.isSaving)) {
      this.#adopt(pad);
    } else if (!this.#state.isSaving && pad.version !== this.#base) {
      // Any other change is found out by the save, which is then refused.
      this.#takeIn(pad);
    } else if (!this.#state.isSaving) {
      // Its text is as it was. What else there is of it, such as its event's day, may not be.
      this.#set({ pad });
    }
    if (isFirst) {
      this.#find(pad, lock, device);
      this.#set({ state: "ready", problem: null });
    }
  }

  /** Shows what is saved. Lines that are the same stay the lines they were. */
  #adopt(pad: Pad): void {
    const { kept, state, reading } = this.#state;
    const arrived = kept.filter(({ why, body }) => why === "unsaved" && body === pad.body);
    if (arrived.length > 0) {
      this.#keep(kept.filter((one) => !arrived.includes(one)));
    }
    if (state === "ready" && !reading && this.#takeIn(pad)) {
      return;
    }
    this.#base = pad.version;
    this.#saved = pad.body;
    if (state !== "ready" || writeLines(this.#state.outline.lines) !== pad.body) {
      this.#forget();
      this.#set(this.#shown(pad.body));
    }
    this.#savedLines = this.#state.outline.lines;
    this.#set({ pad, isDirty: false });
  }

  /**
   * Takes in what the server put into the pad by itself, when nothing else of it changed. What is typed
   * stays, and undo does not take it out again. Returns whether it was so.
   */
  #takeIn(pad: Pad, known: Line[] = this.#savedLines): boolean {
    const added = additionsTo(known, pad.body);
    if (!added) {
      return false;
    }
    const put = (outline: Outline) => withAdditions(outline, added);
    this.#past = this.#past.map(put);
    this.#future = this.#future.map(put);
    this.#savedLines = put({ lines: known, cursor: null }).lines;
    this.#saved = pad.body;
    this.#base = pad.version;
    const { outline: before, placed } = this.#state;
    const outline = put(before);
    const body = writeLines(outline.lines);
    const isDirty = body !== pad.body;
    const isMoved = outline.cursor?.line !== before.cursor?.line;
    this.#set({ pad, outline, isDirty, placed: isMoved ? placed + 1 : placed });
    void this.#draft(isDirty ? body : null);
    return true;
  }

  /** What is saved, with the lines it was typed as. */
  #shownSaved(): Pick<PadState, "outline" | "placed"> {
    const { outline, placed } = this.#state;
    const lines = this.#savedLines;
    return { outline: { lines, cursor: placeIn(lines, outline) }, placed: placed + 1 };
  }

  /** A body as the outline, with the cursor in the line that has the place of the one before. */
  #shown(body: string): Pick<PadState, "outline" | "placed"> {
    const { outline, placed } = this.#state;
    const lines = withKnownLines(outline.lines, readLines(body));
    return { outline: { lines, cursor: placeIn(lines, outline) }, placed: placed + 1 };
  }

  /** Text that a page left behind when it was closed. */
  #find(pad: Pad, lock: PadLock | null, device: string): void {
    const { draft, kept } = this.#drafts.read(this.key);
    this.#set({ kept });
    // The tab that types it is still there.
    if (!draft || (lock && !lock.mine && lock.device === draft.device && draft.device !== device)) {
      return;
    }
    if (draft.body !== pad.body) {
      this.#keep([...kept, this.#toKeep(draft.body, draft.base, "unsaved")]);
    }
    this.#drafts.change(this.key, { draft: null });
  }

  // ------------------------------------------------------------------------------ typing

  /** A key, or a tap that changes the text. Returns whether it did. */
  edit(change: (outline: Outline) => Outline | null, isTyping = false): boolean {
    const { outline, state, reading, placed } = this.#state;
    if (state !== "ready" || reading) {
      return false;
    }
    const next = change(outline);
    if (!next || next === outline) {
      return false;
    }
    if (next.lines !== outline.lines) {
      this.#remember(outline, isTyping ? next.cursor : null);
    }
    this.#set({ outline: next, ...(isTyping ? {} : { placed: placed + 1 }) });
    if (next.lines !== outline.lines) {
      this.#touched();
    }
    return true;
  }

  /** Where the cursor is, as the browser moved it. */
  put(cursor: Cursor | null): void {
    const { outline } = this.#state;
    const known = outline.cursor;
    if (known?.line !== cursor?.line || known?.from !== cursor?.from || known?.to !== cursor?.to) {
      this.#set({ outline: { ...outline, cursor } });
    }
  }

  /** Puts the cursor in a line, and the focus with it. */
  goTo(cursor: Cursor | null = this.#state.outline.cursor): void {
    const { outline, called } = this.#state;
    const last = outline.lines.at(-1);
    const end = last && { line: last.id, from: last.text.length, to: last.text.length };
    this.#set({ outline: { ...outline, cursor: cursor ?? end ?? null }, called: called + 1 });
  }

  /** What a line's text became, whatever put it there. */
  type(id: number, value: string, caret: number, isComposing: boolean): boolean {
    const next = typed(this.#state.outline, id, value, caret, isComposing);
    const isPlain = next.lines.find((line) => line.id === id)?.text === value;
    return this.edit(() => next, isPlain);
  }

  #remember(outline: Outline, typing: Cursor | null): void {
    const now = Date.now();
    const last = this.#typing;
    const isSameRun = typing && last?.line === typing.line && now - last.at < PAUSE_MS;
    if (!isSameRun) {
      this.#past.push(outline);
      this.#past.splice(0, this.#past.length - MOST_STEPS);
    }
    this.#typing = typing && { line: typing.line, at: now };
    this.#future = [];
  }

  #forget(): void {
    this.#past = [];
    this.#future = [];
    this.#typing = null;
  }

  undo(): void {
    this.#step(this.#past, this.#future);
  }

  redo(): void {
    this.#step(this.#future, this.#past);
  }

  #step(from: Outline[], to: Outline[]): void {
    const { outline, state, reading, placed } = this.#state;
    const next = state === "ready" && !reading ? from.pop() : undefined;
    if (next) {
      to.push(outline);
      this.#typing = null;
      const cursor = next.cursor ?? placeIn(next.lines, outline);
      this.#set({ outline: { ...next, cursor }, placed: placed + 1 });
      this.#touched();
    }
  }

  /** After each change: the lock, the countdown, and the copy on the device. */
  #touched(): void {
    clearTimeout(this.#counting);
    const body = writeLines(this.#state.outline.lines);
    const isDirty = body !== this.#saved;
    this.#set({
      isDirty,
      saveAt: isDirty ? Date.now() + this.#saveMs : null,
      saveProblem: null,
    });
    if (isDirty) {
      this.#counting = setTimeout(() => void this.save(), this.#saveMs);
    }
    void this.#draft(isDirty ? body : null);
    this.#hold();
  }

  async #draft(body: string | null): Promise<void> {
    const device = await this.#device();
    if (body === null) {
      this.#drafts.change(this.key, { draft: null });
    } else if (this.#state.isDirty) {
      const at = new Date().toISOString();
      this.#drafts.change(this.key, { draft: { body, base: this.#base, device, at } });
    }
  }

  // ---------------------------------------------------------------------------- the lock

  /** Takes the lock at the first change, and renews it now and then while more come. */
  #hold(): void {
    const wait = this.#isHeld ? this.#renewedAt + RENEW_MS - Date.now() : 0;
    if (wait > 0) {
      this.#renewing ??= setTimeout(() => {
        this.#renewing = undefined;
        void this.#renew();
      }, wait);
      return;
    }
    void this.#renew();
  }

  async #renew(): Promise<void> {
    // Until the answer is here, more letters do not ask again.
    this.#isHeld = true;
    this.#isAsking = true;
    this.#renewedAt = Date.now();
    const device = await this.#device();
    try {
      await inTurn(this.key, async () => {
        if (this.#isHeld && !this.#state.reading) {
          await this.#lock(device, false);
        }
      });
    } catch (error) {
      this.#isHeld = false;
      if (error instanceof CallFailed && error.code === "locked") {
        this.#lose("lost", error.said?.lock ?? null);
        void this.load();
      }
      // Anything else: a save asks for it once more.
    } finally {
      this.#isAsking = false;
    }
  }

  async #lock(device: string, take: boolean): Promise<void> {
    const { lock } = await this.#server.lockPad(this.key, device, take);
    this.#changes += 1;
    this.#isHeld = true;
    this.#renewedAt = Date.now();
    this.#set({ lock });
  }

  /** Edit here: takes the pad from the device that has it. Returns what went wrong, in words. */
  async take(): Promise<string | null> {
    const device = await this.#device();
    try {
      await inTurn(this.key, async () => {
        await this.#lock(device, true);
        const { pad } = await this.#server.pad(this.key, device);
        this.#adopt(pad);
      });
    } catch (error) {
      return wordsOf(error);
    }
    this.#set({ reading: null });
    this.goTo();
    return null;
  }

  /** Shows what is saved, and nothing can be typed. What was typed is kept beside it. */
  #lose(reading: "lost" | "stale", lock: PadLock | null): void {
    clearTimeout(this.#counting);
    clearTimeout(this.#renewing);
    this.#renewing = undefined;
    this.#isHeld = false;
    const { isDirty, outline, kept } = this.#state;
    if (isDirty) {
      this.#keep([...kept, this.#toKeep(writeLines(outline.lines), this.#base, "lost")]);
      this.#drafts.change(this.key, { draft: null });
    }
    this.#forget();
    this.#set({
      reading,
      lock,
      isDirty: false,
      saveAt: null,
      saveProblem: null,
      ...NONE,
      ...this.#shownSaved(),
    });
  }

  // ------------------------------------------------------------------------------ saving

  /** Saves what is typed by now. Resolves when that is saved, or cannot be. */
  save(): Promise<void> {
    if (this.#saving) {
      return this.#saving.then(() =>
        this.#state.isDirty && !this.#state.saveProblem ? this.save() : undefined,
      );
    }
    this.#saving = this.#saveAll().finally(() => {
      this.#saving = null;
    });
    return this.#saving;
  }

  async #saveAll(): Promise<void> {
    clearTimeout(this.#counting);
    const device = await this.#device();
    if (!this.#state.isDirty || this.#state.reading) {
      return;
    }
    const { lines } = this.#state.outline;
    const body = writeLines(lines);
    if (body.length > LIMITS.pad) {
      const most = LIMITS.pad.toLocaleString("en-US");
      this.#set({ saveAt: null, saveProblem: `A pad can have ${most} characters at most.` });
      return;
    }
    this.#set({ isSaving: true, saveAt: null, saveProblem: null });
    try {
      const saved = await inTurn(this.key, () => this.#put(body, device));
      this.#changes += 1;
      this.#saved = body;
      this.#savedLines = lines;
      this.#base = saved.version;
      const { pad, kept } = this.#state;
      const now = pad && { ...pad, ...saved, body: saved.body ?? body };
      if (now) {
        this.#takeIn(now);
      }
      if (kept.some(({ why }) => why === "discarded")) {
        this.#keep(kept.filter(({ why }) => why !== "discarded"));
      }
      // What came while it was on its way has a countdown of its own.
      this.#set({ isSaving: false });
    } catch (error) {
      await this.#notSaved(error, lines, device);
    }
  }

  #put(body: string, device: string): Promise<PadSaved> {
    return this.#withLock(device, () => {
      const base = this.#base;
      const event = base === null ? this.#event : null;
      return this.#server.savePad(this.key, { body, base, device, ...(event ? { event } : {}) });
    });
  }

  async #withLock<T>(device: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      // After a while of quiet, or when the server was started again, nobody has the lock.
      if (error instanceof CallFailed && error.code === "lock_lost" && !error.said?.lock) {
        await this.#lock(device, false);
        return work();
      }
      throw error;
    }
  }

  async #notSaved(error: unknown, lines: Line[], device: string): Promise<void> {
    const code = error instanceof CallFailed ? error.code : "";
    this.#set({ isSaving: false });
    if (code === "lock_lost" || code === "locked") {
      this.#lose("lost", (error as CallFailed).said?.lock ?? null);
      await this.load();
      return;
    }
    if (code === "stale_version") {
      const now = await this.#server.pad(this.key, device).catch(() => null);
      // It was this very save, and only its answer was lost.
      if (now && this.#takeIn(now.pad, lines)) {
        return;
      }
      if (now && this.#takeIn(now.pad)) {
        await this.#saveAll();
        return;
      }
      this.#lose("stale", null);
      await this.#server.unlockPad(this.key, device).catch(() => {});
      this.#changes += 1;
      await this.load();
      return;
    }
    // A change since then has begun a countdown, which tries again.
    this.#set({ saveProblem: wordsOf(error) });
  }

  // --------------------------------------------------------------------- selecting lines

  /** Selecting lines, or going on with it. Null: it is over. */
  choose(next: ((lines: Line[], now: Choice) => Choice) | number | null): void {
    const { state, reading, choice, outline } = this.#state;
    if (next === null) {
      this.#set({ choice: null, moving: null, deleting: null });
    } else if (state === "ready" && !reading) {
      const now = typeof next === "number" ? choose(next) : choice && next(outline.lines, choice);
      this.#set({ choice: now });
    }
  }

  /** Says what was just done. `canUndo`: it was the last change to the text. */
  tell(words: string, canUndo = false): void {
    this.#set({ told: { words, lines: canUndo ? this.#state.outline.lines : null } });
  }

  /** It was there long enough. What was said since stays. */
  untell(told: PadState["told"]): void {
    if (this.#state.told === told) {
      this.#set({ told: null });
    }
  }

  /** Shows where the selected lines, or the one of a menu, would go. */
  startMove(alone?: number): void {
    const { outline, reading } = this.#state;
    if (alone !== undefined) {
      this.choose(alone);
    }
    const { choice } = this.#state;
    if (choice && !reading && choice.ids.length > 0) {
      const to = startOf(outline.lines, choice.ids);
      this.#set({ moving: { to, isAlone: alone !== undefined } });
    }
  }

  /** Another place for them. Nothing moves yet. */
  aim(to: Target): void {
    const { moving } = this.#state;
    if (moving && (moving.to.after !== to.after || moving.to.depth !== to.depth)) {
      this.#set({ moving: { ...moving, to } });
    }
  }

  /** Moves them there, or leaves all as it is. They stay selected, but for one from its menu. */
  endMove(isMoved: boolean): void {
    const { moving, choice, outline } = this.#state;
    if (!moving || !choice) {
      return;
    }
    const { ids } = choice;
    this.#set({ moving: null, choice: isMoved && moving.isAlone ? null : choice });
    if (isMoved && this.edit((now) => moveTo(now, ids, moving.to))) {
      this.tell(`Moved ${linesWords(countOf(outline.lines, ids))}`, true);
    }
  }

  /** Deletes one line at once, and asks before it deletes more. Returns whether it is done. */
  remove(ids: readonly number[]): boolean {
    if (!this.#state.reading && countOf(this.#state.outline.lines, ids) > 1) {
      this.#set({ deleting: ids });
      return false;
    }
    return this.#remove(ids);
  }

  /** The answer to that. */
  endRemove(isRemoved: boolean): void {
    const { deleting } = this.#state;
    this.#set({ deleting: null });
    if (isRemoved && deleting) {
      this.#remove(deleting);
    }
  }

  #remove(ids: readonly number[]): boolean {
    const count = countOf(this.#state.outline.lines, ids);
    const isDone = this.edit((now) => without(now, ids));
    if (isDone) {
      this.choose(null);
      this.tell(`Deleted ${linesWords(count)}`, true);
    }
    return isDone;
  }

  // ------------------------------------------------------------------- sending to the bot

  /** The lines that would go now: those given, those that are selected, or the one with the cursor. */
  toSend(given?: readonly number[]): readonly number[] {
    const { choice, outline } = this.#state;
    const at = outline.cursor?.line ?? outline.lines[0]?.id;
    const ids = topsOf(outline.lines, given ?? choice?.ids ?? (at === undefined ? [] : [at]));
    return saysAnything(outline.lines, ids) ? ids : [];
  }

  /** Asks where to. Returns false when there is nothing in the lines. */
  ask(given?: readonly number[]): boolean {
    const ids = this.toSend(given);
    if (this.#state.reading || ids.length === 0) {
      return false;
    }
    this.#set({ asked: { ids, key: crypto.randomUUID() } });
    return true;
  }

  /** The sheet was closed. One that was asked for since stays. */
  unask(key: string): void {
    if (this.#state.asked?.key === key) {
      this.#set({ asked: null });
    }
  }

  /** Sends what was asked about: to a chat, or to a new one. It is saved first. */
  async send(thread: string | null): Promise<{ thread: string } | { problem: string } | null> {
    await this.save();
    const { asked, isDirty, saveProblem } = this.#state;
    // It was taken over meanwhile, which the page says by itself.
    if (!asked) {
      return null;
    }
    if (isDirty) {
      return {
        problem: `Nothing was sent, because the pad is not saved. ${saveProblem ?? ""}`.trim(),
      };
    }
    const sending = this.#sendAll(asked, thread);
    // A save in between would be without the marks.
    this.#saving = sending
      .then(() => {})
      .finally(() => {
        this.#saving = null;
      });
    return sending;
  }

  async #sendAll(
    { ids, key }: NonNullable<PadState["asked"]>,
    thread: string | null,
  ): Promise<{ thread: string } | { problem: string } | null> {
    const device = await this.#device();
    const numbers = keptLines(this.#state.outline.lines).flatMap(({ id }, i) =>
      ids.includes(id) ? [i + 1] : [],
    );
    this.#set({ isSaving: true });
    try {
      const { message, pad } = await inTurn(this.key, () =>
        this.#withLock(device, () =>
          this.#server.sendPad(this.key, {
            lines: numbers,
            version: this.#base ?? "",
            device,
            thread,
            key,
          }),
        ),
      );
      this.#changes += 1;
      this.#set({ isSaving: false, ...NONE });
      if (!this.#takeIn(pad) && !this.#state.isDirty) {
        this.#adopt(pad);
      }
      return { thread: message.thread };
    } catch (error) {
      this.#set({ isSaving: false });
      const code = error instanceof CallFailed ? error.code : "";
      if (code === "lock_lost" || code === "locked") {
        this.#lose("lost", (error as CallFailed).said?.lock ?? null);
        await this.load();
        return null;
      }
      if (code === "stale_version") {
        await this.load();
      }
      return { problem: wordsOf(error) };
    }
  }

  /** Back to what is saved. What was typed is kept, to be restored or copied. */
  discard(): void {
    const { isDirty, outline, kept, reading } = this.#state;
    if (!isDirty || reading) {
      return;
    }
    clearTimeout(this.#counting);
    const body = writeLines(outline.lines);
    this.#keep([
      ...kept.filter(({ why }) => why !== "discarded"),
      this.#toKeep(body, this.#base, "discarded"),
    ]);
    this.#remember(outline, null);
    this.#set({ isDirty: false, saveAt: null, saveProblem: null, ...this.#shownSaved() });
    this.#drafts.change(this.key, { draft: null });
  }

  // ------------------------------------------------------------- text that is in no pad

  #toKeep(body: string, base: string | null, why: Kept["why"]): Kept {
    return { id: crypto.randomUUID(), body, base, why, at: new Date().toISOString() };
  }

  #keep(kept: Kept[]): void {
    this.#drafts.change(this.key, { kept });
    this.#set({ kept });
  }

  /** Whether it can take the place of the text: nothing was saved since it was typed. */
  canRestore = ({ why, base }: Kept): boolean =>
    why !== "lost" && !this.#state.reading && base === this.#base;

  restore(one: Kept): void {
    if (this.canRestore(one) && this.edit((outline) => restored(outline, one.body))) {
      this.drop(one.id);
    }
  }

  drop(id: string): void {
    this.#keep(this.#state.kept.filter((one) => one.id !== id));
  }

  // ------------------------------------------------------------------------------ leaving

  /** Gives the lock up. */
  async release(): Promise<void> {
    clearTimeout(this.#renewing);
    this.#renewing = undefined;
    const device = await this.#device();
    await inTurn(this.key, async () => {
      if (this.#isHeld || this.#state.lock?.mine) {
        this.#isHeld = false;
        this.#changes += 1;
        await this.#server.unlockPad(this.key, device);
        this.#set({ lock: null });
      }
    }).catch(() => {
      // It ends by itself.
    });
  }

  /** The page is hidden, closed, or shows something else: saves, and lets another device type. */
  async leave(): Promise<void> {
    await this.save();
    await this.release();
  }
}

/** A line of the same number, for a cursor whose line is no longer there. */
function placeIn(lines: Outline["lines"], { lines: before, cursor }: Outline): Cursor | null {
  if (!cursor) {
    return null;
  }
  const at = before.findIndex(({ id }) => id === cursor.line);
  const line =
    lines.find(({ id }) => id === cursor.line) ??
    lines[Math.min(Math.max(at, 0), lines.length - 1)];
  if (!line) {
    return null;
  }
  const end = line.text.length;
  return { line: line.id, from: Math.min(cursor.from, end), to: Math.min(cursor.to, end) };
}

function restored(outline: Outline, body: string): Outline {
  const lines = withKnownLines(outline.lines, readLines(body));
  const cursor = placeIn(lines, outline);
  const end = lines.find(({ id }) => id === cursor?.line)?.text.length ?? 0;
  return { lines, cursor: cursor && { ...cursor, from: end, to: end } };
}

/** Checks a todo off in its pad, through the lock and the version. Returns what went wrong, in words. */
export async function checkOff(
  { key, line, text }: Pick<PadTodo, "key" | "line" | "text">,
  server: PadServer = api,
  device: () => Promise<string> = tabName,
): Promise<string | null> {
  const name = await device();
  return inTurn(key, async () => {
    try {
      await server.lockPad(key, name, false);
    } catch (error) {
      const by = error instanceof CallFailed && error.said?.lock?.name;
      return by ? `This pad is being edited on ${by}. Nothing was changed.` : wordsOf(error);
    }
    try {
      const { pad } = await server.pad(key, name);
      const lines = readLines(pad.body);
      const todo = lines[line - 1];
      if (todo?.kind !== "open" || wordsOfLine(todo) !== text) {
        return "This line has changed since. Nothing was checked off.";
      }
      const next = toggle({ lines, cursor: null }, todo.id);
      await server.savePad(key, { body: writeLines(next.lines), base: pad.version, device: name });
      return null;
    } catch (error) {
      return wordsOf(error);
    } finally {
      // It would end by itself.
      await server.unlockPad(key, name).catch(() => {});
    }
  });
}
