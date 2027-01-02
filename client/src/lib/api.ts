import type {
  AllDone,
  ApiError,
  ApprovalRequest,
  Ask,
  Attachment,
  CalendarDay,
  Decisions,
  DetailedReference,
  DoneDay,
  Looked,
  Me,
  Message,
  MessagePage,
  NeedsYou,
  OpenCards,
  OpenedPad,
  Owed,
  Owing,
  PadEvent,
  PadHit,
  PadLock,
  PadSaved,
  PadSent,
  PadTodo,
  RecordDone,
  RecordName,
  Reference,
  SearchHit,
  StepReply,
  ThreadLink,
  ThreadList,
  ThreadNames,
  ThreadRecord,
  ThreadSummary,
  ThreadTitles,
  YourStep,
} from "@opsbot-desk/server/api";
import { isText, nameIn } from "./file.ts";

/** A refusal or a failure, in words that can be shown. `offline`: nothing answered at all. */
export class CallFailed extends Error {
  readonly code: string;
  readonly status: number;
  /** All that the answer said, when there was one. */
  readonly said: ApiError | null;

  constructor(code: string, message: string, status = 0, said: ApiError | null = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.said = said;
  }
}

async function ask(path: string, init: RequestInit): Promise<Response> {
  let reply: Response;
  try {
    reply = await fetch(path, init);
  } catch {
    throw new CallFailed("offline", "The Desk did not answer. Check your connection.");
  }
  if (!reply.ok) {
    const error = (await reply.json().catch(() => null)) as ApiError | null;
    throw new CallFailed(
      error?.error ?? "failed",
      error?.message ?? "The Desk could not do that.",
      reply.status,
      error,
    );
  }
  return reply;
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  /** Whether it goes on when the page is closed. */
  keepalive = false,
): Promise<T> {
  const reply = await ask(`/api${path}`, {
    method,
    keepalive,
    headers: {
      "x-desk": "1",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (reply.status === 204 ? undefined : await reply.json()) as T;
}

export interface Sending {
  text: string;
  files: string[];
  key: string;
  replaces?: string;
}

/** The person's answer to a request card: one decision for each action on it. */
export interface Answering {
  decisions: { action: string; decision: "approved" | "declined" }[];
  words?: string;
}

/** The person's answer to an ask: the numbers of options, their own words, or both. */
export interface AskAnswer {
  chosen: number[];
  words?: string;
}

/** The person's answer to decisions of the bot's: what they want changed. The rest is kept. */
export interface Confirming {
  changed: { n: number; words?: string }[];
}

/** The person's answer to a step that only they can take. */
export interface SteppedAnswer {
  answer: StepReply;
  words?: string;
  /** The text the bot asked for. */
  value?: string;
  /** With `later`: a day, and when it begins here. */
  day?: string;
  until?: string;
}

/** The person's tap on Merge, for what they were shown. */
export interface Merging {
  /** The latest commit then, and the branch it was to go into. */
  sha: string;
  base: string;
  /** What they were told speaks against it, when they said to merge all the same. */
  over?: string[];
}
/** The same on a step, with what goes along with its Done. */
export type MergingStep = Merging & Pick<SteppedAnswer, "words" | "value">;

/** The person's word that not all is done yet, with what is missing if they like. */
export interface NotYet {
  words?: string;
}

/** What the person calls a chat. An icon of null is none, and `back` gives a field back to the bot. */
export interface Naming {
  title?: string;
  icon?: string | null;
  back?: ("title" | "icon")[];
}

/** What the first save of an event's pad says of the event. */
export type NewPadEvent = Pick<PadEvent, "calendar" | "event" | "start" | "title">;

/** A save of a pad: the whole of it, and the version it was based on. */
export interface PadSave {
  body: string;
  base: string | null;
  device: string;
  /** Only with the first save of an event's pad. */
  event?: NewPadEvent;
}

/** Lines of a pad that go to the bot. */
export interface PadSending {
  /** Their numbers, from 1, in the version. What is under each goes with it. */
  lines: number[];
  version: string;
  device: string;
  /** Null: a new chat. */
  thread: string | null;
  key: string;
}

/** A browser sends at most 64 KB in all once its page is closed, and refuses more at once. */
const MOST_KEPT_ALIVE = 60_000;

const thread = (id: string) => `/threads/${encodeURIComponent(id)}`;
const pad = (key: string) => `/pads/${encodeURIComponent(key)}`;

export const api = {
  me: () => call<Me>("GET", "/me"),
  threads: (limit: number) => call<ThreadList>("GET", `/threads?limit=${limit}`),
  titles: () => call<ThreadTitles>("GET", "/threads/titles"),
  archived: (limit: number) => call<ThreadList>("GET", `/threads?archived=true&limit=${limit}`),
  /** `after`: how far the log went when the person chose to. */
  archive: (id: string, after: number) =>
    call<ThreadSummary>("PUT", `${thread(id)}/archived`, { after }),
  unarchive: (id: string) => call<ThreadSummary>("DELETE", `${thread(id)}/archived`),
  thread: (id: string) => call<ThreadSummary>("GET", thread(id)),
  name: (id: string, body: Naming) => call<ThreadNames>("PATCH", thread(id), body),
  messages: (id: string, before?: string) =>
    call<MessagePage>("GET", `${thread(id)}/messages${before ? `?before=${before}` : ""}`),
  message: (id: string, message: string) =>
    call<Message>("GET", `${thread(id)}/messages/${message}`),
  references: (id: string) => call<{ references: Reference[] }>("GET", `${thread(id)}/references`),
  needsYou: () => call<NeedsYou>("GET", "/open?needs=you"),
  calendarDay: (date: string) =>
    call<CalendarDay>("GET", `/calendar/days/${encodeURIComponent(date)}`),
  finished: (day: string) => call<DoneDay>("GET", `/done?day=${encodeURIComponent(day)}`),
  owing: () => call<Owing>("GET", "/open?needs=bot"),
  nudge: (id: string) => call<Owed>("POST", `/owed/${encodeURIComponent(id)}/nudge`),
  open: (id: string) => call<OpenCards>("GET", `${thread(id)}/open`),
  records: (id: string) => call<{ records: ThreadRecord[] }>("GET", `${thread(id)}/records`),
  links: (id: string) => call<{ links: ThreadLink[] }>("GET", `${thread(id)}/links`),
  start: (body: Sending & { record?: RecordName }) => call<Message>("POST", "/threads", body),
  reply: (id: string, body: Sending) => call<Message>("POST", `${thread(id)}/messages`, body),
  stop: (id: string, message: string) =>
    call<Message>("POST", `${thread(id)}/messages/${message}/stop`),
  read: (id: string, cursor: number) => call<void>("PUT", `${thread(id)}/read`, { cursor }),
  search: (q: string, withArchived: boolean) =>
    call<{ hits: (SearchHit | PadHit)[] }>(
      "GET",
      `/search?q=${encodeURIComponent(q)}${withArchived ? "" : "&archived=false"}`,
    ),
  answer: (request: string, body: Answering) =>
    call<ApprovalRequest>("POST", `/approvals/${encodeURIComponent(request)}/answer`, body),
  answerAsk: (id: string, body: AskAnswer) =>
    call<Ask>("POST", `/asks/${encodeURIComponent(id)}/answer`, body),
  answerDecisions: (id: string, body: Confirming) =>
    call<Decisions>("POST", `/decisions/${encodeURIComponent(id)}/answer`, body),
  answerStep: (id: string, body: SteppedAnswer) =>
    call<YourStep>("POST", `/steps/${encodeURIComponent(id)}/answer`, body),
  lookAtStep: (id: string, { head: sha, base }: Looked, again: boolean) =>
    call<YourStep>("PUT", `/steps/${encodeURIComponent(id)}/look`, { sha, base, again }),
  mergeStep: (id: string, body: MergingStep) =>
    call<YourStep>("POST", `/steps/${encodeURIComponent(id)}/merge`, body),
  reference: (id: string) => call<DetailedReference>("GET", `/references/${id}`),
  lookAtPull: (id: string, { head: sha, base }: Looked, again: boolean) =>
    call<Reference>("PUT", `/references/${id}/look`, { sha, base, again }),
  mergePull: (id: string, body: Merging) =>
    call<Reference>("POST", `/references/${id}/merge`, body),
  notYet: (id: string, body: NotYet) =>
    call<AllDone>("POST", `/done/${encodeURIComponent(id)}/not-yet`, body),
  recordDone: ({ sheet, id }: RecordName, note: string | null) =>
    call<RecordDone>("POST", "/records/done", { sheet, id, ...(note === null ? {} : { note }) }),
  recordNote: (done: string, note: string) =>
    call<RecordDone>("POST", `/records/done/${done}/note`, { note }),
  withdraw: (request: string, action: string) =>
    call<ApprovalRequest>("POST", `/approvals/${encodeURIComponent(request)}/withdraw`, { action }),
  pad: (key: string, device: string) => call<OpenedPad>("GET", `${pad(key)}?device=${device}`),
  savePad: (key: string, save: PadSave) =>
    call<PadSaved>("PUT", pad(key), save, new Blob([JSON.stringify(save)]).size < MOST_KEPT_ALIVE),
  lockPad: (key: string, device: string, take: boolean) =>
    call<{ lock: PadLock }>("POST", `${pad(key)}/lock`, { device, take }),
  unlockPad: (key: string, device: string) =>
    call<void>("DELETE", `${pad(key)}/lock`, { device }, true),
  sendPad: (key: string, sending: PadSending) => call<PadSent>("POST", `${pad(key)}/send`, sending),
  padDays: (from: string, to: string) =>
    call<{ days: string[] }>("GET", `/pads/days?from=${from}&to=${to}`),
  padTodos: () => call<{ todos: PadTodo[] }>("GET", "/pads/todos"),
  subscribe: (subscription: PushSubscriptionJSON) => call<void>("PUT", "/push", subscription),
  unsubscribe: (endpoint: string) => call<void>("DELETE", "/push", { endpoint }),
};

export const fileUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}`;

/** HTML as a page of its own, apart from the Desk. */
export const viewUrl = (id: string) => `/views/${encodeURIComponent(id)}/`;
export const pageUrl = (id: string) => `/pages/${encodeURIComponent(id)}/`;

/** A file to read on the page. `text` is null when it is not a kind that can be read there. */
export async function readFile(id: string): Promise<{ name: string; text: string | null }> {
  const reply = await ask(fileUrl(id), {});
  const name = nameIn(reply.headers.get("content-disposition"));
  if (!isText(reply.headers.get("content-type") ?? "")) {
    await reply.body?.cancel();
    return { name, text: null };
  }
  try {
    return { name, text: await reply.text() };
  } catch {
    throw new CallFailed("offline", "The file did not arrive whole. Check your connection.");
  }
}

/** Uploads one file as it is. Its own request, so a slow one holds up nothing else. */
export async function upload(file: File): Promise<Attachment> {
  let reply: Response;
  try {
    reply = await fetch(`/api/attachments?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "x-desk": "1", "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new CallFailed("offline", "The upload did not get through.");
  }
  const body = (await reply.json().catch(() => null)) as (Attachment & ApiError) | null;
  if (!reply.ok || !body) {
    throw new CallFailed(
      body?.error ?? "failed",
      body?.message ?? "The upload failed.",
      reply.status,
    );
  }
  return body;
}
