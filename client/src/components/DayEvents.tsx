import type { CalendarDay } from "@opsbot-desk/server/api";
import { useId } from "react";
import { type DayRead, hoursOn, problemsOf } from "@/lib/calendar.ts";
import { age } from "@/lib/format.ts";

/** What is not as it should be with what is shown: how old it is, and which account is not whole. */
function Notes({ day, now }: { day: DayRead; now: number }) {
  const problems = problemsOf(day);
  if (!day.stale && problems.length === 0) {
    return null;
  }
  return (
    <ul role="status" className="text-hint text-muted grid gap-1 pt-2">
      {day.stale && day.read_at && <li>As of {age(day.read_at, now)} ago</li>}
      {problems.map(({ key, words }) => (
        <li key={key} className="[overflow-wrap:anywhere]">
          <span className="font-semibold">{key}</span> {words}
        </li>
      ))}
    </ul>
  );
}

/**
 * The calendar events of a day, in the order they come. Nothing at all where no calendar is set, so what
 * is around it stands by itself.
 */
export function DayEvents({
  day,
  failed = false,
  now,
}: {
  /** Null while it is not known. */
  day: CalendarDay | null;
  /** The Desk did not answer when it was last asked. */
  failed?: boolean;
  now: number;
}) {
  const id = useId();
  if (!day?.on) {
    return null;
  }
  // One that was cancelled is kept for its notes, and is not on the day any more.
  const events = day.events.filter((event) => !event.cancelled);
  const isWhole = day.accounts.every(({ state }) => state === "read");
  // With one calendar there is nothing to tell apart.
  const isNamed =
    new Set(events.map(({ calendar }) => calendar)).size > 1 || day.accounts.length > 1;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="section-label pb-1">
        Events
      </h2>
      {events.length > 0 && (
        <ol>
          {events.map((event) => (
            <li
              key={`${event.calendar} ${event.id}`}
              className="border-line text-hint grid grid-cols-[10rem_minmax(0,1fr)] gap-x-3 border-b py-2"
            >
              <span className="text-muted">{hoursOn(day.date, event)}</span>
              <span className="[overflow-wrap:anywhere]">
                {event.title || <span className="text-muted">No title</span>}
                {isNamed && (
                  <span className="text-label text-muted block truncate">{event.calendar}</span>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {events.length === 0 && isWhole && <p className="text-hint text-muted">No events</p>}
      <Notes day={day} now={now} />
      {failed && (
        <p role="status" className="text-hint text-muted pt-2">
          The Desk did not answer. This is what it said last.
        </p>
      )}
    </section>
  );
}
