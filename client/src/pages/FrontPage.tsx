import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router";
import { CurrentItem } from "@/components/CurrentItem.tsx";
import { DayPart } from "@/components/DayPart.tsx";
import { DoneToday, OwedLine } from "@/components/DoneToday.tsx";
import { Icon } from "@/components/Icon.tsx";
import { Nav } from "@/components/Nav.tsx";
import { PadsOff } from "@/components/PadPart.tsx";
import { PresenceLine } from "@/components/PresenceLine.tsx";
import { Screen } from "@/components/Screen.tsx";
import { Then } from "@/components/Then.tsx";
import { FailedChecks } from "@/components/ThisDesk.tsx";
import { useCalendarDay } from "@/lib/calendar.ts";
import { FRONT, isDay, nearWords, shortDay, todayIn } from "@/lib/days.ts";
import { useDesk, useDeskState, useNow } from "@/lib/desk-context.ts";
import { needWords, pathOf, splitPath } from "@/lib/front.ts";
import { needsYou } from "@/lib/needs.ts";
import { scheduledOf } from "@/lib/owed.ts";
import { useKeptPlace } from "@/lib/place.ts";
import { cn } from "@/lib/utils.ts";
import { useWide } from "@/lib/wide.ts";

/** Today in the Desk's time zone. It is looked at each second, so no day is called today that is not. */
function useToday(zone: string) {
  const [today, setToday] = useState(() => todayIn(zone, Date.now()));
  const look = useCallback(() => {
    const now = todayIn(zone, Date.now());
    setToday(now);
    return now;
  }, [zone]);
  useEffect(() => {
    const timer = setInterval(look, 1000);
    // The timers of a hidden page may have stood still.
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [look]);
  return { today, look };
}

/**
 * The day that is shown where the address names none: today, as it was when the person came here or
 * the page last came back into view. At midnight the page that is typed in stays what it is.
 */
function useOpenedDay(zone: string, today: string, visit: string): string {
  const [opened, setOpened] = useState({ visit, day: today });
  let now = opened;
  if (opened.visit !== visit) {
    now = { visit, day: today };
    setOpened(now);
  }
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        setOpened((was) => ({ ...was, day: todayIn(zone, Date.now()) }));
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [zone]);
  return now.day;
}

/** The path and what was done: the first three regions. */
function Path({
  path,
  known,
  now,
  today,
}: {
  path: ReturnType<typeof splitPath> & { count: number };
  /** Whether the list has come. Until then nothing is guessed. */
  known: boolean;
  now: number;
  today: string;
}) {
  const desk = useDesk();
  const { finished, owing } = useDeskState();
  useEffect(() => desk.seeFinished(today), [desk, today]);
  const { current, rest, count } = path;
  /** The first one that was seen here. Any after it took the place of another. */
  const first = useRef<string | null>(null);
  const key = current?.key ?? null;
  const [isNext, setIsNext] = useState(false);
  useEffect(() => {
    if (key !== null && first.current !== null && first.current !== key) {
      setIsNext(true);
    }
    first.current ??= key;
  }, [key]);
  const owed = useMemo(() => owing && needsYou(owing, now), [owing, now]);
  const isToday = finished?.date === today;
  return (
    <>
      <section aria-label="Now" aria-busy={!known} className={cn(!known && "min-h-72")}>
        {current ? (
          <CurrentItem key={current.key} one={current} now={now} isNext={isNext} />
        ) : (
          known && <p className="text-lead py-2 font-semibold">Nothing needs you</p>
        )}
      </section>
      <Then rest={rest} count={count} now={now} />
      <div className="mt-4">
        <DoneToday day={isToday ? finished : null} now={now} />
        <OwedLine items={owed} scheduled={owing ? scheduledOf(owing) : []} now={now} />
      </div>
    </>
  );
}

function Front({
  zone,
  hasPads,
  padsOff,
}: {
  zone: string;
  hasPads: boolean;
  /** Why they are off, where the deployment means to have them. */
  padsOff: string | null;
}) {
  const state = useDeskState();
  const { me, needs, sheets, connected, list, notes } = state;
  const now = useNow();
  const isWide = useWide();
  const [params] = useSearchParams();
  const { key: visit } = useLocation();
  const { today, look } = useToday(zone);
  const opened = useOpenedDay(zone, today, visit);
  const named = params.get("day");
  const isNamed = named !== null && isDay(named);
  const day = isNamed ? named : opened;
  const calendar = useCalendarDay(day);
  const hasCalendar = calendar.day?.on === true;
  const wanted = Number(params.get("line"));
  const line = Number.isInteger(wanted) && wanted > 0 ? wanted : null;

  const [last, setLast] = useState<string | null>(null);
  const all = pathOf(needs ?? [], sheets, now, last !== null && notes[last] ? last : null);
  const path = splitPath(all, last, state);
  const key = path.current?.key ?? null;
  if (key !== last) {
    setLast(key);
  }
  const count = all.filter((one) => !("record" in one && one.record.sent)).length;

  const dayScroller = useRef<HTMLDivElement>(null);
  const [bars, setBars] = useState<HTMLDivElement | null>(null);
  const [isPhoneTyping, setIsPhoneTyping] = useState(false);
  // What is there is shown at once when the person comes back, and a page that is new begins at its top.
  const { scroller, heading, onScroll, onClick } = useKeptPlace(true, all.length);

  if (named !== null && !isNamed) {
    return <Navigate to={FRONT} replace />;
  }
  const isOther = isNamed && day !== today && (hasPads || calendar.day?.on !== false);
  const hasDay = hasPads || hasCalendar;
  const column = "mx-auto w-full max-w-2xl px-[max(1rem,env(safe-area-inset-left))]";
  const left = (
    <div className={cn(column, "pt-4 pb-6 lg:px-8")}>
      <p className="section-label">{isOther ? "Another day" : shortDay(today, today)}</p>
      <h1 ref={heading} tabIndex={-1} className="text-lead mt-1 mb-3 font-extrabold outline-none">
        {isOther ? (nearWords(day, today) ?? shortDay(day, today)) : "Today"}
      </h1>
      <FailedChecks checks={me?.checks ?? []} now={now} />
      {isOther ? (
        <Link to={FRONT} className="pill">
          <Icon name="back" size={18} />
          {needWords(needs ? count : null)}
        </Link>
      ) : (
        <Path path={{ ...path, count }} known={needs !== null} now={now} today={today} />
      )}
      {!hasDay && padsOff && <PadsOff why={padsOff} />}
    </div>
  );
  const right = hasDay && (
    <div className={cn(column, "pt-4 pb-10 lg:px-8", !isWide && "border-line border-t")}>
      <DayPart
        day={day}
        today={today}
        onToday={look}
        calendar={calendar}
        hasPads={hasPads}
        padsOff={padsOff}
        visit={visit}
        now={now}
        line={line}
        scroller={isWide ? dayScroller : scroller}
        bars={bars}
        onPhoneTyping={setIsPhoneTyping}
      />
    </div>
  );
  // The room of a scroll bar is kept, so a long day stands where a short one does.
  const scrolls =
    "relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]";
  const barsPlace = <div ref={setBars} className="empty:hidden" />;
  const pane = (
    <div ref={scroller} className={scrolls} onScroll={onScroll} onClick={onClick}>
      {left}
      {!isWide && right}
    </div>
  );
  return (
    <div className="relative flex h-(--app-height) flex-col overflow-clip">
      <PresenceLine now={now} />
      <main className="contents">
        {/* The left column stays what it is when the other comes or goes: something can be held in it. */}
        <div
          className={cn(
            "grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]",
            isWide && hasDay && "grid-cols-2",
          )}
        >
          <div className="flex min-h-0 min-w-0 flex-col">{pane}</div>
          {isWide && hasDay && (
            <div className="border-line flex min-h-0 min-w-0 flex-col border-l">
              <div ref={dayScroller} className={scrolls} onClick={onClick}>
                {right}
              </div>
              {barsPlace}
            </div>
          )}
        </div>
        {!connected && (
          // Under what scrolls, so nothing moves when it comes and goes.
          <p role="status" className="border-line text-hint border-t px-4 py-1.5 text-center">
            Reconnecting. What you see may be behind.
          </p>
        )}
        {!isWide && barsPlace}
      </main>
      {!isPhoneTyping && (
        <div className="border-line border-t pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
          <div className="mx-auto flex max-w-2xl justify-center px-4">
            <Nav unread={list?.unread ?? 0} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * One page for the day, which the app opens on: the path of what needs the person, what was done, the
 * day's meetings and its pad.
 */
export function FrontPage() {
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
  const { on, wanted, why, time_zone: zone } = me.pads;
  return <Front zone={zone} hasPads={on} padsOff={!on && wanted ? why : null} />;
}
