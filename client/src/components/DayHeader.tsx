import type { MouseEvent, Ref } from "react";
import { Link } from "react-router";
import { FRONT, TODOS, dayPath, daysAfter, fullDay, nearWords } from "@/lib/days.ts";
import { RETURNS } from "@/lib/needs.ts";
import { DayCalendar } from "./DayCalendar.tsx";
import { Icon } from "./Icon.tsx";

/** Said with the step to the day before or after: a day that has text does not take the cursor then. */
const STEPPED = { stepped: true };

/**
 * Which day it is and the ways to the others. It holds still: three rows of one line each, at every
 * width, for every day and in every state, and every control is always there. So nothing in it may
 * come, go or wrap. What there is to say has its place at the end of the first row, also when that is
 * nothing.
 */
export function DayHeader({
  day,
  today,
  status,
  heading,
  hasTodos,
  onToday,
  onPick,
}: {
  day: string;
  today: string;
  /** A word or two on how the day stands. */
  status: string | null;
  heading: Ref<HTMLHeadingElement>;
  /** Not where there are no pads. */
  hasTodos: boolean;
  /** Before the way to today is taken, which can be another day than when this was drawn. */
  onToday: (event: MouseEvent) => void;
  onPick: (day: string) => void;
}) {
  const step = (days: number) => dayPath(daysAfter(day, days), today);
  return (
    <header className="pb-4">
      <div className="flex justify-between gap-3">
        <p className="section-label shrink-0">{nearWords(day, today) ?? "Day"}</p>
        <p className="text-label text-muted min-w-0 truncate">{status}</p>
      </div>
      <h2
        ref={heading}
        tabIndex={-1}
        // The longest date fits beside the margins of a narrow phone.
        className="text-lead mt-1 w-fit text-[min(1.3rem,4.9vw)] leading-[1.7rem] font-extrabold whitespace-nowrap outline-offset-4"
      >
        {fullDay(day)}
      </h2>
      <div className="mt-2 -ml-3 flex items-center gap-1.5 max-[22.4rem]:gap-0">
        <Link to={step(-1)} state={STEPPED} className="icon-button" aria-label="Previous day">
          <Icon name="back" />
        </Link>
        <Link to={step(1)} state={STEPPED} className="icon-button" aria-label="Next day">
          <Icon name="next" />
        </Link>
        <Link to={FRONT} className="pill shrink-0 max-[22.4rem]:px-2" onClick={onToday}>
          Today
        </Link>
        <DayCalendar day={day} today={today} onPick={onPick} />
        {hasTodos && (
          <Link
            to={TODOS}
            state={RETURNS}
            // Apart from the ways to other days, at the other end of the row.
            className="pill ml-auto shrink-0 px-3 max-[22.4rem]:px-2"
            aria-label="Open todos"
          >
            {/* Without it the row fits on the narrowest phone, and the word says more. */}
            <Icon name="sent" size={20} className="max-[22.4rem]:hidden" />
            Todos
          </Link>
        )}
      </div>
    </header>
  );
}
