import type { Message } from "@opsbot-desk/server/api";
import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { OpenThread } from "./desk.ts";
import { ABOVE } from "./new-line.ts";

type Unread = OpenThread["unread"];

/** What the button to the latest message goes by, from one look at the conversation to the next. */
export interface Latest {
  /** Whose line New this is about. Undefined until the thread is there. */
  unread: Unread | undefined;
  /** How far the log went when the end was last in view. What landed after that is new below. */
  mark: number;
  /** Whether the line New was in view, or the end was. It is not gone to again. */
  isLineSeen: boolean;
  isShown: boolean;
  count: number;
  /** Where the button goes. */
  to: "line" | "end";
}

export const NOT_LOOKED: Latest = {
  unread: undefined,
  mark: 0,
  isLineSeen: false,
  isShown: false,
  count: 0,
  to: "end",
};

export interface Look {
  messages: Message[];
  unread: Unread;
  /** Whether the line New is further down than what is in view. */
  isLineBelow: boolean;
  isLineThere: boolean;
  /** How far the end is below what is in view, and how much is in view. */
  toEnd: number;
  room: number;
  /** Whether the conversation follows its end. */
  isAtEnd: boolean;
  /** Whether a link still leads elsewhere. What is in view until then was not seen. */
  isOnTheWay: boolean;
}

const newest = (messages: Message[]) =>
  Math.max(0, ...messages.map((message) => message.landed ?? 0));

export function look(last: Latest, now: Look): Latest {
  const { messages, unread, toEnd, room, isAtEnd, isOnTheWay } = now;
  const isOther = last.unread !== unread;
  const isEndSeen = isAtEnd && !isOnTheWay;
  const mark = isOther || isEndSeen ? newest(messages) : last.mark;
  const isLineSeen =
    (!isOther && last.isLineSeen) ||
    (!isOnTheWay && (isAtEnd || (now.isLineThere && !now.isLineBelow)));
  const isLineNext = unread !== null && now.isLineBelow && !isLineSeen;
  const landed = messages.filter(
    (message) => message.author === "bot" && (message.landed ?? 0) > mark,
  ).length;
  const count = landed + (isLineNext ? unread.count : 0);
  return {
    unread,
    mark,
    isLineSeen,
    isShown: toEnd > room || (!isAtEnd && (count > 0 || last.isShown)),
    count,
    to: isLineNext ? "line" : "end",
  };
}

/** Watches how far the latest message is, and goes there. */
export function useLatest({
  scrollerRef,
  lineRef,
  atEndRef,
  thread,
  isOnTheWay,
}: {
  scrollerRef: RefObject<HTMLDivElement | null>;
  lineRef: RefObject<HTMLLIElement | null>;
  atEndRef: RefObject<boolean>;
  thread: OpenThread | null;
  isOnTheWay: () => boolean;
}) {
  const last = useRef(NOT_LOOKED);
  /** Where a scroll that is under way goes. */
  const going = useRef<Latest["to"] | null>(null);
  const [isShown, setShown] = useState(false);
  const [count, setCount] = useState(0);

  /** After whatever can have moved the conversation or its end. */
  const see = () => {
    const box = scrollerRef.current;
    if (!box || thread?.state !== "ready") {
      return;
    }
    const edge = box.getBoundingClientRect().bottom;
    last.current = look(last.current, {
      messages: thread.messages,
      unread: thread.unread,
      isLineThere: lineRef.current !== null,
      isLineBelow: lineRef.current !== null && lineRef.current.getBoundingClientRect().top >= edge,
      toEnd: box.scrollHeight - box.scrollTop - box.clientHeight,
      room: box.clientHeight,
      isAtEnd: atEndRef.current,
      isOnTheWay: isOnTheWay(),
    });
    setShown(last.current.isShown);
    setCount(last.current.count);
  };

  const sized = useEffectEvent(see);
  useLayoutEffect(() => {
    const box = scrollerRef.current;
    if (!box) {
      return;
    }
    const sizes = new ResizeObserver(() => sized());
    for (const element of [box, ...box.querySelectorAll(":scope > ol")]) {
      sizes.observe(element);
    }
    return () => sizes.disconnect();
  }, [scrollerRef]);

  const topOf = (box: HTMLElement, to: Latest["to"]) =>
    to === "line" && lineRef.current
      ? box.scrollTop +
        lineRef.current.getBoundingClientRect().top -
        box.getBoundingClientRect().top -
        ABOVE
      : box.scrollHeight - box.clientHeight;

  /** Goes to the line New, or to the end. Returns the message that is there. */
  const go = (): string | undefined => {
    const box = scrollerRef.current;
    const { to, unread } = last.current;
    last.current = { ...last.current, isLineSeen: true };
    going.current = to;
    box?.scrollTo({
      top: topOf(box, to),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    return to === "line" ? unread?.first : thread?.messages.at(-1)?.id;
  };

  /** The person scrolls, or something else leads elsewhere. */
  const stop = () => {
    going.current = null;
  };

  /** A scroll came to its end. What landed or grew on the way moved the place it goes to. */
  const arrive = () => {
    const box = scrollerRef.current;
    const to = going.current;
    going.current = null;
    if (box && to) {
      box.scrollTop = topOf(box, to);
      atEndRef.current ||= to === "end";
      see();
    }
  };

  return { isShown, count, see, go, stop, arrive };
}
