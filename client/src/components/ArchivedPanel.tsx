import type { ThreadSummary } from "@opsbot-desk/server/api";
import { useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { archivedWords } from "@/lib/archive.ts";
import { MOST_THREADS } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { gist } from "@/lib/gist.ts";
import { CHATS, RETURNS, useWayBack } from "@/lib/needs.ts";
import { useKeptPlace } from "@/lib/place.ts";
import { NotMoved } from "./Archive.tsx";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";

function Row({
  thread,
  bot,
  now,
  onMoved,
}: {
  thread: ThreadSummary;
  bot: string;
  now: number;
  onMoved: (title: string) => void;
}) {
  const desk = useDesk();
  const [isMoving, setIsMoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { id, title, icon, archived } = thread;
  const move = async () => {
    setIsMoving(true);
    const wrong = await desk.unarchive(id);
    setIsMoving(false);
    setProblem(wrong);
    if (!wrong) {
      onMoved(title);
    }
  };
  return (
    <li className="border-line border-b">
      <div className="flex items-center gap-3">
        <Link
          to={`/chat/${id}`}
          state={RETURNS}
          data-row={id}
          className="row mr-0 min-w-0 flex-1 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2.5"
        >
          {icon ? (
            // The title says it all to a screen reader, as in the chat list.
            <span aria-hidden="true" className="emoji self-start pt-0.5 text-[1.2rem]">
              {icon}
            </span>
          ) : (
            <Icon name="chat" className="text-muted mt-1 size-[1.15rem]" />
          )}
          <span className="min-w-0">
            {/* Beside the button a phone leaves too little for one line. */}
            <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere] md:line-clamp-1">
              <CodeWords text={title} still />
            </span>
            <span className="text-hint text-muted block truncate">{gist(thread, bot)}</span>
            {archived && (
              <span className="text-label text-muted block">
                {archivedWords(archived, bot, now)}
              </span>
            )}
          </span>
        </Link>
        <button
          type="button"
          className="pill shrink-0"
          aria-label={`Move back: ${title}`}
          disabled={isMoving}
          onClick={() => void move()}
        >
          Move back
        </button>
      </div>
      <NotMoved problem={problem} />
    </li>
  );
}

/** The chats that are out of the list, beside it or over it. */
export function ArchivedPanel({ bot, now }: { bot: string; now: number }) {
  const desk = useDesk();
  const { archive } = useDeskState();
  const { onBack } = useWayBack();
  const id = useId();
  const [moved, setMoved] = useState<string | null>(null);
  const threads = archive?.threads ?? [];
  const { scroller, heading, onScroll, onClick } = useKeptPlace(archive !== null, threads.length);
  useEffect(() => desk.seeArchive(), [desk]);
  return (
    <section
      aria-labelledby={id}
      className="bg-card lg:border-control motion-safe:animate-panel absolute inset-0 z-10 flex flex-col lg:relative lg:z-auto lg:border-l"
    >
      <header className="px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-2 lg:px-8">
        <Link
          to={CHATS}
          onClick={onBack}
          className="min-h-tap text-hint -ml-1 inline-flex items-center gap-1 pr-3 font-semibold"
        >
          <Icon name="back" />
          Back
        </Link>
        <h2
          id={id}
          ref={heading}
          tabIndex={-1}
          className="text-lead flex items-center gap-3 font-extrabold outline-none"
        >
          Archived{" "}
          {archive !== null && archive.archived > 0 && (
            <span className="text-hint font-bold">{archive.archived}</span>
          )}
        </h2>
      </header>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(1rem,env(safe-area-inset-left))] pb-[calc(1rem+env(safe-area-inset-bottom))] lg:px-8"
        onScroll={onScroll}
        onClick={onClick}
      >
        <div className="max-w-2xl">
          <p role="status" className="text-hint text-muted pb-2">
            {archive === null
              ? "Loading"
              : moved !== null
                ? `“${moved}” is back in the thread list.`
                : archive.archived === 0
                  ? "No thread is archived."
                  : "A new message brings a thread back by itself."}
          </p>
          <ol>
            {threads.map((thread) => (
              <Row key={thread.id} thread={thread} bot={bot} now={now} onMoved={setMoved} />
            ))}
          </ol>
          {archive?.next &&
            (threads.length < MOST_THREADS ? (
              <button type="button" className="quiet -ml-3" onClick={() => desk.showMoreArchived()}>
                Show older threads
              </button>
            ) : (
              <p className="text-hint text-muted py-3">Search finds the older ones.</p>
            ))}
        </div>
      </div>
    </section>
  );
}
