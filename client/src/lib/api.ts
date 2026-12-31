import type {
  ApiError,
  Attachment,
  Me,
  Message,
  MessagePage,
  SearchHit,
  ThreadList,
} from "@opsbot-desk/server/api";

/** A refusal or a failure, in words that can be shown. `offline`: nothing answered at all. */
export class CallFailed extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let reply: Response;
  try {
    reply = await fetch(`/api${path}`, {
      method,
      headers: {
        "x-desk": "1",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new CallFailed("offline", "The Desk did not answer. Check your connection.");
  }
  if (!reply.ok) {
    const error = (await reply.json().catch(() => null)) as ApiError | null;
    throw new CallFailed(
      error?.error ?? "failed",
      error?.message ?? "The Desk could not do that.",
      reply.status,
    );
  }
  return (reply.status === 204 ? undefined : await reply.json()) as T;
}

export interface Sending {
  text: string;
  files: string[];
  key: string;
  replaces?: string;
}

const thread = (id: string) => `/threads/${encodeURIComponent(id)}`;

export const api = {
  me: () => call<Me>("GET", "/me"),
  threads: (limit: number) => call<ThreadList>("GET", `/threads?limit=${limit}`),
  messages: (id: string, before?: string) =>
    call<MessagePage>("GET", `${thread(id)}/messages${before ? `?before=${before}` : ""}`),
  message: (id: string, message: string) =>
    call<Message>("GET", `${thread(id)}/messages/${message}`),
  start: (body: Sending) => call<Message>("POST", "/threads", body),
  reply: (id: string, body: Sending) => call<Message>("POST", `${thread(id)}/messages`, body),
  stop: (id: string, message: string) =>
    call<Message>("POST", `${thread(id)}/messages/${message}/stop`),
  read: (id: string, cursor: number) => call<void>("PUT", `${thread(id)}/read`, { cursor }),
  search: (q: string) => call<{ hits: SearchHit[] }>("GET", `/search?q=${encodeURIComponent(q)}`),
  subscribe: (subscription: PushSubscriptionJSON) => call<void>("PUT", "/push", subscription),
  unsubscribe: (endpoint: string) => call<void>("DELETE", "/push", { endpoint }),
};

export const fileUrl = (id: string) => `/api/attachments/${id}`;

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
