import type { ThreadLink } from "@opsbot-desk/server/api";
import { type ThreadPlace, withTitles } from "@opsbot-desk/server/threads";
import { createContext, useContext, useSyncExternalStore } from "react";
import { DeskContext } from "./desk-context.ts";

/* Other chats that are named in the words of one: `thread:<id>`, or the address of one on this Desk. */

/** What the open chat knows of the others it names. `links` is null until that is known. */
export const ThreadLinksContext = createContext<{
  thread: string | null;
  links: ReadonlyMap<string, ThreadLink> | null;
}>({ thread: null, links: null });

const PATH = /^\/chat\/(?<thread>[0-9a-f]{20})$/u;
const MESSAGE = /^[0-9a-f]{20}$/u;

/** The chat that an address leads to, when it is one of this Desk's own. */
export function threadAt(
  address: string,
  origin = globalThis.location?.origin,
): ThreadPlace | null {
  if (!origin || !URL.canParse(address)) {
    return null;
  }
  const url = new URL(address);
  const thread = url.origin === origin ? PATH.exec(url.pathname)?.groups?.thread : undefined;
  const message = url.searchParams.get("at") ?? url.searchParams.get("m") ?? "";
  return thread ? { thread, message: MESSAGE.test(message) ? message : null } : null;
}

/** Where a chip leads. It opens an archived chat as well, and leaves it archived. */
export const linkTo = ({ id, messages }: ThreadLink, message: string | null): string =>
  `/chat/${id}${message && messages.includes(message) ? `?at=${message}` : ""}`;

const never = () => () => {};
const nothing = () => null;

/**
 * Words for where there can be no link, such as the name of a control or a row that is one itself: each
 * chat by its title.
 */
export function useInWords(): (text: string) => string {
  const { links } = useContext(ThreadLinksContext);
  const desk = useContext(DeskContext);
  const state = useSyncExternalStore(
    desk?.subscribe ?? never,
    desk?.state ?? nothing,
    desk?.state ?? nothing,
  );
  return (text) =>
    withTitles(text, (id) => {
      const known =
        links?.get(id) ??
        state?.thread?.links?.find((link) => link.id === id) ??
        state?.list?.threads.find((row) => row.id === id) ??
        state?.archive?.threads.find((row) => row.id === id);
      return known?.title ?? (links ? null : "another thread");
    });
}
