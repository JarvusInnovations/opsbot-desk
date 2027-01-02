import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import type { useCalendarDay } from "@/lib/calendar.ts";
import { dayKey, dayPath } from "@/lib/days.ts";
import { LIT_MS } from "@/lib/lit.ts";
import { useOpenPad } from "@/lib/open-pad.ts";
import type { OpenPad } from "@/lib/pads.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";
import { DayEvents } from "./DayEvents.tsx";
import { DayHeader } from "./DayHeader.tsx";
import { PadEditor } from "./PadEditor.tsx";
import { PadKeyBar } from "./PadKeyBar.tsx";
import { KeptText, PadLockNotice } from "./PadLock.tsx";
import { PadSend } from "./PadSend.tsx";
import { SaveBar } from "./SaveBar.tsx";

interface OfPad {
  /** The line to go to and mark, from 1. */
  line: number | null;
  /** What scrolls around the pad. */
  scroller: RefObject<HTMLElement | null>;
  /** The place for the bars, which stay in view under what scrolls. */
  bars: HTMLElement | null;
  /** Whether a phone's keyboard takes the room. */
  onPhoneTyping: (isTyping: boolean) => void;
}

/** The pad of one day. For another day it is another one. */
function DayPad({
  day,
  line,
  scroller,
  bars,
  onPad,
  onStatus,
  onPhoneTyping,
  onEscape,
}: OfPad & {
  day: string;
  /** Gets the pad, for the header to put the cursor in it. */
  onPad: (pad: OpenPad) => void;
  onStatus: (status: string | null) => void;
  onEscape: () => void;
}) {
  const { pad, state } = useOpenPad(dayKey(day));
  const isCoarse = useCoarsePointer();
  const [isTyping, setIsTyping] = useState(false);
  const [lit, setLit] = useState<number | null>(line);
  const box = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const isReady = state.state === "ready";
  const { reading, lock } = state;

  useEffect(() => {
    onPad(pad);
  }, [pad, onPad]);

  // Once it is there, to the line that was asked for. Without one the cursor is not put in the pad: the
  // page is not about it alone, and a phone's keyboard would cover the rest.
  const isPut = useRef(false);
  useEffect(() => {
    if (!isReady || isPut.current) {
      return;
    }
    isPut.current = true;
    const { outline, reading: why } = pad.state();
    const found = line === null ? undefined : outline.lines[line - 1];
    // The person was quicker, and is in the calendar.
    if (!found || document.querySelector(":popover-open")) {
      return;
    }
    if (!why && !isCoarse) {
      const end = found.text.length;
      pad.goTo({ line: found.id, from: end, to: end });
    }
    box.current?.querySelector(`[data-row="${found.id}"]`)?.scrollIntoView({ block: "center" });
  }, [isReady, pad, line, isCoarse]);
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

  // The bars and a phone's keyboard take room from below, and the line that is typed in stays in view.
  useEffect(() => {
    const around = scroller.current;
    const mine = box.current;
    if (!around || !mine) {
      return undefined;
    }
    const sizes = new ResizeObserver(() => {
      const { activeElement: at } = document;
      if (at instanceof HTMLTextAreaElement && mine.contains(at)) {
        at.closest("li")?.scrollIntoView({ block: "nearest" });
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
          <p>This day did not load. {state.problem}</p>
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

/**
 * The day on the front page: which one it is and the ways to the others, its meetings where a calendar
 * is set, and its pad where there are pads.
 */
export function DayPart({
  day,
  today,
  onToday,
  calendar,
  hasPads,
  padsOff,
  visit,
  now,
  ...ofPad
}: OfPad & {
  day: string;
  today: string;
  /** Which day is today by now. */
  onToday: () => string;
  calendar: ReturnType<typeof useCalendarDay>;
  hasPads: boolean;
  padsOff: string | null;
  /** Another visit to a line of the same day goes there as if the day was opened. */
  visit: string;
  now: number;
}): ReactNode {
  const navigate = useNavigate();
  const padAt = useRef<OpenPad | null>(null);
  const onPad = useCallback((pad: OpenPad) => {
    padAt.current = pad;
  }, []);
  const part = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  return (
    <div ref={part}>
      <DayHeader
        day={day}
        today={today}
        status={status}
        heading={heading}
        hasTodos={hasPads}
        onToday={(event) => {
          // In another tab it opens there.
          const isHere = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
          if (onToday() === day && isHere) {
            event.preventDefault();
            part.current?.scrollIntoView({ block: "start" });
          }
        }}
        onPick={(to) => {
          if (to !== day) {
            void navigate(dayPath(to, today));
          } else if (hasPads) {
            padAt.current?.goTo();
          }
        }}
      />
      {calendar.day?.on && (
        <div className="pb-5">
          <DayEvents day={calendar.day} failed={calendar.failed} now={now} />
        </div>
      )}
      {padsOff && <PadsOff why={padsOff} />}
      {hasPads && (
        <DayPad
          key={`${day} ${ofPad.line === null ? "" : visit}`}
          {...ofPad}
          day={day}
          onPad={onPad}
          onStatus={setStatus}
          onEscape={() => heading.current?.focus({ preventScroll: true })}
        />
      )}
    </div>
  );
}
