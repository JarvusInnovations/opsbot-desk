import { type RefObject, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LIT_MS } from "@/lib/lit.ts";
import type { OpenPad, PadState } from "@/lib/pads.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";
import { PadEditor } from "./PadEditor.tsx";
import { PadKeyBar } from "./PadKeyBar.tsx";
import { KeptText, PadLockNotice } from "./PadLock.tsx";
import { PadSend } from "./PadSend.tsx";
import { SaveBar } from "./SaveBar.tsx";

export interface OfPad {
  /** The line to go to and mark, from 1. */
  line: number | null;
  /** What scrolls around the pad. */
  scroller: RefObject<HTMLElement | null>;
  /** The place for the bars, which stay in view under what scrolls. */
  bars: HTMLElement | null;
  /** Whether a phone's keyboard takes the room. */
  onPhoneTyping: (isTyping: boolean) => void;
}

/** The editor of one pad, with its bars. For another pad it is another one. */
export function PadPart({
  pad,
  state,
  called,
  takesCursor = false,
  line,
  scroller,
  bars,
  onStatus,
  onPhoneTyping,
  onEscape,
}: OfPad & {
  pad: OpenPad;
  state: PadState;
  /** What did not load, when it did not. */
  called: string;
  /** The page is about it alone, so the cursor goes into it. On a phone its keyboard would cover it. */
  takesCursor?: boolean;
  /** A word or two on who may type. */
  onStatus: (status: string | null) => void;
  onEscape: () => void;
}) {
  const isCoarse = useCoarsePointer();
  const [isTyping, setIsTyping] = useState(false);
  const [lit, setLit] = useState<number | null>(line);
  const box = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const isReady = state.state === "ready";
  const { reading, lock } = state;

  // Once it is there, to the line that was asked for. Without one the cursor is put in the pad only
  // where the page is about it alone.
  const isPut = useRef(false);
  useEffect(() => {
    if (!isReady || isPut.current) {
      return;
    }
    isPut.current = true;
    const { outline, reading: why } = pad.state();
    const found = line === null ? undefined : outline.lines[line - 1];
    // The person was quicker, and is in the calendar.
    if (document.querySelector(":popover-open")) {
      return;
    }
    if (!found) {
      if (takesCursor && !why && !isCoarse) {
        pad.goTo();
      }
      return;
    }
    if (!why && !isCoarse) {
      const end = found.text.length;
      pad.goTo({ line: found.id, from: end, to: end });
    }
    box.current?.querySelector(`[data-row="${found.id}"]`)?.scrollIntoView({ block: "center" });
  }, [isReady, pad, line, isCoarse, takesCursor]);
  useEffect(() => {
    if (!isReady || lit === null) {
      return undefined;
    }
    const timer = setTimeout(() => setLit(null), LIT_MS);
    return () => clearTimeout(timer);
  }, [isReady, lit]);

  // The line that had the focus can no longer be typed in.
  useEffect(() => {
    if (reading && isTyping && document.activeElement === document.body) {
      notice.current?.focus();
    }
  }, [reading, isTyping]);

  // The bars and a phone's keyboard take room from below, and the line with the focus stays in view.
  useEffect(() => {
    const around = scroller.current;
    const mine = box.current;
    if (!around || !mine) {
      return undefined;
    }
    const sizes = new ResizeObserver(() => {
      const { activeElement: at } = document;
      const isLine = at?.matches("textarea, [data-choose], [data-drop]") && mine.contains(at);
      if (isLine) {
        (at?.closest("li") ?? at)?.scrollIntoView({ block: "nearest" });
      }
    });
    sizes.observe(around);
    // What it holds as well: a line that takes another row grows below what is in view.
    sizes.observe(mine);
    return () => sizes.disconnect();
  }, [scroller]);

  const status = reading ? "Read only" : lock?.mine ? "Editing here" : null;
  useEffect(() => {
    onStatus(status);
    return () => onStatus(null);
  }, [onStatus, status]);
  const isPhoneTyping = isCoarse && isTyping && !reading;
  useEffect(() => {
    onPhoneTyping(isPhoneTyping);
    return () => onPhoneTyping(false);
  }, [onPhoneTyping, isPhoneTyping]);

  return (
    <div ref={box}>
      <KeptText pad={pad} state={state} />
      {state.state === "loading" && (
        <p role="status" className="text-hint text-muted">
          Opening
        </p>
      )}
      {state.state === "failed" && (
        <div role="alert">
          <p>
            {called} did not load. {state.problem}
          </p>
          <button type="button" className="pill mt-2" onClick={() => void pad.load()}>
            Try again
          </button>
        </div>
      )}
      {isReady && (
        <PadEditor pad={pad} state={state} lit={lit} onTyping={setIsTyping} onEscape={onEscape} />
      )}
      {isReady &&
        bars &&
        createPortal(
          <>
            <PadLockNotice
              ref={notice}
              pad={pad}
              state={state}
              onFocus={() => setIsTyping(false)}
            />
            <SaveBar pad={pad} state={state} onLeave={() => pad.goTo()} />
            {isPhoneTyping && <PadKeyBar pad={pad} />}
            <PadSend pad={pad} state={state} />
          </>,
          bars,
        )}
    </div>
  );
}

/** Why there is no pad, where the deployment means to have them. A Desk without any says nothing. */
export const PadsOff = ({ why }: { why: string }) => (
  <p role="status" className="text-hint text-muted py-2 [overflow-wrap:anywhere]">
    Your pad is not here now. {why}
  </p>
);
