import type { CalendarDay, DayEvent } from "@opsbot-desk/server/api";
import { type ReactNode, useId } from "react";
import { Link } from "react-router";
import { webAddress } from "@/lib/address.ts";
import { type DayRead, hoursOn, listedOf, problemsOf, startsAt } from "@/lib/calendar.ts";
import { FROM_DAY, padPath } from "@/lib/days.ts";
import { age } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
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
export function Join({ title, join }: { title: string; join: string }) {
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

/** Whether there are notes, and where to write them: what the row leads to, in words. */
function NotesHint({ lines }: { lines: number }) {
  return (
    <span
      className={cn(
        "mt-0.5 flex w-fit items-center gap-1.5",
        lines > 0 ? "text-ink font-semibold" : "text-muted",
      )}
    >
      <Icon name={lines > 0 ? "page" : "pencil"} size={16} />
      {lines === 0 ? "Add notes" : lines === 1 ? "1 line of notes" : `${lines} lines of notes`}
    </span>
  );
}

/**
 * One of the day: when it is and what it is called. Where there are pads the whole row leads to its
 * notes, but for what stands in `children`, which has a way of its own.
 */
function Row({
  day,
  hours,
  title,
  isCancelled = false,
  pad,
  children,
}: {
  day: string;
  hours: string;
  title: string;
  isCancelled?: boolean;
  pad: DayEvent["pad"];
  children?: ReactNode;
}) {
  const words = (
    <>
      <span className="text-muted block">{hours}</span>
      <span className="block min-w-0">
        <span className="block [overflow-wrap:anywhere]">
          {title ? (
            <span className={cn(isCancelled && "text-muted line-through")}>{title}</span>
          ) : (
            <span className="text-muted">No title</span>
          )}
          {isCancelled && <span className="font-semibold"> Cancelled</span>}
        </span>
        {pad && <NotesHint lines={pad.lines} />}
      </span>
    </>
  );
  const look = "min-w-0 flex-1 sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-x-3";
  return (
    <li
      className={cn(
        "border-line text-hint min-h-tap relative flex items-center gap-x-3 border-b",
        pad ? "hover:bg-soft -mx-3 px-3 py-2" : "py-1",
      )}
    >
      {pad ? (
        <>
          <Link
            to={padPath({ key: pad.key, day }, day)}
            state={{ [FROM_DAY]: day }}
            data-row={pad.key}
            className={cn(
              look,
              // All of the row is the link, and what has the focus is seen to be.
              "after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:-outline-offset-3",
            )}
          >
            {words}
          </Link>
          {children && <span className="relative z-10 flex shrink-0">{children}</span>}
          <Icon name="next" size={18} className="text-muted -mr-1 shrink-0" />
        </>
      ) : (
        <>
          <span className={look}>{words}</span>
          {children}
        </>
      )}
    </li>
  );
}

/**
 * The meetings of a day, in the order of their start. What else is in the calendar is not shown: this is
 * no calendar. What has notes is, whatever it is, also when its event is gone. Nothing at all where none is set, so what is around it stands by itself.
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
  const listed = listedOf(day);
  const isWhole = day.accounts.every(({ state }) => state === "read");
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="section-label pb-1">
        Meetings
      </h2>
      {listed.length > 0 && (
        <ol>
          {listed.map((one) =>
            "event" in one ? (
              <Row
                key={one.key}
                day={day.date}
                hours={hoursOn(day.date, one.event)}
                title={one.event.title}
                pad={one.event.pad}
              >
                {one.event.join && <Join title={one.event.title} join={one.event.join} />}
              </Row>
            ) : (
              <Row
                key={one.key}
                day={day.date}
                hours={startsAt(one.kept.start)}
                title={one.kept.title}
                isCancelled={one.kept.cancelled}
                pad={one.kept}
              />
            ),
          )}
        </ol>
      )}
      {listed.length === 0 && isWhole && <p className="text-hint text-muted">No meetings</p>}
      <Notes day={day} now={now} />
      {failed && (
        <p role="status" className="text-hint text-muted pt-2">
          The Desk did not answer. This is what it said last.
        </p>
      )}
    </section>
  );
}
