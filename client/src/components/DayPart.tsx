import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { useCalendarDay } from "@/lib/calendar.ts";
import { dayKey, dayPath } from "@/lib/days.ts";
import { useOpenPad } from "@/lib/open-pad.ts";
import type { OpenPad } from "@/lib/pads.ts";
import { DayEvents } from "./DayEvents.tsx";
import { DayHeader } from "./DayHeader.tsx";
import { type OfPad, PadPart, PadsOff } from "./PadPart.tsx";

/** The pad of one day. For another day it is another one. */
function DayPad({
  day,
  onPad,
  ...part
}: OfPad & {
  day: string;
  /** Gets the pad, for the header to put the cursor in it. */
  onPad: (pad: OpenPad) => void;
  onStatus: (status: string | null) => void;
  onEscape: () => void;
}) {
  const { pad, state } = useOpenPad(dayKey(day));
  useEffect(() => {
    onPad(pad);
  }, [pad, onPad]);
  return <PadPart {...part} pad={pad} state={state} called="This day" />;
}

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
