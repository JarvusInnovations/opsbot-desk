import { useId } from "react";
import { Link } from "react-router";
import { MOST_THEN, type PathItem } from "@/lib/front.ts";
import { NEEDS_YOU, RETURNS } from "@/lib/needs.ts";
import { dueWords } from "@/lib/step.ts";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { Chat, Row } from "./NeedsYou.tsx";

/** A record that follows, in one line. What can be done about it is on its row in the whole view. */
function RecordLine({ one, now }: { one: Extract<PathItem, { record: unknown }>; now: number }) {
  const { title, due, thread } = one.record;
  return (
    <li className="border-line border-b">
      <Link
        to={NEEDS_YOU}
        state={RETURNS}
        title={title}
        data-row={one.key}
        className="hover:bg-soft min-h-tap -mx-3 grid grid-cols-[1.9rem_minmax(0,1fr)_auto] items-center px-3 py-1 -outline-offset-3"
      >
        <Icon name="task" size={16} />
        <span className="text-hint flex items-baseline gap-2">
          <span className="min-w-0 truncate">
            <CodeWords text={title} still />
          </span>
          {thread && <Chat thread={thread} className="min-w-[30%] flex-1 basis-0" />}
        </span>
        <span className="text-label text-muted pl-3">{due && dueWords(due, now)}</span>
      </Link>
    </li>
  );
}

/** What follows the current item, each in one line, and the way to all of it. */
export function Then({ rest, count, now }: { rest: PathItem[]; count: number; now: number }) {
  const id = useId();
  if (rest.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby={id} className="mt-6">
      <h2 id={id} className="section-label pb-1">
        Then
      </h2>
      <ol>
        {rest
          .slice(0, MOST_THEN)
          .map((one) =>
            "item" in one ? (
              <Row key={one.key} item={one.item} now={now} />
            ) : (
              <RecordLine key={one.key} one={one} now={now} />
            ),
          )}
      </ol>
      <Link to={NEEDS_YOU} state={RETURNS} data-row="all" className="quiet -ml-3">
        All that needs you ({count})
      </Link>
    </section>
  );
}
