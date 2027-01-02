import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { DayCalendar } from "@/components/DayCalendar.tsx";
import { Icon } from "@/components/Icon.tsx";
import { PadEditor } from "@/components/PadEditor.tsx";
import { PadKeyBar } from "@/components/PadKeyBar.tsx";
import { KeptText, PadLockNotice } from "@/components/PadLock.tsx";
import { SaveBar } from "@/components/SaveBar.tsx";
import { Screen } from "@/components/Screen.tsx";
import {
  DAY,
  TODOS,
  dayKey,
  dayPath,
  daysAfter,
  fullDay,
  isDay,
  nearWords,
  todayIn,
} from "@/lib/days.ts";
import { useDeskState, useNow } from "@/lib/desk-context.ts";
import { LIT_MS } from "@/lib/lit.ts";
import { RETURNS } from "@/lib/needs.ts";
import { useOpenPad } from "@/lib/open-pad.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";

/** Said with the step to the day before or after: the focus stays on the control that was pressed. */
const STEPPED = { stepped: true };

function Day({
  day,
  today,
  line,
  isStepped,
  now,
  events,
  onToday,
}: {
  day: string;
  today: string;
  /** The line to go to and mark, from 1. */
  line: number | null;
  isStepped: boolean;
  now: number;
  /** What is on that day. Nothing gives it yet. */
  events?: ReactNode;
  /** Today can have become another day since this was opened. */
  onToday: () => void;
}) {
  const navigate = useNavigate();
  const { pad, state } = useOpenPad(dayKey(day));
  const isCoarse = useCoarsePointer();
  const [isTyping, setIsTyping] = useState(false);
  const [lit, setLit] = useState<number | null>(line);
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const isReady = state.state === "ready";
  const { reading, lock } = state;

  // Once it is there: to the line that was asked for, or ready to type. What changes later must not
  // move the cursor.
  const isPut = useRef(false);
  useEffect(() => {
    if (!isReady || isPut.current) {
      return;
    }
    isPut.current = true;
    // The person was quicker, and is in the calendar.
    if (document.querySelector(":popover-open")) {
      return;
    }
    const { outline, reading: why } = pad.state();
    const found = line === null ? undefined : outline.lines[line - 1];
    if (found) {
      if (!why && !isCoarse) {
        const end = found.text.length;
        pad.goTo({ line: found.id, from: end, to: end });
      }
      scroller.current
        ?.querySelector(`[data-row="${found.id}"]`)
        ?.scrollIntoView({ block: "center" });
      return;
    }
    const isEmpty = outline.lines.every(({ text, marks }) => !text && !marks);
    // A phone would put its keyboard over what there is to read.
    if (!why && (isEmpty || !(isCoarse || isStepped))) {
      pad.goTo();
    }
  }, [isReady, pad, line, isCoarse, isStepped]);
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
      // It may be far above the line that was typed in.
      notice.current?.focus();
    }
  }, [reading, isTyping]);

  // The bars and a phone's keyboard take room from below, and the line that is typed in stays in view.
  useEffect(() => {
    const box = scroller.current;
    if (!box) {
      return undefined;
    }
    const sizes = new ResizeObserver(() => {
      const { activeElement: at } = document;
      if (at instanceof HTMLTextAreaElement && box.contains(at)) {
        at.closest("li")?.scrollIntoView({ block: "nearest" });
      }
    });
    sizes.observe(box);
    // What it holds as well: a line that takes another row grows below what is in view.
    if (box.firstElementChild) {
      sizes.observe(box.firstElementChild);
    }
    return () => sizes.disconnect();
  }, []);

  const near = nearWords(day, today);
  const step = (days: number) => dayPath(daysAfter(day, days), today);
  const isPhoneTyping = isCoarse && isTyping && !reading;
  return (
    <Screen
      now={now}
      scroller={scroller}
      hasNav={!isPhoneTyping}
      bars={
        isReady && (
          <>
            <SaveBar pad={pad} state={state} onLeave={() => pad.goTo()} />
            {isPhoneTyping && <PadKeyBar pad={pad} />}
          </>
        )
      }
    >
      <header className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 pb-4">
        <div className="min-w-0">
          <p className="section-label">{near ?? "Day"}</p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-lead mt-1 font-extrabold outline-offset-4"
          >
            {fullDay(day)}
          </h1>
        </div>
        <div className="-ml-3 flex shrink-0 items-center gap-1.5 md:ml-0">
          <Link to={step(-1)} state={STEPPED} className="icon-button" aria-label="Previous day">
            <Icon name="back" />
          </Link>
          <Link to={step(1)} state={STEPPED} className="icon-button" aria-label="Next day">
            <Icon name="next" />
          </Link>
          {day !== today && (
            <Link to={DAY} className="pill" onClick={onToday}>
              Today
            </Link>
          )}
          <DayCalendar
            day={day}
            today={today}
            onPick={(to) => {
              if (to === day) {
                pad.goTo();
              } else {
                void navigate(dayPath(to, today));
              }
            }}
          />
          <Link to={TODOS} state={RETURNS} className="pill px-3" aria-label="Open todos">
            <Icon name="sent" size={20} />
            Todos
          </Link>
        </div>
      </header>
      {events && (
        <section aria-label="Events" className="pb-4">
          {events}
        </section>
      )}
      <PadLockNotice ref={notice} pad={pad} state={state} onFocus={() => setIsTyping(false)} />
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
        <>
          <PadEditor
            pad={pad}
            state={state}
            lit={lit}
            onTyping={setIsTyping}
            onEscape={() => heading.current?.focus({ preventScroll: true })}
          />
          <p className="text-label text-muted min-h-5 pt-3 pl-7">
            {lock?.mine && !reading && "Editing here"}
          </p>
        </>
      )}
    </Screen>
  );
}

/**
 * Today in the Desk's time zone, as it was when the screen was opened or last came back into view.
 * At midnight the page that is typed in stays what it is.
 */
function useToday(zone: string) {
  const [today, setToday] = useState(() => todayIn(zone, Date.now()));
  const look = useCallback(() => setToday(todayIn(zone, Date.now())), [zone]);
  useEffect(() => {
    const onVisibility = () => document.visibilityState === "visible" && look();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [look]);
  return { today, look };
}

function Days({ zone }: { zone: string }) {
  const { day: named } = useParams();
  const [params] = useSearchParams();
  const now = useNow();
  const { today, look } = useToday(zone);
  const { key, state } = useLocation() as { key: string; state: unknown };
  const isStepped = typeof state === "object" && state !== null && "stepped" in state;
  if (named !== undefined && !isDay(named)) {
    return <Navigate to={DAY} replace />;
  }
  const day = named ?? today;
  const line = Number(params.get("line"));
  const wanted = Number.isInteger(line) && line > 0 ? line : null;
  return (
    <Day
      // Another line of the same day is gone to as if the day was opened.
      key={`${day} ${wanted ? key : ""}`}
      day={day}
      today={today}
      line={wanted}
      isStepped={isStepped}
      now={now}
      onToday={look}
    />
  );
}

/** The day screen: a page to type into for each day. It is there where the Desk has pads. */
export function DayPage() {
  const { me } = useDeskState();
  const now = useNow();
  if (!me) {
    return (
      <Screen now={now}>
        <p role="status" className="text-muted">
          Loading
        </p>
      </Screen>
    );
  }
  return me.pads.on ? <Days zone={me.pads.time_zone} /> : <Navigate to="/chat" replace />;
}
