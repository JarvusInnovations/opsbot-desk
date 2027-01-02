import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { DayHeader } from "@/components/DayHeader.tsx";
import { PadEditor } from "@/components/PadEditor.tsx";
import { PadKeyBar } from "@/components/PadKeyBar.tsx";
import { KeptText, PadLockNotice } from "@/components/PadLock.tsx";
import { PadSend } from "@/components/PadSend.tsx";
import { SaveBar } from "@/components/SaveBar.tsx";
import { Screen } from "@/components/Screen.tsx";
import { DAY, dayKey, dayPath, isDay, todayIn } from "@/lib/days.ts";
import { useDeskState, useNow } from "@/lib/desk-context.ts";
import { LIT_MS } from "@/lib/lit.ts";
import { useOpenPad } from "@/lib/open-pad.ts";
import { useCoarsePointer } from "@/lib/pointer.ts";

function Day({
  day,
  today,
  onToday,
  line,
  isStepped,
  now,
  events,
}: {
  day: string;
  today: string;
  /** Which day is today by now. */
  onToday: () => string;
  /** The line to go to and mark, from 1. */
  line: number | null;
  isStepped: boolean;
  now: number;
  /** What is on that day. Nothing gives it yet. */
  events?: ReactNode;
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

  const isPhoneTyping = isCoarse && isTyping && !reading;
  return (
    <Screen
      now={now}
      scroller={scroller}
      hasNav={!isPhoneTyping}
      bars={
        isReady && (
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
          </>
        )
      }
    >
      <DayHeader
        day={day}
        today={today}
        status={reading ? "Read only" : lock?.mine ? "Editing here" : null}
        heading={heading}
        onToday={(event) => {
          // In another tab it opens there.
          const isHere = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
          if (onToday() === day && isHere) {
            event.preventDefault();
            scroller.current?.scrollTo({ top: 0 });
          }
        }}
        onPick={(to) => {
          if (to === day) {
            pad.goTo();
          } else {
            void navigate(dayPath(to, today));
          }
        }}
      />
      {events && (
        <section aria-label="Events" className="pb-4">
          {events}
        </section>
      )}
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
        <PadEditor
          pad={pad}
          state={state}
          lit={lit}
          onTyping={setIsTyping}
          onEscape={() => heading.current?.focus({ preventScroll: true })}
        />
      )}
    </Screen>
  );
}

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

function Days({ zone }: { zone: string }) {
  const { day: named } = useParams();
  const [params] = useSearchParams();
  const now = useNow();
  const { today, look } = useToday(zone);
  const { key, state } = useLocation() as { key: string; state: unknown };
  const isStepped = typeof state === "object" && state !== null && "stepped" in state;
  const opened = useOpenedDay(zone, today, key);
  if (named !== undefined && !isDay(named)) {
    return <Navigate to={DAY} replace />;
  }
  const day = named ?? opened;
  const line = Number(params.get("line"));
  const wanted = Number.isInteger(line) && line > 0 ? line : null;
  return (
    <Day
      // Another line of the same day is gone to as if the day was opened.
      key={`${day} ${wanted ? key : ""}`}
      day={day}
      today={today}
      onToday={look}
      line={wanted}
      isStepped={isStepped}
      now={now}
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
