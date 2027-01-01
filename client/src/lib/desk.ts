import type {
  Attachment,
  Me,
  Message,
  MessagePage,
  Stage,
  ThreadList,
} from "@opsbot-desk/server/api";
import { CallFailed, api, upload } from "./api.ts";
import { type LiveChange, followLive } from "./live.ts";

/** A file in a box, from the moment it is picked. */
export interface DraftFile {
  key: string;
  name: string;
  image: boolean;
  /** What to show for an image: the local file, or the one already on the Desk. */
  preview: string | null;
  state: "sending" | "ready" | "failed";
  id: string | null;
  problem: string | null;
}

/** What is typed and attached in one box, and not sent yet. */
export interface Draft {
  text: string;
  files: DraftFile[];
  /** The person's own stopped message this one will take the place of. */
  replaces: string | null;
  /** Set while it is being sent, and kept after a failure so trying again cannot send it twice. */
  key: string | null;
  sending: boolean;
  problem: string | null;
}

export interface OpenThread {
  id: string;
  state: "loading" | "ready" | "missing" | "failed";
  messages: Message[];
  earlier: string | null;
}

export interface DeskState {
  me: Me | null;
  list: ThreadList | null;
  thread: OpenThread | null;
  drafts: Record<string, Draft>;
  /** False while live updates are not arriving. */
  connected: boolean;
  /** Why the Desk cannot be shown at all. */
  refused: string | null;
}

export const NEW_CHAT = "new";
const PAGE = 50;
export const MOST_THREADS = 200;

export const EMPTY_DRAFT: Draft = {
  text: "",
  files: [],
  replaces: null,
  key: null,
  sending: false,
  problem: null,
};

const wordsOf = (error: unknown) =>
  error instanceof CallFailed ? error.message : "Something went wrong on this page.";

const STAGES: Stage[] = ["sent", "delivered", "waiting", "reading"];

/** Whether a copy of a message is from before the one already shown. */
export function isOlder(message: Message, known: Message): boolean {
  if (known.stage && message.stage) {
    return STAGES.indexOf(message.stage.name) < STAGES.indexOf(known.stage.name);
  }
  return Boolean(
    known.run &&
    message.run &&
    (known.run.steps.length > message.run.steps.length ||
      (known.run.state !== "live" && message.run.state === "live")),
  );
}

/** Puts a message where it belongs: in place of its older self, or at the end. */
export function withMessage(messages: Message[], message: Message): Message[] {
  const at = messages.findIndex((other) => other.id === message.id);
  return at < 0 ? [...messages, message] : messages.with(at, message);
}

/**
 * The page's copy of the Desk. It holds what is on screen, asks the server for it, and asks again
 * when a live event says something changed. React reads it through `subscribe` and `state`.
 */
export class Desk {
  #state: DeskState = {
    me: null,
    list: null,
    thread: null,
    drafts: {},
    connected: true,
    refused: null,
  };
  readonly #listeners = new Set<() => void>();
  #limit = PAGE;
  /** Counts what changed in any thread, so a page asked for before a change is known to be old. */
  #changes = 0;
  /** Counts the questions about the Desk itself, so an answer overtaken by a later one is dropped. */
  #asked = 0;
  /** Counts the questions for the list, and which of them is shown, so an older answer never replaces a newer. */
  #listAsked = 0;
  #listShown = 0;

  state = (): DeskState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(change: Partial<DeskState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) {
      listener();
    }
  }

  /** Loads the Desk and follows it. Returns the way to stop. */
  start(): () => void {
    void this.#reload();
    return followLive({
      onChange: (change) => this.#changed(change),
      onState: (connected) => {
        if (connected !== this.#state.connected) {
          this.#set({ connected });
        }
      },
      // The feed only says no. A plain call says why, in words that can be shown.
      onDenied: () => void this.#loadMe(),
    });
  }

  async #reload(): Promise<void> {
    await Promise.all([this.#loadMe(), this.#loadList()]);
    const { thread } = this.#state;
    if (thread) {
      await this.#loadThread(thread.id);
    }
  }

  async #loadMe(): Promise<void> {
    this.#asked += 1;
    const asked = this.#asked;
    try {
      const me = await api.me();
      if (asked === this.#asked) {
        this.#set({ me, refused: null });
      }
    } catch (error) {
      if (error instanceof CallFailed && (error.status === 401 || error.status === 403)) {
        this.#set({ refused: error.message });
      }
    }
  }

  async #loadList(): Promise<void> {
    this.#listAsked += 1;
    const asked = this.#listAsked;
    try {
      const list = await api.threads(this.#limit);
      if (asked < this.#listShown) {
        return;
      }
      this.#listShown = asked;
      this.#set({ list });
      this.#readOpenThread();
    } catch {
      // The connection state already says so, and the stream reloads the list when it is back.
    }
  }

  #changed(change: LiveChange): void {
    this.#changes += 1;
    if (change.all) {
      void this.#reload();
      return;
    }
    const { thread } = this.#state;
    const messages = new Set<string>();
    let list = false;
    for (const { type, subjects } of change.notices) {
      if (type === "store.checked" || type === "presence.changed") {
        void this.#loadMe();
        continue;
      }
      list = true;
      if (subjects.message && subjects.thread === thread?.id) {
        messages.add(subjects.message);
      }
    }
    if (list) {
      void this.#loadList();
    }
    if (thread?.state === "ready") {
      for (const message of messages) {
        void this.#refresh(thread.id, message);
      }
    }
  }

  async #refresh(thread: string, id: string): Promise<void> {
    try {
      this.#put(await api.message(thread, id));
    } catch {
      // The next change or reload brings it.
    }
  }

  #put(message: Message): void {
    const { thread } = this.#state;
    if (thread?.id === message.thread) {
      const known = thread.messages.find((other) => other.id === message.id);
      // Two fetches of one message can come back in the wrong order. It only moves forward.
      if (!known || !isOlder(message, known)) {
        this.#set({ thread: { ...thread, messages: withMessage(thread.messages, message) } });
      }
    }
    this.#readOpenThread();
  }

  // --------------------------------------------------------------------- threads

  showMore(): void {
    this.#limit = Math.min(this.#limit + PAGE, MOST_THREADS);
    void this.#loadList();
  }

  open(id: string): void {
    if (this.#state.thread?.id !== id) {
      this.#set({ thread: { id, state: "loading", messages: [], earlier: null } });
    }
    void this.#loadThread(id);
  }

  leave(): void {
    this.#set({ thread: null });
  }

  async #loadThread(id: string): Promise<void> {
    const before = this.#changes;
    try {
      this.#showPage(id, await api.messages(id));
      // Something changed while the page was on its way, so it may be missing from it.
      if (this.#changes !== before && this.#state.thread?.id === id) {
        await this.#loadThread(id);
      }
    } catch (error) {
      if (this.#state.thread?.id !== id) {
        return;
      }
      if (error instanceof CallFailed && (error.status === 404 || error.status === 400)) {
        this.#set({ thread: { id, state: "missing", messages: [], earlier: null } });
      } else if (this.#state.thread.state === "loading") {
        this.#set({ thread: { id, state: "failed", messages: [], earlier: null } });
      }
    }
  }

  #showPage(id: string, page: MessagePage): void {
    if (this.#state.thread?.id === id) {
      this.#set({ thread: { id, state: "ready", ...page } });
      this.#readOpenThread();
    }
  }

  /** Loads earlier messages, as far back as one that is looked for. */
  async loadEarlier(until?: string): Promise<void> {
    const open = this.#state.thread;
    if (!open?.earlier) {
      return;
    }
    const page = await api.messages(open.id, open.earlier).catch(() => null);
    const now = this.#state.thread;
    if (!page || now?.id !== open.id || now.earlier !== open.earlier) {
      return;
    }
    this.#set({
      thread: { ...now, messages: [...page.messages, ...now.messages], earlier: page.earlier },
    });
    if (until && !page.messages.some((message) => message.id === until)) {
      await this.loadEarlier(until);
    }
  }

  /** Marks the open thread read, when it is on screen and there is something to mark. */
  readonly #readOpenThread = (): void => {
    const { thread, list } = this.#state;
    if (thread?.state !== "ready" || document.visibilityState !== "visible") {
      return;
    }
    const landed = Math.max(0, ...thread.messages.map((message) => message.landed ?? 0));
    const row = list?.threads.find((other) => other.id === thread.id);
    if (row?.unread) {
      void api.read(thread.id, landed).catch(() => {});
    }
  };

  lookedAt = (): void => this.#readOpenThread();

  // ---------------------------------------------------------------------- drafts

  draft(box: string): Draft {
    return this.#state.drafts[box] ?? EMPTY_DRAFT;
  }

  #edit(box: string, change: Partial<Draft>): void {
    this.#set({
      drafts: { ...this.#state.drafts, [box]: { ...this.draft(box), ...change } },
    });
  }

  type(box: string, text: string): void {
    // Different words are a different message, so an earlier attempt no longer counts as this one.
    this.#edit(box, { text, key: null, problem: null });
  }

  attach(box: string, files: Iterable<File>): void {
    const max = this.#state.me?.max_attachment_bytes ?? Number.POSITIVE_INFINITY;
    for (const file of files) {
      const key = crypto.randomUUID();
      const image = file.type.startsWith("image/") && !/hei[cf]/u.test(file.type);
      const tooBig = file.size > max;
      this.#edit(box, {
        key: null,
        problem: null,
        files: [
          ...this.draft(box).files,
          {
            key,
            name: file.name,
            image,
            preview: image ? URL.createObjectURL(file) : null,
            state: tooBig ? "failed" : "sending",
            id: null,
            problem: tooBig ? `Over ${Math.floor(max / 1024 / 1024)} MB.` : null,
          },
        ],
      });
      if (!tooBig) {
        void this.#upload(box, key, file);
      }
    }
  }

  async #upload(box: string, key: string, file: File): Promise<void> {
    let done: Partial<DraftFile>;
    try {
      const sent = await upload(file);
      done = { state: "ready", id: sent.id, name: sent.name };
    } catch (error) {
      done = { state: "failed", problem: wordsOf(error) };
    }
    this.#edit(box, {
      files: this.draft(box).files.map((other) =>
        other.key === key ? Object.assign({}, other, done) : other,
      ),
    });
  }

  detach(box: string, key: string): void {
    const { files } = this.draft(box);
    const gone = files.find((file) => file.key === key);
    if (gone?.preview?.startsWith("blob:")) {
      URL.revokeObjectURL(gone.preview);
    }
    this.#edit(box, { key: null, files: files.filter((file) => file.key !== key) });
  }

  /** Puts a stopped message back in the box, to be changed and sent in its own place. */
  fix(message: Message): void {
    this.#edit(message.thread, {
      ...EMPTY_DRAFT,
      text: message.text,
      replaces: message.id,
      files: message.files.map((file: Attachment) => ({
        key: file.id,
        name: file.name,
        image: file.image,
        preview: file.image ? `/api/attachments/${file.id}` : null,
        state: "ready",
        id: file.id,
        problem: null,
      })),
    });
  }

  discard(box: string): void {
    this.#edit(box, EMPTY_DRAFT);
  }

  /** Sends a box. Returns the message, or null when it could not be sent and is still there. */
  async send(box: string): Promise<Message | null> {
    const draft = this.draft(box);
    const files = draft.files.flatMap((file) => (file.id ? [file.id] : []));
    const text = draft.text.trim();
    if (draft.sending || files.length < draft.files.length || (!text && !files.length)) {
      return null;
    }
    const key = draft.key ?? crypto.randomUUID();
    this.#edit(box, { sending: true, key, problem: null });
    try {
      const body = { text, files, key };
      const message = await (box === NEW_CHAT
        ? api.start(body)
        : api.reply(box, draft.replaces ? { ...body, replaces: draft.replaces } : body));
      this.#edit(box, EMPTY_DRAFT);
      this.#put(message);
      return message;
    } catch (error) {
      this.#edit(box, { sending: false, problem: wordsOf(error) });
      return null;
    }
  }

  async stop(message: Message): Promise<void> {
    this.#put(await api.stop(message.thread, message.id));
  }
}
