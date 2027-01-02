import type {
  AllDone,
  ApprovalRequest,
  Ask,
  Attachment,
  Card,
  Decisions,
  DetailedReference,
  DoneDay,
  Looked,
  Me,
  Message,
  MessagePage,
  NeedsItem,
  OpenCard,
  Owed,
  RecordName,
  RecordSheet,
  Reference,
  ThreadLink,
  ThreadList,
  ThreadNames,
  ThreadRecord,
  ThreadSummary,
  ToldRecord,
  Unread,
  YourStep,
} from "@opsbot-desk/server/api";
import {
  type Answering,
  type AskAnswer,
  CallFailed,
  type Confirming,
  type Merging,
  type MergingStep,
  type Naming,
  type NotYet,
  type SteppedAnswer,
  api,
  upload,
} from "./api.ts";
import { heardOfDays } from "./calendar.ts";
import { type LiveChange, followLive } from "./live.ts";
import { closeRead, readByList, readOnScreen } from "./notifications.ts";
import { cardCome, withCards } from "./open-items.ts";
import {
  firstWords,
  noteFrom,
  noteProblem,
  recordKey,
  recordOfBox,
  startBox,
  withNotes,
} from "./records.ts";
import { NO_REFERENCES, type References, withReferences } from "./references.ts";
import { STAGES } from "./stage.ts";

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

/** An answer to an approval request, from the tap until the server has written it. */
export interface PendingAnswer extends Answering {
  /** `held`: nothing has been sent, and it can be taken back. Then it is `undone`. */
  state: "held" | "undone" | "sending" | "failed";
  problem: string | null;
}

/** The same for an answer to an ask. */
export interface PendingAsk extends AskAnswer {
  state: PendingAnswer["state"];
  problem: string | null;
}

/** The same for an answer to decisions. */
export interface PendingDecisions extends Confirming {
  state: PendingAnswer["state"];
  problem: string | null;
}

/** The same for an answer to a step. */
export interface PendingStep extends SteppedAnswer {
  state: PendingAnswer["state"];
  problem: string | null;
}

/** A merge the person asked for. Nothing is kept of it once it is done. */
export interface PendingMerge {
  state: "sending" | "failed";
  problem: string | null;
  /** No answer came, so it may have been merged all the same. */
  isUnclear: boolean;
}

/** What the page has of the details of an item. */
export interface ReferenceDetails extends Pick<DetailedReference, "detail" | "problem"> {
  isLoading: boolean;
}

/** The same for a Not yet on a card that says all is done. */
export interface PendingNotYet extends NotYet {
  state: PendingAnswer["state"];
  problem: string | null;
}

/** A record the person marks as done, from the tap until the list says that it was sent. */
export interface PendingDone {
  state: "held" | "sending" | "failed";
  problem: string | null;
  /** What goes with it. */
  note?: string | null;
}

/** A note the person writes on a record they marked as done, or are about to. */
export interface DoneNote {
  words: string;
  /** The Done it is on, once the server has that. */
  done: string | null;
  isSending: boolean;
  problem: string | null;
}

/** A yes being withdrawn, from the tap until the server has written it. */
export interface PendingWithdrawal {
  state: "held" | "sending" | "failed";
  problem: string | null;
}

/** A chat on its way out of the list, from the tap until the server has written it. */
export interface PendingArchive {
  state: "held" | "sending" | "failed";
  /** Where it was asked for, which the focus goes back to. */
  from: "row" | "header" | "card";
  problem: string | null;
}

/** A nudge of what the bot owes, until the server has it. Nothing is held: it changes nothing. */
export interface PendingNudge {
  state: "sending" | "failed";
  problem: string | null;
}

/** How long an answer or a withdrawal is held before it is sent. */
export const UNDO_MS = 6000;

export interface OpenThread {
  id: string;
  state: "loading" | "ready" | "missing" | "failed";
  messages: Message[];
  earlier: string | null;
  /**
   * What was unread when it was opened, or what landed while the page was last out of sight. It stays
   * so until the thread is left.
   */
  unread: Unread | null;
  /**
   * From when the page is hidden until it is shown again and knows what landed meanwhile. Nothing is
   * marked read in between.
   */
  away: boolean;
  /** How often the person came back to something new in it. */
  returns: number;
  /** What is open in it, loaded or not. Null until that is known. */
  items: OpenCard[] | null;
  /** The bot's records that belong to it or that its messages name. */
  records: ThreadRecord[];
  /** The other chats that it names, as they are now. Null until that is known. */
  links: ThreadLink[] | null;
  /** What the list would say of it, when it is archived or too old to be in the list. */
  summary: ThreadSummary | null;
}

export interface DeskState {
  me: Me | null;
  list: ThreadList | null;
  /** The chats that are out of it. Null until their view was opened. */
  archive: ThreadList | null;
  /** By chat. */
  archiving: Record<string, PendingArchive>;
  /** What needs the person in all chats, or will once its day begins. Null until that is known. */
  needs: NeedsItem[] | null;
  /**
   * What the bot owes in all chats, with what is scheduled. The same, and never any of it in the one
   * above.
   */
  owing: NeedsItem[] | null;
  /** The bot's records that need the person and have no card, as it last told of them. */
  sheets: RecordSheet[];
  /** What the person finished on the day that is today on the front page. Null until it was opened. */
  finished: DoneDay | null;
  /**
   * How every pull request and issue that the page has heard of stands, by the key of each. All cards,
   * links and lists read it here, and whatever learns something of one puts it here.
   */
  references: References;
  /** More of those the person asked about, by their ids. */
  details: Record<string, ReferenceDetails>;
  thread: OpenThread | null;
  drafts: Record<string, Draft>;
  /** By request. */
  answers: Record<string, PendingAnswer>;
  /** By ask. */
  asks: Record<string, PendingAsk>;
  /** By the id of the decisions. */
  decisions: Record<string, PendingDecisions>;
  /** By step. */
  steps: Record<string, PendingStep>;
  /** Merges under way, and those that failed, by the id of their step or of the pull request. */
  merges: Record<string, PendingMerge>;
  /** By the card that says all is done. */
  notYets: Record<string, PendingNotYet>;
  /** By record, as `recordKey` puts them. */
  dones: Record<string, PendingDone>;
  /** The same for a note on one. It is there while its field is open. */
  notes: Record<string, DoneNote>;
  /** By request and action, as `withdrawalKey` puts them. */
  withdrawals: Record<string, PendingWithdrawal>;
  /** By what is owed. */
  nudges: Record<string, PendingNudge>;
  /** False while live updates are not arriving. */
  connected: boolean;
  /** Why the Desk cannot be shown at all. */
  refused: string | null;
}

/** What the feed says of pads. `all`: anything can have changed since it was last heard from. */
export interface PadNotice {
  type: "pad.saved" | "pad.lock" | "all";
  key: string | null;
}

export const NEW_CHAT = "new";
const PAGE = 50;
/** How soon to ask again what landed meanwhile. A phone's network can take longer to wake than its page. */
const AGAIN_MS = 2000;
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

const emptyThread = (id: string, state: OpenThread["state"]): OpenThread => ({
  id,
  state,
  messages: [],
  earlier: null,
  unread: null,
  away: false,
  returns: 0,
  items: null,
  records: [],
  links: null,
  summary: null,
});

/** What the list says of the open chat, or would. Null until that is known. */
export const summaryOf = ({ list, thread }: DeskState): ThreadSummary | null =>
  list?.threads.find((row) => row.id === thread?.id) ?? thread?.summary ?? null;

/** What the open chat is called. */
export const namesOf = (state: DeskState): ThreadNames | null => summaryOf(state);

export const cardsOf = (messages: Message[]): Card[] =>
  messages.flatMap((message) => message.cards);

/** All items that messages show: those they name, and those of the workers on their cards. */
const referencesOf = (messages: Message[]) =>
  messages.flatMap(({ references, cards }) => [
    ...references,
    ...cards.flatMap((card) => (card.kind === "work" ? card.work.references : [])),
  ]);

/** What landed in an open thread while the page was hidden, and was not read elsewhere since. */
export const newSince = ({ messages, unread }: MessagePage, landed: number): Unread | null =>
  messages.some((message) => message.author === "bot" && (message.landed ?? 0) > landed)
    ? unread
    : null;

export const withdrawalKey = (request: string, action: string) => `${request}/${action}`;

/** Whether a card on it says that all is done, and stands. */
const saysDone = ({ cards }: Message): boolean =>
  cards.some((card) => card.kind === "done" && !card.done.answer && !card.done.withdrawn);

const cardsCome = (message: Message): number =>
  message.cards.reduce((sum, card) => sum + cardCome(card), 0);

/** Whether a copy of a message is from before the one already shown. */
export function isOlder(message: Message, known: Message): boolean {
  if (
    known.stage &&
    message.stage &&
    STAGES.indexOf(message.stage.name) < STAGES.indexOf(known.stage.name)
  ) {
    return true;
  }
  if (cardsCome(message) < cardsCome(known)) {
    return true;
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
    archive: null,
    archiving: {},
    needs: null,
    owing: null,
    sheets: [],
    finished: null,
    references: NO_REFERENCES,
    details: {},
    thread: null,
    drafts: {},
    answers: {},
    asks: {},
    decisions: {},
    steps: {},
    merges: {},
    notYets: {},
    dones: {},
    notes: {},
    withdrawals: {},
    nudges: {},
    connected: true,
    refused: null,
  };
  readonly #listeners = new Set<() => void>();
  readonly #padListeners = new Set<(notice: PadNotice) => void>();
  #limit = PAGE;
  /** Counts what changed in any thread, so a page asked for before a change is known to be old. */
  #changes = 0;
  /** Counts the questions about the Desk itself, so an answer overtaken by a later one is dropped. */
  #asked = 0;
  /** Counts the questions for the list, and which of them is shown, so an older answer never replaces a newer. */
  #listAsked = 0;
  #listShown = 0;
  #summaryAsked = 0;
  /** The same for the archived chats, and whether their view is open. */
  #archiveAsked = 0;
  #archiveShown = 0;
  #archiveLimit = PAGE;
  #isArchiveSeen = false;
  /** The same for what is open in the open thread. */
  #itemsAsked = 0;
  #itemsShown = 0;
  /** And for the records it shows. */
  #recordsAsked = 0;
  #recordsShown = 0;
  /** And for the other chats it names. */
  #linksAsked = 0;
  #linksShown = 0;
  /** And for what needs the person in all of them. */
  #needsAsked = 0;
  #needsShown = 0;
  /** And for what the bot owes in them. */
  #owingAsked = 0;
  #owingShown = 0;
  /** And for what was done on a day, which is asked for only while that is shown. */
  #finishedAsked = 0;
  #finishedShown = 0;
  #finishedDay: string | null = null;
  /** The messages whose work took a step while the thread was loading. */
  #steppedMeanwhile = new Set<string>();
  /** A chat the person just started here. What lands while it opens is followed, as in an open one. */
  #started: string | null = null;
  /** The thread on screen and how far it is loaded, as the worker was last told. */
  #seen: string | null = null;
  /** How far a thread was on screen for the person to see. */
  #read = { thread: "", landed: 0 };
  /** Counts the times the page was hidden, and says for which of them it is being asked what landed. */
  #hides = 0;
  #askedFor: number | null = null;
  /** The chats, besides the open one, that something on the page shows a part of, and how often. */
  readonly #shownElsewhere = new Map<string, number>();
  /** The steps and pull requests of which what the person saw is on its way to the server. */
  readonly #lookingAt = new Set<string>();
  readonly #held = new Map<string, ReturnType<typeof setTimeout>>();

  state = (): DeskState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Hears of pads for as long as something shows one. Returns the way to stop. */
  followPads = (listener: (notice: PadNotice) => void): (() => void) => {
    this.#padListeners.add(listener);
    return () => this.#padListeners.delete(listener);
  };

  #tellPads(notice: PadNotice): void {
    for (const listener of this.#padListeners) {
      listener(notice);
    }
  }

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
    await Promise.all([
      this.#loadMe(),
      this.#loadList(),
      this.#loadArchive(),
      this.#loadNeeds(),
      this.#loadOwing(),
      this.#loadFinished(),
      ...[...this.#shownElsewhere.keys()].map((id) => this.#loadReferences(id)),
    ]);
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
      const { thread } = this.#state;
      const known = summaryOf(this.#state);
      // One that left the list goes by what it said until the server has answered.
      this.#set({ list, ...(thread && known ? { thread: { ...thread, summary: known } } : {}) });
      void closeRead(readByList(list));
      this.#readOpenThread();
      await this.#loadSummary();
    } catch {
      // The connection state already says so, and the stream reloads the list when it is back.
    }
  }

  /** The archived chats, while their view is open. */
  async #loadArchive(): Promise<void> {
    if (!this.#isArchiveSeen) {
      return;
    }
    this.#archiveAsked += 1;
    const asked = this.#archiveAsked;
    const archive = await api.archived(this.#archiveLimit).catch(() => null);
    if (archive && asked > this.#archiveShown) {
      this.#archiveShown = asked;
      this.#set({ archive });
    }
  }

  /** Asks what the list would say of the open chat, when it is not in it. */
  async #loadSummary(): Promise<void> {
    const { list, thread } = this.#state;
    if (!list || !thread || list.threads.some((row) => row.id === thread.id)) {
      return;
    }
    this.#summaryAsked += 1;
    const asked = this.#summaryAsked;
    const summary = await api.thread(thread.id).catch(() => null);
    const now = this.#state.thread;
    if (summary && now?.id === thread.id && asked === this.#summaryAsked) {
      this.#set({ thread: { ...now, summary } });
    }
  }

  /** Changes what a chat is called. Returns what went wrong, in words, or null once it shows. */
  async name(id: string, change: Naming): Promise<string | null> {
    try {
      await api.name(id, change);
    } catch (error) {
      return wordsOf(error);
    }
    await this.#loadList();
    return null;
  }

  async #loadNeeds(): Promise<void> {
    this.#needsAsked += 1;
    const asked = this.#needsAsked;
    const found = await api.needsYou().catch(() => null);
    if (found && asked > this.#needsShown) {
      this.#needsShown = asked;
      // As in #loadItems.
      const cards = cardsOf(this.#state.thread?.messages ?? []);
      this.#set({
        needs: withCards([...found.items, ...found.later], cards),
        sheets: withNotes(found.sheets, this.#state.sheets, this.#state.notes),
      });
    }
  }

  async #loadOwing(): Promise<void> {
    this.#owingAsked += 1;
    const asked = this.#owingAsked;
    const found = await api.owing().catch(() => null);
    if (found && asked > this.#owingShown) {
      this.#owingShown = asked;
      const cards = cardsOf(this.#state.thread?.messages ?? []);
      this.#set({ owing: withCards([...found.items, ...found.scheduled], cards) });
    }
  }

  async #loadFinished(): Promise<void> {
    const day = this.#finishedDay;
    if (day === null) {
      return;
    }
    this.#finishedAsked += 1;
    const asked = this.#finishedAsked;
    const finished = await api.finished(day).catch(() => null);
    if (finished && asked > this.#finishedShown && day === this.#finishedDay) {
      this.#finishedShown = asked;
      this.#set({ finished });
    }
  }

  /** Keeps what was done on a day for as long as something shows it. Returns the way to stop. */
  seeFinished(day: string): () => void {
    this.#finishedDay = day;
    void this.#loadFinished();
    return () => {
      this.#finishedDay = null;
    };
  }

  #changed(change: LiveChange): void {
    if (change.all) {
      heardOfDays(null);
    } else {
      const days = change.notices.flatMap(({ subjects }) => subjects.date ?? []);
      if (days.length > 0) {
        heardOfDays(new Set(days));
      }
    }
    // Work steps every second. Were each to count, a page on its way would be asked for forever.
    if (
      change.all ||
      change.notices.some(({ type }) => type !== "work.stepped" && type !== "calendar.day")
    ) {
      this.#changes += 1;
    }
    if (change.all) {
      void this.#reload();
      this.#tellPads({ type: "all", key: null });
      return;
    }
    const { thread } = this.#state;
    const messages = new Set<string>();
    const referring = new Set<string>();
    let list = false;
    let items = false;
    let needs = false;
    let records = false;
    for (const { type, subjects, at } of change.notices) {
      // It is in no chat, and whoever shows that day has heard of it.
      if (type === "calendar.day") {
        continue;
      }
      if (type === "store.checked" || type === "presence.changed" || type === "approvals.changed") {
        void this.#loadMe();
        continue;
      }
      // A pad is in no chat and in no list. Who shows one asks for it there.
      if (type === "pad.saved" || type === "pad.lock") {
        this.#tellPads({ type, key: subjects.pad ?? null });
        // A day says which of its events have notes, and which day that is the notice does not say.
        if (type === "pad.saved" && subjects.pad?.startsWith("event:")) {
          heardOfDays(null);
        }
        continue;
      }
      // These are in no chat and in no row of the list.
      if (type === "records.changed" || type === "record.done" || type === "record.written") {
        needs = true;
        records = true;
        // Where the bot's repository could not be read before, it may be by now, and pads are in it.
        if (this.#state.me?.pads.on === false) {
          void this.#loadMe();
        }
        continue;
      }
      // A step opens and ends nothing, and comes each second.
      if (
        subjects.thread === thread?.id &&
        type !== "work.stepped" &&
        (type === "thread.created" || !type.startsWith("thread."))
      ) {
        items = true;
      }
      if (type === "reference.changed") {
        // Nothing of it is in the list.
        if (subjects.thread) {
          referring.add(subjects.thread);
        }
        continue;
      }
      if (type === "work.stepped") {
        this.#workHeardFrom(subjects.thread, at);
      } else {
        list = true;
        needs ||= type !== "thread.read";
      }
      if (subjects.message && subjects.thread === thread?.id) {
        messages.add(subjects.message);
      }
    }
    for (const id of referring) {
      if (id === thread?.id || this.#shownElsewhere.has(id)) {
        void this.#loadReferences(id);
      }
    }
    if (list) {
      void this.#loadList();
      void this.#loadArchive();
    }
    if (needs) {
      void this.#loadNeeds();
      void this.#loadOwing();
      void this.#loadFinished();
    }
    if (thread && items) {
      void this.#loadItems(thread.id);
    }
    // A message can name one.
    if (thread && (items || records)) {
      void this.#loadRecords(thread.id);
    }
    // What is said here can name one, and one that is named can change anywhere.
    if (thread && (items || (list && thread.links?.length))) {
      void this.#loadLinks(thread.id);
    }
    if (thread?.state === "ready") {
      for (const message of messages) {
        void this.#refresh(thread.id, message);
      }
    } else {
      for (const message of messages) {
        this.#steppedMeanwhile.add(message);
      }
    }
  }

  /** All that a step changes in the list, so the list is not asked for again each second. */
  #workHeardFrom(thread: string | undefined, at: string): void {
    const { list } = this.#state;
    const row = list?.threads.find((other) => other.id === thread);
    if (!list || !row?.work?.last_at || row.work.last_at >= at) {
      return;
    }
    const next = { ...row, work: { ...row.work, last_at: at } };
    this.#set({
      list: { ...list, threads: list.threads.map((other) => (other === row ? next : other)) },
    });
  }

  async #refresh(thread: string, id: string): Promise<void> {
    try {
      this.#put(await api.message(thread, id));
    } catch {
      // The next change or reload brings it.
    }
  }

  async #loadReferences(id: string): Promise<void> {
    const found = await api.references(id).catch(() => null);
    this.keepReferences(found?.references ?? []);
  }

  /** Takes in how items stand, from wherever it came. An older copy never replaces a newer one. */
  keepReferences(found: Reference[]): void {
    const references = withReferences(this.#state.references, found);
    if (references !== this.#state.references) {
      this.#set({ references });
    }
  }

  /** Follows how the items of a chat stand while a part of it is shown elsewhere. Returns the way to stop. */
  followReferences(thread: string): () => void {
    const count = (by: number) => {
      const now = (this.#shownElsewhere.get(thread) ?? 0) + by;
      if (now > 0) {
        this.#shownElsewhere.set(thread, now);
      } else {
        this.#shownElsewhere.delete(thread);
      }
    };
    count(1);
    return () => count(-1);
  }

  /** Asks for more of an item. What was there stays in sight until it comes. */
  async loadDetails(id: string): Promise<void> {
    const before = this.#state.details[id];
    if (before?.isLoading) {
      return;
    }
    const keep = (details: ReferenceDetails) =>
      this.#set({ details: { ...this.#state.details, [id]: details } });
    const detail = before?.detail ?? null;
    keep({ detail, problem: null, isLoading: true });
    try {
      const found = await api.reference(id);
      this.keepReferences([found.reference]);
      keep({ detail: found.detail, problem: found.problem, isLoading: false });
    } catch (error) {
      keep({ detail, problem: wordsOf(error), isLoading: false });
    }
  }

  async #loadItems(id: string): Promise<void> {
    this.#itemsAsked += 1;
    const asked = this.#itemsAsked;
    const found = await api.open(id).catch(() => null);
    const { thread } = this.#state;
    // Where it did not arrive, what is there stays, and the next change or reload asks again.
    if (found && thread?.id === id && asked > this.#itemsShown) {
      this.#itemsShown = asked;
      // What was put off is among them, and is shown from the moment its day begins.
      const items = [...Object.values(found.open).flat(), ...found.later];
      // A card on the page can have been answered while this was on its way.
      this.#set({ thread: { ...thread, items: withCards(items, cardsOf(thread.messages)) } });
    }
  }

  async #loadRecords(id: string): Promise<void> {
    this.#recordsAsked += 1;
    const asked = this.#recordsAsked;
    const found = await api.records(id).catch(() => null);
    const { thread } = this.#state;
    if (found && thread?.id === id && asked > this.#recordsShown) {
      this.#recordsShown = asked;
      this.#set({ thread: { ...thread, records: found.records } });
    }
  }

  async #loadLinks(id: string): Promise<void> {
    this.#linksAsked += 1;
    const asked = this.#linksAsked;
    const found = await api.links(id).catch(() => null);
    const { thread } = this.#state;
    if (found && thread?.id === id && asked > this.#linksShown) {
      this.#linksShown = asked;
      this.#set({ thread: { ...thread, links: found.links } });
    }
  }

  #put(message: Message): void {
    this.keepReferences(referencesOf([message]));
    const { needs, owing } = this.#state;
    const left = needs && withCards(needs, message.cards);
    const owed = owing && withCards(owing, message.cards);
    if (left !== needs || owed !== owing) {
      this.#set({ needs: left, owing: owed });
    }
    const { items } = this.#state.thread ?? {};
    if (this.#state.thread?.id === message.thread && items) {
      const next = withCards(items, message.cards);
      if (next !== items) {
        this.#set({ thread: { ...this.#state.thread, items: next } });
      }
    }
    const { thread } = this.#state;
    if (thread?.id === message.thread) {
      const known = thread.messages.find((other) => other.id === message.id);
      // One from before the first message shown has its place among the earlier ones, not loaded yet.
      const first = thread.messages[0];
      const isEarlier = thread.earlier && first && message.created_at < first.created_at;
      // Two fetches of one message can come back in the wrong order. It only moves forward.
      if (known ? !isOlder(message, known) : !isEarlier) {
        this.#set({
          thread: { ...thread, messages: withMessage(thread.messages, message) },
        });
      }
    }
    this.#readOpenThread();
  }

  // --------------------------------------------------------------------- threads

  showMore(): void {
    this.#limit = Math.min(this.#limit + PAGE, MOST_THREADS);
    void this.#loadList();
  }

  /** Loads the archived chats and follows them, for as long as their view is open. */
  seeArchive(): () => void {
    this.#isArchiveSeen = true;
    void this.#loadArchive();
    return () => {
      this.#isArchiveSeen = false;
    };
  }

  showMoreArchived(): void {
    this.#archiveLimit = Math.min(this.#archiveLimit + PAGE, MOST_THREADS);
    void this.#loadArchive();
  }

  #archiving(id: string, pending: PendingArchive | null): void {
    const { [id]: _, ...others } = this.#state.archiving;
    this.#set({ archiving: pending ? { ...others, [id]: pending } : others });
  }

  /** Takes a chat out of the list, once the time to undo it has passed, as an answer is held. */
  archive(id: string, from: PendingArchive["from"]): void {
    const { archiving, list } = this.#state;
    if (this.#held.has(id) || archiving[id]?.state === "sending" || !list) {
      return;
    }
    // What lands from here on was not there to be seen, and keeps the chat in the list.
    const after = list.as_of;
    this.#archiving(id, { state: "held", from, problem: null });
    this.#held.set(
      id,
      setTimeout(() => void this.#sendArchive(id, from, after), UNDO_MS),
    );
  }

  undoArchive(id: string): void {
    const timer = this.#held.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#held.delete(id);
      this.#archiving(id, null);
    }
  }

  async #sendArchive(id: string, from: PendingArchive["from"], after: number): Promise<void> {
    this.#held.delete(id);
    this.#archiving(id, { state: "sending", from, problem: null });
    try {
      await api.archive(id, after);
      const { thread } = this.#state;
      const said = thread?.id === id ? thread.messages.filter(saysDone) : [];
      await Promise.all([
        this.#loadList(),
        this.#loadArchive(),
        // That is the answer to the card, which would else be open again for a moment.
        ...said.map((message) => this.#refresh(id, message.id)),
      ]);
      this.#archiving(id, null);
    } catch (error) {
      this.#archiving(id, { state: "failed", from, problem: wordsOf(error) });
      await this.#loadList();
    }
  }

  /** Moves a chat back to the list. Returns what went wrong, in words, or null once it is there. */
  async unarchive(id: string): Promise<string | null> {
    try {
      await api.unarchive(id);
    } catch (error) {
      return wordsOf(error);
    }
    await Promise.all([this.#loadList(), this.#loadArchive()]);
    return null;
  }

  open(id: string): void {
    // Why it was not archived has been read by now.
    if (this.#state.archiving[id]?.state === "failed") {
      this.#archiving(id, null);
    }
    if (this.#state.thread?.id !== id) {
      const away = document.visibilityState !== "visible";
      this.#set({ thread: { ...emptyThread(id, "loading"), away } });
    }
    void this.#loadThread(id);
    void this.#loadSummary();
  }

  leave(): void {
    this.#set({ thread: null });
  }

  async #loadThread(id: string): Promise<void> {
    const before = this.#changes;
    this.#steppedMeanwhile = new Set();
    void this.#loadItems(id);
    void this.#loadRecords(id);
    void this.#loadLinks(id);
    try {
      this.#showPage(id, await this.#asFarBack(id, await api.messages(id)));
      // Something changed while the page was on its way, so it may be missing from it.
      if (this.#changes !== before && this.#state.thread?.id === id) {
        await this.#loadThread(id);
        return;
      }
      for (const message of this.#steppedMeanwhile) {
        void this.#refresh(id, message);
      }
    } catch (error) {
      if (this.#state.thread?.id !== id) {
        return;
      }
      if (error instanceof CallFailed && (error.status === 404 || error.status === 400)) {
        this.#set({ thread: emptyThread(id, "missing") });
      } else if (this.#state.thread.state === "loading") {
        this.#set({ thread: emptyThread(id, "failed") });
      }
    }
  }

  /** Adds earlier pages to the newest, as far back as is shown, so that reading it again drops none. */
  async #asFarBack(id: string, page: MessagePage): Promise<MessagePage> {
    const { thread } = this.#state;
    const shown = thread?.id === id ? thread.messages[0] : undefined;
    const [first] = page.messages;
    if (
      !shown ||
      !first ||
      !page.earlier ||
      first.id === shown.id ||
      first.created_at < shown.created_at
    ) {
      return page;
    }
    const { messages, earlier } = await api.messages(id, page.earlier);
    return this.#asFarBack(id, { ...page, messages: [...messages, ...page.messages], earlier });
  }

  #showPage(id: string, page: MessagePage, change: Partial<OpenThread> = {}): void {
    const { thread } = this.#state;
    if (thread?.id === id) {
      this.keepReferences(referencesOf(page.messages));
      // A page that is asked for again comes after the thread was marked read.
      const isNew = thread.state !== "ready" && this.#started !== id;
      const unread = isNew ? page.unread : thread.unread;
      this.#started = null;
      this.#set({
        thread: { ...thread, state: "ready", ...page, unread, ...change },
      });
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
    if (!page || now?.id !== open.id) {
      return;
    }
    // Something else loaded this page meanwhile. What is looked for can be further back.
    if (now.earlier !== open.earlier) {
      if (until && !now.messages.some((message) => message.id === until)) {
        await this.loadEarlier(until);
      }
      return;
    }
    this.keepReferences(referencesOf(page.messages));
    this.#set({
      thread: {
        ...now,
        messages: [...page.messages, ...now.messages],
        earlier: page.earlier,
      },
    });
    if (until && !page.messages.some((message) => message.id === until)) {
      await this.loadEarlier(until);
    }
  }

  /** Marks the open thread read, when it is on screen and there is something to mark. */
  readonly #readOpenThread = (): void => {
    const { thread, list } = this.#state;
    if (thread?.state !== "ready" || thread.away || document.visibilityState !== "visible") {
      return;
    }
    const landed = Math.max(0, ...thread.messages.map((message) => message.landed ?? 0));
    this.#read = { thread: thread.id, landed };
    const row = list?.threads.find((other) => other.id === thread.id);
    if (row?.unread) {
      void api.read(thread.id, landed).catch(() => {});
    }
    // This runs at every step of work. The worker is woken only for something new.
    const seen = `${thread.id}/${landed}`;
    if (seen !== this.#seen) {
      this.#seen = seen;
      void closeRead(readOnScreen(thread.id, landed));
    }
  };

  /**
   * The person left the page or came back to it. What they read on another device meanwhile is read
   * here too.
   */
  lookedAt = (): void => {
    if (document.visibilityState === "visible") {
      this.#seen = null;
      this.#readOpenThread();
      void this.#loadList();
      void this.#comeBack();
      return;
    }
    this.#hides += 1;
    const { thread } = this.#state;
    if (thread && !thread.away) {
      this.#set({ thread: { ...thread, away: true } });
    }
  };

  /**
   * Asks what landed in the open thread while the page was hidden, and has the line put above it. A
   * phone stops a hidden page, so what the page was told meanwhile does not say.
   */
  async #comeBack(): Promise<void> {
    const { thread } = this.#state;
    if (!thread?.away || document.visibilityState !== "visible") {
      return;
    }
    if (thread.state !== "ready") {
      // It is still opening, and does so as any other.
      this.#set({ thread: { ...thread, away: false } });
      return;
    }
    const hides = this.#hides;
    if (this.#askedFor === hides) {
      return;
    }
    this.#askedFor = hides;
    const { id } = thread;
    const before = this.#changes;
    const page = await api
      .messages(id)
      .then((newest) => this.#asFarBack(id, newest))
      .catch(() => null);
    if (this.#askedFor === hides) {
      this.#askedFor = null;
    }
    const now = this.#state.thread;
    // Left for another thread, or hidden again. The next return asks anew.
    if (now?.id !== id || !now.away || this.#hides !== hides) {
      return;
    }
    if (!page) {
      setTimeout(() => void this.#comeBack(), AGAIN_MS);
      return;
    }
    const found = newSince(page, this.#read.thread === id ? this.#read.landed : 0);
    this.#showPage(id, page, {
      away: false,
      ...(found ? { unread: found, returns: now.returns + 1 } : {}),
    });
    if (this.#changes !== before) {
      // As in #loadThread.
      await this.#loadThread(id);
    }
  }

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

  /** Puts files in a box and uploads them. A folder is in both lists, and is refused. */
  attach(box: string, files: Iterable<File>, folders: ReadonlySet<File> = new Set()): void {
    const max = this.#state.me?.max_attachment_bytes ?? Number.POSITIVE_INFINITY;
    for (const file of files) {
      const key = crypto.randomUUID();
      const image = file.type.startsWith("image/") && !/hei[cf]/u.test(file.type);
      const problem = folders.has(file)
        ? "A folder cannot be attached."
        : file.size > max
          ? `Over ${Math.floor(max / 1024 / 1024)} MB.`
          : null;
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
            state: problem ? "failed" : "sending",
            id: null,
            problem,
          },
        ],
      });
      if (!problem) {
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

  /** Proposes what to say first about a record. What was typed there before stays. */
  begin(record: ToldRecord): void {
    const box = startBox(record);
    if (!this.#state.drafts[box]) {
      this.type(box, firstWords(record));
    }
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
    // Whoever writes in a chat is not done with it.
    this.undoArchive(box);
    const key = draft.key ?? crypto.randomUUID();
    this.#edit(box, { sending: true, key, problem: null });
    try {
      const body = { text, files, key };
      const record = recordOfBox(box);
      const isNew = box === NEW_CHAT || record !== null;
      const message = await (isNew
        ? api.start(record ? { ...body, record } : body)
        : api.reply(box, draft.replaces ? { ...body, replaces: draft.replaces } : body));
      if (isNew) {
        this.#started = message.thread;
      }
      if (record) {
        // Were a thread started from it once more, the page would propose its words anew.
        const { [box]: _, ...drafts } = this.#state.drafts;
        this.#set({ drafts });
      } else {
        this.#edit(box, EMPTY_DRAFT);
      }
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

  // ------------------------------------------------------------------- approvals

  #answering(id: string, answer: PendingAnswer | null): void {
    const { [id]: _, ...others } = this.#state.answers;
    this.#set({ answers: answer ? { ...others, [id]: answer } : others });
  }

  /**
   * Takes an answer, and sends it once the time to undo it has passed. Until then nothing has left
   * the page, so closing it undoes the answer too. It goes on while another chat is opened.
   */
  answer(request: ApprovalRequest, body: Answering): void {
    if (this.#held.has(request.id) || this.#state.answers[request.id]?.state === "sending") {
      return;
    }
    this.#answering(request.id, { ...body, state: "held", problem: null });
    this.#held.set(
      request.id,
      setTimeout(() => void this.#sendAnswer(request, body), UNDO_MS),
    );
  }

  undoAnswer(id: string): void {
    const timer = this.#held.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#held.delete(id);
      const answer = this.#state.answers[id];
      this.#answering(id, answer ? { ...answer, state: "undone" } : null);
    }
  }

  async #sendAnswer({ id, thread, message }: ApprovalRequest, body: Answering): Promise<void> {
    this.#held.delete(id);
    this.#answering(id, { ...body, state: "sending", problem: null });
    try {
      await api.answer(id, body);
      await this.#refresh(thread, message);
      this.#answering(id, null);
    } catch (error) {
      this.#answering(id, { ...body, state: "failed", problem: wordsOf(error) });
      // It may have been answered on another device meanwhile.
      await this.#refresh(thread, message);
    }
  }

  // ------------------------------------------------------------------------ asks

  #answeringAsk(id: string, answer: PendingAsk | null): void {
    const { [id]: _, ...others } = this.#state.asks;
    this.#set({ asks: answer ? { ...others, [id]: answer } : others });
  }

  /** Takes an answer to an ask, and holds it as one to an approval request is held. */
  answerAsk(ask: Ask, body: AskAnswer): void {
    if (this.#held.has(ask.id) || this.#state.asks[ask.id]?.state === "sending") {
      return;
    }
    this.#answeringAsk(ask.id, { ...body, state: "held", problem: null });
    this.#held.set(
      ask.id,
      setTimeout(() => void this.#sendAskAnswer(ask, body), UNDO_MS),
    );
  }

  undoAsk(id: string): void {
    const timer = this.#held.get(id);
    const answer = this.#state.asks[id];
    if (timer !== undefined && answer) {
      clearTimeout(timer);
      this.#held.delete(id);
      this.#answeringAsk(id, { ...answer, state: "undone" });
    }
  }

  async #sendAskAnswer({ id, thread, message }: Ask, body: AskAnswer): Promise<void> {
    this.#held.delete(id);
    this.#answeringAsk(id, { ...body, state: "sending", problem: null });
    try {
      await api.answerAsk(id, body);
      await this.#refresh(thread, message);
      this.#answeringAsk(id, null);
    } catch (error) {
      this.#answeringAsk(id, { ...body, state: "failed", problem: wordsOf(error) });
      // It may have been answered on another device, or withdrawn.
      await this.#refresh(thread, message);
    }
  }

  // ------------------------------------------------------- decisions to confirm

  #confirming(id: string, answer: PendingDecisions | null): void {
    const { [id]: _, ...others } = this.#state.decisions;
    this.#set({ decisions: answer ? { ...others, [id]: answer } : others });
  }

  /** Takes an answer to decisions, and holds it as one to an ask is held. */
  answerDecisions(decisions: Decisions, body: Confirming): void {
    const { id } = decisions;
    if (this.#held.has(id) || this.#state.decisions[id]?.state === "sending") {
      return;
    }
    this.#confirming(id, { ...body, state: "held", problem: null });
    this.#held.set(
      id,
      setTimeout(() => void this.#sendDecisionsAnswer(decisions, body), UNDO_MS),
    );
  }

  undoDecisions(id: string): void {
    const timer = this.#held.get(id);
    const answer = this.#state.decisions[id];
    if (timer !== undefined && answer) {
      clearTimeout(timer);
      this.#held.delete(id);
      this.#confirming(id, { ...answer, state: "undone" });
    }
  }

  async #sendDecisionsAnswer({ id, thread, message }: Decisions, body: Confirming): Promise<void> {
    this.#held.delete(id);
    this.#confirming(id, { ...body, state: "sending", problem: null });
    try {
      await api.answerDecisions(id, body);
      await this.#refresh(thread, message);
      this.#confirming(id, null);
    } catch (error) {
      this.#confirming(id, { ...body, state: "failed", problem: wordsOf(error) });
      // It may have been answered on another device, or withdrawn.
      await this.#refresh(thread, message);
    }
  }

  // --------------------------------------------------------- steps for the person

  #answeringStep(id: string, answer: PendingStep | null): void {
    const { [id]: _, ...others } = this.#state.steps;
    this.#set({ steps: answer ? { ...others, [id]: answer } : others });
  }

  /** Takes an answer to a step, and holds it as one to an ask is held. */
  answerStep(step: YourStep, body: SteppedAnswer): void {
    if (this.#held.has(step.id) || this.#state.steps[step.id]?.state === "sending") {
      return;
    }
    this.#answeringStep(step.id, { ...body, state: "held", problem: null });
    this.#held.set(
      step.id,
      setTimeout(() => void this.#sendStepAnswer(step, body), UNDO_MS),
    );
  }

  undoStep(id: string): void {
    const timer = this.#held.get(id);
    const answer = this.#state.steps[id];
    if (timer !== undefined && answer) {
      clearTimeout(timer);
      this.#held.delete(id);
      this.#answeringStep(id, { ...answer, state: "undone" });
    }
  }

  async #sendStepAnswer({ id, thread, message }: YourStep, body: SteppedAnswer): Promise<void> {
    this.#held.delete(id);
    this.#answeringStep(id, { ...body, state: "sending", problem: null });
    try {
      await api.answerStep(id, body);
      await this.#refresh(thread, message);
      this.#answeringStep(id, null);
    } catch (error) {
      this.#answeringStep(id, { ...body, state: "failed", problem: wordsOf(error) });
      // It may have been answered on another device, or withdrawn.
      await this.#refresh(thread, message);
    }
  }

  #merging(id: string, merge: PendingMerge | null): void {
    const { [id]: _, ...others } = this.#state.merges;
    this.#set({ merges: merge ? { ...others, [id]: merge } : others });
  }

  /**
   * Tells the server what the card shows of a step's pull request, which is all the person can merge.
   * `again` is their word that they looked at something newer. Without it only the first one counts.
   */
  lookAtStep({ id, thread, message }: YourStep, looked: Looked, again = false): Promise<void> {
    return this.#look(id, again, async () => {
      await api.lookAtStep(id, looked, again);
      return () => this.#refresh(thread, message);
    });
  }

  /** The same for a pull request on its own card. */
  lookAtPull({ id }: Reference, looked: Looked, again = false): Promise<void> {
    return this.#look(id, again, async () => {
      const known = await api.lookAtPull(id, looked, again);
      return () => this.keepReferences([known]);
    });
  }

  async #look(id: string, again: boolean, tell: () => Promise<() => unknown>): Promise<void> {
    if (this.#lookingAt.has(id)) {
      return;
    }
    this.#lookingAt.add(id);
    try {
      const show = await tell();
      if (again) {
        // What went wrong before was about what they saw before.
        this.#merging(id, null);
      }
      await show();
    } catch (error) {
      // The card tries the first one again by itself.
      if (again) {
        this.#merging(id, { state: "failed", problem: wordsOf(error), isUnclear: false });
      }
    } finally {
      this.#lookingAt.delete(id);
    }
  }

  /**
   * Merges the pull request of a step, which marks the step as done. It goes out at once: a merge
   * cannot be taken back, so there is no time to undo it that could be kept.
   */
  mergeStep({ id, thread, message }: YourStep, body: MergingStep): Promise<void> {
    // It may have been answered on another device, or withdrawn, so it is read again either way.
    const show = () => this.#refresh(thread, message);
    return this.#merge(id, () => api.mergeStep(id, body).then(() => show), show);
  }

  /** Merges a pull request from its own card. It answers no step. */
  mergePull({ id }: Reference, body: Merging): Promise<void> {
    const merge = async () => {
      const known = await api.mergePull(id, body);
      return () => this.keepReferences([known]);
    };
    return this.#merge(id, merge, () => this.loadDetails(id));
  }

  async #merge(
    id: string,
    merge: () => Promise<() => unknown>,
    otherwise: () => Promise<unknown>,
  ): Promise<void> {
    if (this.#held.has(id) || this.#state.merges[id]?.state === "sending") {
      return;
    }
    this.#merging(id, { state: "sending", problem: null, isUnclear: false });
    try {
      const show = await merge();
      await show();
      this.#merging(id, null);
    } catch (error) {
      const code = error instanceof CallFailed ? error.code : "";
      this.#merging(id, {
        state: "failed",
        problem: wordsOf(error),
        isUnclear: code === "merge_unclear" || code === "offline",
      });
      await otherwise();
    }
  }

  // -------------------------------------------------------------------- all is done

  #sayingNotYet(id: string, answer: PendingNotYet | null): void {
    const { [id]: _, ...others } = this.#state.notYets;
    this.#set({ notYets: answer ? { ...others, [id]: answer } : others });
  }

  /** Takes a Not yet to a card that says all is done, and holds it as an answer to an ask is held. */
  answerNotYet(done: AllDone, body: NotYet): void {
    const { id } = done;
    if (this.#held.has(id) || this.#state.notYets[id]?.state === "sending") {
      return;
    }
    this.#sayingNotYet(id, { ...body, state: "held", problem: null });
    this.#held.set(
      id,
      setTimeout(() => void this.#sendNotYet(done, body), UNDO_MS),
    );
  }

  undoNotYet(id: string): void {
    const timer = this.#held.get(id);
    const answer = this.#state.notYets[id];
    if (timer !== undefined && answer) {
      clearTimeout(timer);
      this.#held.delete(id);
      this.#sayingNotYet(id, { ...answer, state: "undone" });
    }
  }

  async #sendNotYet({ id, thread, message }: AllDone, body: NotYet): Promise<void> {
    this.#held.delete(id);
    this.#sayingNotYet(id, { ...body, state: "sending", problem: null });
    try {
      await api.notYet(id, body);
      await this.#refresh(thread, message);
      this.#sayingNotYet(id, null);
    } catch (error) {
      this.#sayingNotYet(id, { ...body, state: "failed", problem: wordsOf(error) });
      // The chat may have been archived on another device, or the card withdrawn.
      await this.#refresh(thread, message);
    }
  }

  // --------------------------------------------------------------- what the bot owes

  #nudging(id: string, nudge: PendingNudge | null): void {
    const { [id]: _, ...others } = this.#state.nudges;
    this.#set({ nudges: nudge ? { ...others, [id]: nudge } : others });
  }

  /** Asks the bot to get on with what it owes. */
  async nudge({ id, thread, message }: Owed): Promise<void> {
    if (this.#state.nudges[id]?.state === "sending") {
      return;
    }
    this.#nudging(id, { state: "sending", problem: null });
    try {
      await api.nudge(id);
      await this.#refresh(thread, message);
      this.#nudging(id, null);
    } catch (error) {
      this.#nudging(id, { state: "failed", problem: wordsOf(error) });
      // It may have been settled, or nudged on another device.
      await this.#refresh(thread, message);
    }
  }

  // --------------------------------------------------------------------- records

  #markingDone(key: string, done: PendingDone | null): void {
    const { [key]: _, ...others } = this.#state.dones;
    this.#set({ dones: done ? { ...others, [key]: done } : others });
  }

  /** Takes the person's word that a record is done, and holds it as an answer on a card is held. */
  markDone(record: RecordName, note: string | null = null): void {
    const key = recordKey(record);
    if (this.#held.has(key) || this.#state.dones[key]?.state === "sending") {
      return;
    }
    // Where the one before was not sent, what was written with it is not lost.
    const words = note ?? this.#state.dones[key]?.note ?? null;
    this.#markingDone(key, { state: "held", problem: null, note: words });
    this.#held.set(
      key,
      setTimeout(() => void this.#sendDone(record), UNDO_MS),
    );
  }

  undoDone(record: RecordName): void {
    const key = recordKey(record);
    const timer = this.#held.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#held.delete(key);
      this.#markingDone(key, null);
      this.closeNote(record);
    }
  }

  async #sendDone(record: RecordName): Promise<void> {
    const key = recordKey(record);
    this.#held.delete(key);
    const note = this.#state.dones[key]?.note ?? null;
    this.#markingDone(key, { state: "sending", problem: null, note });
    try {
      const { id } = await api.recordDone(record, note);
      const writing = this.#state.notes[key];
      if (writing) {
        this.#noting(key, { ...writing, done: id });
      }
      await this.#loadMarked();
      this.#markingDone(key, null);
      // It was saved while the Done was on its way.
      if (writing && this.#state.notes[key]?.isSending) {
        await this.#sendNote(record, id);
      }
    } catch (error) {
      this.#markingDone(key, { state: "failed", problem: wordsOf(error), note });
      const writing = this.#state.notes[key];
      if (writing) {
        this.#noting(key, { ...writing, isSending: false });
      }
      // It may be gone, or have a card by now.
      await this.#loadMarked();
    }
  }

  #noting(key: string, note: DoneNote | null): void {
    const { [key]: _, ...others } = this.#state.notes;
    this.#set({ notes: note ? { ...others, [key]: note } : others });
  }

  /** Opens the field for a note. Nothing waits for it: a Done that is held is sent when its time is over. */
  openNote(record: RecordName): void {
    this.#noting(recordKey(record), { words: "", done: null, isSending: false, problem: null });
  }

  writeNote(record: RecordName, words: string): void {
    const key = recordKey(record);
    const note = this.#state.notes[key];
    if (note && !note.isSending) {
      this.#noting(key, { ...note, words, problem: null });
    }
  }

  closeNote(record: RecordName): void {
    const key = recordKey(record);
    const isOnDone = this.#state.notes[key]?.done;
    this.#noting(key, null);
    // Its row may have been kept for the field alone.
    if (isOnDone) {
      void this.#loadMarked();
    }
  }

  /** Saves the note with the Done while that is here, or else after it. Without a Done it makes one. */
  saveNote(record: RecordName): void {
    const key = recordKey(record);
    const note = this.#state.notes[key];
    if (!note || note.isSending) {
      return;
    }
    const words = noteFrom(note.words);
    const problem = noteProblem(words);
    if (problem) {
      this.#noting(key, { ...note, problem });
      return;
    }
    const pending = this.#state.dones[key];
    if (note.done || pending?.state === "sending") {
      if (!words) {
        this.closeNote(record);
        return;
      }
      this.#noting(key, { ...note, words, isSending: true, problem: null });
      if (note.done) {
        void this.#sendNote(record, note.done);
      }
      return;
    }
    this.#noting(key, null);
    if (pending?.state === "held") {
      this.#markingDone(key, { ...pending, note: words || null });
    } else {
      this.markDone(record, words || null);
    }
  }

  async #sendNote(record: RecordName, done: string): Promise<void> {
    const key = recordKey(record);
    const note = this.#state.notes[key];
    if (!note) {
      return;
    }
    try {
      await api.recordNote(done, noteFrom(note.words));
      this.#noting(key, null);
      await this.#loadMarked();
    } catch (error) {
      this.#noting(key, { ...note, done, isSending: false, problem: wordsOf(error) });
    }
  }

  /** Every place a record with a Done is in. */
  async #loadMarked(): Promise<void> {
    const { thread } = this.#state;
    await Promise.all([this.#loadNeeds(), ...(thread ? [this.#loadRecords(thread.id)] : [])]);
  }

  // ----------------------------------------------------------------- withdrawals

  #withdrawing(key: string, withdrawal: PendingWithdrawal | null): void {
    const { [key]: _, ...others } = this.#state.withdrawals;
    this.#set({ withdrawals: withdrawal ? { ...others, [key]: withdrawal } : others });
  }

  /** Withdraws the yes to one action, held for as long as an answer is, so it can be undone. */
  withdraw(request: ApprovalRequest, action: string): void {
    const key = withdrawalKey(request.id, action);
    if (this.#held.has(key) || this.#state.withdrawals[key]?.state === "sending") {
      return;
    }
    this.#withdrawing(key, { state: "held", problem: null });
    this.#held.set(
      key,
      setTimeout(() => void this.#sendWithdrawal(request, action), UNDO_MS),
    );
  }

  undoWithdrawal(request: string, action: string): void {
    const key = withdrawalKey(request, action);
    const timer = this.#held.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.#held.delete(key);
      this.#withdrawing(key, null);
    }
  }

  async #sendWithdrawal({ id, thread, message }: ApprovalRequest, action: string): Promise<void> {
    const key = withdrawalKey(id, action);
    this.#held.delete(key);
    this.#withdrawing(key, { state: "sending", problem: null });
    try {
      await api.withdraw(id, action);
      await this.#refresh(thread, message);
      this.#withdrawing(key, null);
    } catch (error) {
      this.#withdrawing(key, { state: "failed", problem: wordsOf(error) });
      // The bot may have used it meanwhile.
      await this.#refresh(thread, message);
    }
  }
}
