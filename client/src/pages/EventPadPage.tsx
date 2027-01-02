import type { Annotation, DayEvent, PadEvent } from "@opsbot-desk/server/api";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { CodeWords } from "@/components/Code.tsx";
import { Join } from "@/components/DayEvents.tsx";
import { Icon } from "@/components/Icon.tsx";
import { PadPart, PadsOff } from "@/components/PadPart.tsx";
import { Screen } from "@/components/Screen.tsx";
import { pageAddress } from "@/lib/address.ts";
import { hoursOn, startsAt, useCalendarDay } from "@/lib/calendar.ts";
import {
  FROM_DAY,
  FRONT,
  dayPath,
  eventKey,
  fullDay,
  isDay,
  nearWords,
  shortDay,
  todayIn,
} from "@/lib/days.ts";
import { useDeskState, useNow } from "@/lib/desk-context.ts";
import { useOpenPad } from "@/lib/open-pad.ts";

/** The way to the day of an event. It is a step back when the person came from there. */
function ToDay({ day, today }: { day: string; today: string }) {
  const { state } = useLocation() as { state: Record<string, unknown> | null };
  const navigate = useNavigate();
  const onClick = (event: MouseEvent) => {
    const isHere = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
    if (isHere && state?.[FROM_DAY] === day) {
      event.preventDefault();
      void navigate(-1);
    }
  };
  return (
    <Link
      to={dayPath(day, today)}
      onClick={onClick}
      className="min-h-tap text-hint -mt-2 -ml-1 inline-flex items-center gap-1 pr-3 font-semibold"
    >
      <Icon name="back" />
      {nearWords(day, today) ?? shortDay(day, today)}
    </Link>
  );
}

/** What was attached to the event, as it was given. Only the address of a page on the web is a link. */
export function Annotations({ all }: { all: Annotation[] }) {
  if (all.length === 0) {
    return null;
  }
  return (
    <dl
      aria-label="About this event"
      className="text-hint mt-3 grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-4 gap-y-1"
    >
      {all.map(({ label, value }) => {
        const link = pageAddress(value);
        return (
          <div key={label} className="col-span-2 grid grid-cols-subgrid items-baseline">
            <dt className="text-muted [overflow-wrap:anywhere]">
              <CodeWords text={label} />
            </dt>
            <dd className="font-semibold [overflow-wrap:anywhere]">
              {link ? (
                <a
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={link.href}
                  className="decoration-control hover:decoration-ink relative underline underline-offset-[0.2em] after:absolute after:-inset-x-1 after:-inset-y-1.5"
                >
                  {value}
                </a>
              ) : (
                <CodeWords text={value} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** What the page shows of an event: as the calendar has it now, or as its pad kept it. */
function shownOf(event: DayEvent | null, kept: PadEvent | undefined, day: string) {
  const isCancelled = event?.cancelled ?? kept?.cancelled ?? false;
  if (event && !isCancelled) {
    return { title: event.title, hours: hoursOn(day, event), join: event.join, isCancelled };
  }
  const start = kept?.start ?? event?.start;
  return {
    title: kept?.title ?? event?.title ?? "",
    hours: start ? startsAt(start) : null,
    join: null,
    isCancelled,
  };
}

function EventPad({
  id,
  day: asked,
  line,
  zone,
}: {
  id: string;
  /** The day in the address. */
  day: string;
  line: number | null;
  zone: string;
}) {
  const now = useNow();
  const today = todayIn(zone, now);
  const key = eventKey(id);
  const { pad, state } = useOpenPad(key);
  const isReady = state.state === "ready";
  // An event that moved has its pad on the new day.
  const day = state.pad?.day ?? asked;
  const calendar = useCalendarDay(day);
  const there =
    (calendar.day?.on && calendar.day.events.find((event) => event.pad?.key === key)) || null;
  /** It can go from the day while the first words are typed, and they are still for it. */
  const [seen, setSeen] = useState<DayEvent | null>(there);
  if (there && there !== seen) {
    setSeen(there);
  }
  useEffect(() => {
    if (seen) {
      const { calendar: of, id: event, start, title } = seen;
      pad.isFor({ calendar: of, event, start, title });
    }
  }, [pad, seen]);

  const kept = state.pad?.event;
  const { title, hours, join, isCancelled } = shownOf(there ?? (kept ? null : seen), kept, day);
  const isKnown = kept !== undefined || seen !== null;
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [bars, setBars] = useState<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [isPhoneTyping, setIsPhoneTyping] = useState(false);
  const toHeading = useCallback(() => heading.current?.focus({ preventScroll: true }), []);
  // What had the focus is on the screen that was left.
  useEffect(toHeading, [toHeading]);
  return (
    <Screen
      now={now}
      scroller={scroller}
      bars={<div ref={setBars} className="empty:hidden" />}
      hasNav={!isPhoneTyping}
    >
      <ToDay day={day} today={today} />
      <header className="pb-4">
        <div className="flex justify-between gap-3">
          <p className="section-label shrink-0">Event notes</p>
          <p className="text-label text-muted min-w-0 truncate">{status}</p>
        </div>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-[min(14rem,100%)] flex-1">
            <h1
              ref={heading}
              tabIndex={-1}
              className="text-lead font-extrabold [overflow-wrap:anywhere] outline-none"
            >
              {isKnown ? title || <span className="text-muted">No title</span> : "An event"}
            </h1>
            <p className="text-hint text-muted">
              {fullDay(day)}
              {hours && `, ${hours}`}
            </p>
            {isCancelled && <p className="text-hint font-semibold">Cancelled</p>}
          </div>
          {join && <Join title={title} join={join} />}
        </div>
        <Annotations all={kept?.annotations ?? []} />
      </header>
      {isKnown || !isReady ? (
        <PadPart
          pad={pad}
          state={state}
          called="These notes"
          takesCursor
          line={line}
          scroller={scroller}
          bars={bars}
          onStatus={setStatus}
          onPhoneTyping={setIsPhoneTyping}
          onEscape={toHeading}
        />
      ) : (
        <p role="status" className="text-hint text-muted">
          {calendar.day === null && !calendar.failed
            ? "Opening"
            : "The calendar has no such event on this day, and there are no notes for it."}
        </p>
      )}
    </Screen>
  );
}

/** The pad of one event, which its row on the front page leads to. */
export function EventPadPage() {
  const { me } = useDeskState();
  const now = useNow();
  const { pad = "" } = useParams();
  const [params] = useSearchParams();
  const { key: visit } = useLocation();
  if (!me) {
    return (
      <Screen now={now}>
        <p role="status" className="text-muted">
          Loading
        </p>
      </Screen>
    );
  }
  const { on, wanted, why, time_zone: zone } = me.pads;
  const today = todayIn(zone, now);
  const named = params.get("day") ?? "";
  const day = isDay(named) ? named : today;
  if (!on && wanted && why) {
    return (
      <Screen now={now}>
        <ToDay day={day} today={today} />
        <PadsOff why={why} />
      </Screen>
    );
  }
  if (!on || !/^[\w-]+$/u.test(pad)) {
    return <Navigate to={FRONT} replace />;
  }
  const wantedLine = Number(params.get("line"));
  const line = Number.isInteger(wantedLine) && wantedLine > 0 ? wantedLine : null;
  return (
    <EventPad
      // Another visit to a line of the same pad goes there as if it was opened.
      key={`${pad} ${line === null ? "" : visit}`}
      id={pad}
      day={day}
      line={line}
      zone={zone}
    />
  );
}
