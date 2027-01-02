import type { PadTodo, ThreadTitle, ThreadTitles } from "@opsbot-desk/server/api";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api.ts";
import { useDeskState } from "./desk-context.ts";

/* What opens the quick jump, and what it looks through. */

/** Opens it. */
export const QuickJumpContext = createContext<() => void>(() => {});
export const useQuickJump = () => useContext(QuickJumpContext);

/** Whether the command key is the one for shortcuts here. An iPad calls itself a Mac. */
export const isApple = (platform = navigator.platform): boolean =>
  /Mac|iP(?:hone|ad|od)/u.test(platform);

/** The keys as they are written here. */
export const JUMP_KEYS = isApple() ? "⌘K" : "Ctrl+K";

type Keys = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** Cmd+K on a Mac and Ctrl+K elsewhere, with no other key held. */
export function isJumpKey(event: Keys, apple = isApple()): boolean {
  const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
  const isHeld = apple ? metaKey && !ctrlKey : ctrlKey && !metaKey;
  // A keyboard of another alphabet has another letter on that key.
  const isK = key.toLowerCase() === "k" || (code === "KeyK" && !/^[a-z]$/iu.test(key));
  return isHeld && !altKey && !shiftKey && isK;
}

/**
 * Hears the shortcut before anything on the page does, so no box and no editor has to leave it alone,
 * and while it is open Escape as well, which means something else to the screen below.
 */
export function useJumpKeys(isOpen: boolean, toggle: () => void, close: () => void): void {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (isJumpKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      // Held down it would come and go. A question that is open is answered first.
      if (!event.repeat && !document.querySelector('[role="alertdialog"][open]')) {
        toggle();
      }
    } else if (isOpen && event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", hear, { capture: true });
    return () => window.removeEventListener("keydown", hear, { capture: true });
  }, []);
}

/** Every chat. What the chat list says counts where it is the newer of the two. */
export function withList(
  titles: ThreadTitles | null,
  list:
    | (Pick<ThreadTitles, "as_of"> & {
        threads: (Omit<ThreadTitle, "archived"> & { archived: unknown })[];
      })
    | null,
): ThreadTitle[] {
  const known = new Map(titles?.threads.map((chat) => [chat.id, chat]));
  if (list && list.as_of >= (titles?.as_of ?? 0)) {
    for (const { id, title, icon, updated_at, cursor, archived } of list.threads) {
      known.set(id, { id, title, icon, updated_at, cursor, archived: Boolean(archived) });
    }
  }
  return [...known.values()];
}

/** All chats by title: asked for once the page is up, each time it is opened, and while it is open. */
export function useTitles(isOpen: boolean): ThreadTitle[] {
  const { list } = useDeskState();
  const [titles, setTitles] = useState<ThreadTitles | null>(null);
  /** The list they go with. While it is closed, one is as good as another. */
  const asOf = list && (isOpen ? list.as_of : 0);
  const isAsked = useRef(false);
  useEffect(() => {
    // Closing it asks for nothing.
    if (asOf === null || (!isOpen && isAsked.current)) {
      return undefined;
    }
    isAsked.current = true;
    let isCurrent = true;
    api.titles().then(
      (found) => isCurrent && setTitles(found),
      // What is known stays, and the chat list is there as well.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [isOpen, asOf]);
  return useMemo(() => withList(titles, list), [titles, list]);
}

/** The open todos of all pads, asked for each time it is opened. */
export function useOpenTodos(isWanted: boolean): PadTodo[] {
  const [todos, setTodos] = useState<PadTodo[]>([]);
  useEffect(() => {
    if (!isWanted) {
      return undefined;
    }
    let isCurrent = true;
    api.padTodos().then(
      (found) => isCurrent && setTodos(found.todos),
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [isWanted]);
  return todos;
}
