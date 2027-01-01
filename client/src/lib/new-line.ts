import type { Message } from "@opsbot-desk/server/api";
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";

/** How far below the top of the conversation the line comes to rest. */
const ABOVE = 14;

/** Grows with each message, step and answer, and not when a page is only read again. */
const saidIn = (messages: Message[]) =>
  messages.reduce(
    (sum, { run, landed }) => sum + 1 + (run?.steps.length ?? 0) + (landed === null ? 0 : 1),
    0,
  );

/**
 * Keeps the line above the first unread message near the top of the conversation, from when the
 * thread opens until the person does something there. What takes its height late, such as a picture,
 * would move it otherwise. Where everything from the line on fits, its place is the end.
 */
export function useNewLine(
  thread: string,
  scrollerRef: RefObject<HTMLDivElement | null>,
  /** Whether the end is in view. Set here when the line is put in its place. */
  atEndRef: RefObject<boolean>,
) {
  const line = useRef<HTMLLIElement>(null);
  /** The thread whose line is held in place. Null once it no longer is. */
  const held = useRef<string | null>(null);
  /** How it was left: a scroll that did not come from here, nor from a change of size, is the person's. */
  const left = useRef<{ top: number; height: number; room: number; said: number } | null>(null);

  const put = useCallback(
    (said: number) => {
      const box = scrollerRef.current;
      if (!held.current || !box || !line.current) {
        return;
      }
      box.scrollTop +=
        line.current.getBoundingClientRect().top - box.getBoundingClientRect().top - ABOVE;
      const { scrollTop: top, scrollHeight: height, clientHeight: room } = box;
      atEndRef.current = height - top - room < 2;
      left.current = { top, height, room, said };
    },
    [scrollerRef, atEndRef],
  );

  const release = useCallback(() => {
    held.current = null;
  }, []);

  /** After a render. Before the one that keeps the end in view. */
  const settle = useCallback(
    (messages: Message[]) => {
      const said = saidIn(messages);
      // Whoever has the end in view goes on following it.
      if (left.current && left.current.said !== said && atEndRef.current) {
        release();
      }
      put(said);
    },
    [put, release, atEndRef],
  );

  /** On a scroll. Whether it was this that scrolled. */
  const wasOwn = useCallback((): boolean => {
    const box = scrollerRef.current;
    const last = left.current;
    if (!held.current || !box || !last) {
      return false;
    }
    const isSameSize = box.scrollHeight === last.height && box.clientHeight === last.room;
    if (isSameSize && Math.abs(box.scrollTop - last.top) > 1) {
      release();
    }
    return held.current !== null;
  }, [scrollerRef, release]);

  useLayoutEffect(() => {
    held.current = thread;
    left.current = null;
    const box = scrollerRef.current;
    if (!box) {
      return;
    }
    const sizes = new ResizeObserver(() => put(left.current?.said ?? 0));
    for (const element of [box, ...box.querySelectorAll(":scope > ol")]) {
      sizes.observe(element);
    }
    return () => sizes.disconnect();
  }, [thread, scrollerRef, put]);

  return { line, held, release, settle, wasOwn };
}
