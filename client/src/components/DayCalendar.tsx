import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api } from "@/lib/api.ts";
import {
  daysAfter,
  fullDay,
  monthName,
  monthsAfter,
  weekdayName,
  weekdayOf,
  weeksOf,
} from "@/lib/days.ts";
import { useDesk } from "@/lib/desk-context.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";

/** The days from one to another that have notes, kept current while something shows them. */
function useDaysWithNotes(from: string, to: string, isShown: boolean): Set<string> {
  const desk = useDesk();
  const [days, setDays] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!isShown) {
      return undefined;
    }
    let isCurrent = true;
    let asked = 0;
    const load = () => {
      asked += 1;
      const mine = asked;
      api.padDays(from, to).then(
        (found) => isCurrent && mine === asked && setDays(new Set(found.days)),
        () => {
          // The marks stay as they were, and the next notice asks again.
        },
      );
    };
    load();
    const stop = desk.followPads(({ type }) => type !== "pad.lock" && load());
    return () => {
      isCurrent = false;
      stop();
    };
  }, [desk, from, to, isShown]);
  return days;
}

const STEPS: Record<string, (day: string) => string> = {
  ArrowLeft: (day) => daysAfter(day, -1),
  ArrowRight: (day) => daysAfter(day, 1),
  ArrowUp: (day) => daysAfter(day, -7),
  ArrowDown: (day) => daysAfter(day, 7),
  Home: (day) => daysAfter(day, -weekdayOf(day)),
  End: (day) => daysAfter(day, 6 - weekdayOf(day)),
  PageUp: (day) => monthsAfter(day, -1),
  PageDown: (day) => monthsAfter(day, 1),
};

/** One month, where the days that have notes are marked. One day of it is in the order of the Tab key. */
export function Month({
  at,
  day,
  today,
  marked,
  onMove,
  onPick,
}: {
  /** The day the keyboard is at, which says what month is shown. */
  at: string;
  /** The day that is open. */
  day: string;
  today: string;
  marked: ReadonlySet<string>;
  onMove: (day: string) => void;
  onPick: (day: string) => void;
}) {
  const weeks = weeksOf(at);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEPS[event.key];
    if (step && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      onMove(step(at));
    }
  };
  return (
    <table role="grid" aria-label={monthName(at)} onKeyDown={onKeyDown}>
      <thead>
        <tr>
          {weeks[0]?.map((one) => (
            <th
              key={one}
              scope="col"
              abbr={weekdayName(one)}
              className="text-label text-muted h-7 w-11 font-semibold"
            >
              {weekdayName(one).slice(0, 2)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]}>
            {week.map((one) => {
              const isOpen = one === day;
              const hasNotes = marked.has(one);
              return (
                <td key={one} role="gridcell" aria-selected={isOpen} className="p-0">
                  <button
                    type="button"
                    data-day={one}
                    data-notes={hasNotes}
                    tabIndex={one === at ? 0 : -1}
                    aria-label={`${fullDay(one)}${hasNotes ? ", has notes" : ""}`}
                    aria-current={one === today ? "date" : undefined}
                    onClick={() => onPick(one)}
                    className={cn(
                      "hover:bg-soft relative grid size-11 place-items-center rounded-full",
                      one.slice(0, 7) !== at.slice(0, 7) && "text-muted opacity-70",
                      hasNotes && "font-extrabold",
                      one === today && "ring-control ring-1 ring-inset",
                      isOpen && "bg-ink text-page hover:bg-ink opacity-100",
                    )}
                  >
                    {Number(one.slice(8))}
                    {hasNotes && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-1.5 size-1.5 rounded-full bg-current"
                      />
                    )}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The way to any other day. */
export function DayCalendar({
  day,
  today,
  onPick,
}: {
  day: string;
  today: string;
  onPick: (day: string) => void;
}) {
  const id = useId();
  const control = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [at, setAt] = useState(day);
  /** Whether the day the keyboard is at is to have the focus, after it moved. */
  const isMoving = useRef(false);
  const weeks = weeksOf(at);
  const marked = useDaysWithNotes(weeks[0]?.[0] ?? at, weeks.at(-1)?.[6] ?? at, isOpen);

  useLayoutEffect(() => {
    if (isOpen && isMoving.current) {
      isMoving.current = false;
      box.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: true });
    }
  }, [at, isOpen]);

  const turn = (months: number) => setAt((now) => monthsAfter(now, months));
  return (
    <>
      <button
        ref={control}
        type="button"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-label="Calendar"
        title="Calendar"
        className="icon-button border-control bg-card border"
      >
        <Icon name="day" size={22} />
      </button>
      <div
        ref={box}
        id={id}
        popover="auto"
        role="dialog"
        aria-label="Go to a day"
        className="border-control bg-card text-ink rounded-card fixed inset-auto m-0 border p-2"
        onBeforeToggle={({ newState }) => {
          const place = control.current?.getBoundingClientRect();
          if (newState === "open" && box.current && place) {
            const width = document.documentElement.clientWidth;
            // As wide as seven days. It stays on the page, whatever is beside its control.
            const room = Math.max(8, Math.min(width - place.right, width - 8 - 7 * 44 - 18));
            box.current.style.right = `${room}px`;
            box.current.style.top = `${place.bottom + 6}px`;
            isMoving.current = true;
            setAt(day);
          }
        }}
        onToggle={({ newState }) => setIsOpen(newState === "open")}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
          }
        }}
      >
        <div className="flex items-center justify-between">
          <button
            type="button"
            className="icon-button"
            aria-label="Previous month"
            onClick={() => turn(-1)}
          >
            <Icon name="back" />
          </button>
          <p aria-live="polite" className="font-bold">
            {monthName(at)}
          </p>
          <button
            type="button"
            className="icon-button"
            aria-label="Next month"
            onClick={() => turn(1)}
          >
            <Icon name="next" />
          </button>
        </div>
        {isOpen && (
          <Month
            at={at}
            day={day}
            today={today}
            marked={marked}
            onMove={(to) => {
              isMoving.current = true;
              setAt(to);
            }}
            onPick={(to) => {
              box.current?.hidePopover();
              onPick(to);
            }}
          />
        )}
      </div>
    </>
  );
}
