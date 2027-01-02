import type { DoneDay, DoneLine, NeedsItem } from "@opsbot-desk/server/api";
import { useContext, useId, useState } from "react";
import { Link } from "react-router";
import { moment, until } from "@/lib/format.ts";
import { RETURNS } from "@/lib/needs.ts";
import { OWED, OwedContext, owedChip, wakesAt } from "@/lib/owed.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";
import { Chat } from "./NeedsYou.tsx";

const WHAT: Record<DoneLine["kind"], string> = {
  ask: "Answered",
  decisions: "Confirmed",
  approval: "Decided",
  step: "Done",
  record: "Done",
};

/** Where a line leads: to its card, or for a record to where that belongs. */
function pathOf({ thread, message, card }: DoneLine): string | null {
  if (!thread) {
    return null;
  }
  if (!message) {
    return `/chat/${thread.id}`;
  }
  return `/chat/${thread.id}?${card ? `m=${message}&c=${card}` : `at=${message}`}`;
}

function Line({ line, now }: { line: DoneLine; now: number }) {
  const { id, kind, at, thread } = line;
  const text = useInWords()(line.text);
  const path = pathOf(line);
  const inside = (
    <>
      <span className="min-w-0">
        <span className="text-hint line-clamp-2 [overflow-wrap:anywhere]">
          <span className="text-muted">{WHAT[kind]}:</span> {text}
        </span>
        {thread && <Chat thread={thread} className="block" />}
      </span>
      <time dateTime={at} className="text-label text-muted">
        {moment(at, now)}
      </time>
    </>
  );
  const look = "min-h-tap grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-1";
  return (
    <li className="border-line border-b">
      {path ? (
        <Link
          to={path}
          state={RETURNS}
          data-row={`done-${id}`}
          className={cn(look, "hover:bg-soft -mx-3 px-3 -outline-offset-3")}
        >
          {inside}
        </Link>
      ) : (
        <div className={look}>{inside}</div>
      )}
    </li>
  );
}

/** What the person finished today: a number, which opens to its lines. Nothing while there is none. */
export function DoneToday({ day, now }: { day: DoneDay | null; now: number }) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const n = day?.lines.length ?? 0;
  if (!day || n === 0) {
    return null;
  }
  return (
    <section aria-label="Done today">
      <h2>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={id}
          className="min-h-tap hover:bg-soft -mx-3 flex items-center gap-2 rounded-full px-3 font-semibold"
          onClick={() => setIsOpen(!isOpen)}
        >
          <Icon
            // It is drawn anew with each one.
            key={n}
            name="done"
            className="text-done motion-safe:animate-draw"
          />
          <span>
            <span className="text-done font-extrabold">{n}</span> done today
          </span>
          <Icon name="down" size={16} className={cn("text-muted", isOpen && "rotate-180")} />
        </button>
      </h2>
      <p role="status" className="sr-only">
        {n} done today
      </p>
      <ol id={id} hidden={!isOpen}>
        {day.lines.map((line) => (
          <Line key={line.id} line={line} now={now} />
        ))}
      </ol>
    </section>
  );
}

/** What the bot owes, and what is scheduled next, in one quiet line. Nothing while there is neither. */
export function OwedLine({
  items,
  scheduled,
  now,
}: {
  /** Null while it is not known. */
  items: NeedsItem[] | null;
  /** The next first. */
  scheduled: NeedsItem[];
  now: number;
}) {
  const around = useContext(OwedContext);
  const [next] = scheduled;
  if (!items || items.length + scheduled.length === 0) {
    return null;
  }
  const { words, isStale } = owedChip(items, scheduled.length, now, around);
  const wakes = next && wakesAt(next.card);
  return (
    <Link
      to={OWED}
      state={RETURNS}
      data-row="owed"
      className={cn(
        "min-h-tap text-hint hover:bg-soft -mx-3 flex items-center gap-2 px-3 py-1 -outline-offset-3",
        isStale ? "font-semibold" : "text-muted",
      )}
    >
      <Icon name="owed" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {words}.{wakes && ` Next: ${until(wakes, now)}`}
      </span>
    </Link>
  );
}
