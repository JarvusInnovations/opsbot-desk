import type { Attachment } from "@opsbot-desk/server/api";
import { isReadable } from "./file.ts";

/*
 * What is open over the chat. It is in the address, so the phone's Back button closes it and a
 * reload keeps it: `?picture=<id>`.
 */

const KINDS = ["file", "picture", "html", "page"] as const;

export interface Opened {
  kind: (typeof KINDS)[number];
  id: string;
}

/** Said with each link that opens something, so closing knows there is a chat to go back to. */
export const OPENED_HERE = { openedHere: true };

export const wasOpenedHere = (state: unknown): boolean =>
  typeof state === "object" && state !== null && "openedHere" in state;

export function openedIn(params: URLSearchParams): Opened | null {
  for (const kind of KINDS) {
    const id = params.get(kind);
    // It becomes part of an address, so it has to be an id and nothing else.
    if (id !== null && /^[0-9a-f]{20}$/u.test(id)) {
      return { kind, id };
    }
  }
  return null;
}

/** The same address with this open and nothing else, or with nothing open. */
export function withOpened(params: URLSearchParams, opened: Opened | null): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const kind of KINDS) {
    next.delete(kind);
  }
  if (opened) {
    next.set(opened.kind, opened.id);
  }
  return next;
}

/** How an attachment is shown. Null: it is a download. */
export function kindOf(file: Attachment): Opened["kind"] | null {
  if (file.image) {
    return "picture";
  }
  if (/\.html?$/iu.test(file.name)) {
    return "html";
  }
  return isReadable(file) ? "file" : null;
}

/**
 * Goes back from a framed page to the chat. Links followed inside the frame are in the history as
 * well, and a plain step back would only undo one of those. False where the browser cannot name the
 * entry before this one: then nothing was done.
 */
export function leaveFrame(): boolean {
  const { navigation } = window as {
    navigation?: {
      currentEntry: { index: number } | null;
      entries: () => { key: string }[];
      traverseTo: (key: string) => { finished?: Promise<unknown> };
    };
  };
  const before = navigation?.entries()[(navigation.currentEntry?.index ?? 0) - 1];
  if (!navigation || !before) {
    return false;
  }
  navigation.traverseTo(before.key).finished?.catch(() => {});
  return true;
}
