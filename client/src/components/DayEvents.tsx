import type { CalendarDay } from "@opsbot-desk/server/api";
import { useId } from "react";
import { webAddress } from "@/lib/address.ts";
import { type DayRead, hoursOn, problemsOf } from "@/lib/calendar.ts";
import { age } from "@/lib/format.ts";
import { Icon } from "./Icon.tsx";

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

/** The way into a meeting, apart from the Desk. */
function Join({ title, join }: { title: string; join: string }) {
  const link = webAddress(join);
  return (
    link && (
      <a
        href={link.href}
        target="_blank"
        rel="noreferrer"
        title={link.href}
        aria-label={`Join ${title || "the meeting"} in a new tab`}
        className="pill shrink-0"
      >
        Join
        <Icon name="out" size={16} />
      </a>
    )
  );
}

/**
 * The meetings of a day, in the order of their start. What else is in the calendar is not shown: this is
 * no calendar. Nothing at all where none is set, so what is around it stands by itself.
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
  const events = day.events.filter((event) => event.listed);
  const isWhole = day.accounts.every(({ state }) => state === "read");
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="section-label pb-1">
        Meetings
      </h2>
      {events.length > 0 && (
        <ol>
          {events.map((event) => (
            <li
              key={`${event.calendar} ${event.id}`}
              className="border-line text-hint min-h-tap grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b py-1"
            >
              <span className="min-w-0 sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-x-3">
                <span className="text-muted block">{hoursOn(day.date, event)}</span>
                <span className="block [overflow-wrap:anywhere]">
                  {event.title || <span className="text-muted">No title</span>}
                </span>
              </span>
              {event.join && <Join title={event.title} join={event.join} />}
            </li>
          ))}
        </ol>
      )}
      {events.length === 0 && isWhole && <p className="text-hint text-muted">No meetings</p>}
      <Notes day={day} now={now} />
      {failed && (
        <p role="status" className="text-hint text-muted pt-2">
          The Desk did not answer. This is what it said last.
        </p>
      )}
    </section>
  );
}
