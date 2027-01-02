import type { NeedsItem, RecordSheet } from "@opsbot-desk/server/api";
import { endsAt } from "@opsbot-desk/server/cards";
import { useContext, useId } from "react";
import { Link } from "react-router";
import { age, left, until } from "@/lib/format.ts";
import { CHATS, type ItemsView, NEEDS, RETURNS, useWayBack } from "@/lib/needs.ts";
import { rowWords } from "@/lib/open-items.ts";
import { OwedContext, isStaleSince, wakesAt } from "@/lib/owed.ts";
import { useKeptPlace } from "@/lib/place.ts";
import { firstRecords, recordsCount, untold } from "@/lib/records.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { leadsToWorker, workersLine } from "@/lib/work.ts";
import { CodeWords, WrittenStill } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { NeedsMark } from "./NeedsMark.tsx";
import { Drawing } from "./OpenItems.tsx";
import { RecordGroup, Untold } from "./RecordRows.tsx";
import { StateIcon } from "./StateIcon.tsx";

const NO_RECORDS: RecordSheet[] = [];
const NO_ITEMS: NeedsItem[] = [];

/** How many rows there are in all. */
const rowsOf = (items: NeedsItem[] | null, sheets: RecordSheet[]) =>
  sheets.reduce((sum, { records }) => sum + records.length, items?.length ?? 0);

/** How many there are. Only what needs the person has the dot. */
function Count({ view, n, className }: { view: ItemsView; n: number; className?: string }) {
  return view.isForPerson ? (
    <NeedsMark className={className ?? ""}>{n}</NeedsMark>
  ) : (
    <span className={cn("font-bold", className)}>{n}</span>
  );
}

/** The chat a row is in. */
export function Chat({ thread, className }: { thread: NeedsItem["thread"]; className: string }) {
  return (
    <span className={cn("text-label text-muted truncate font-normal", className)}>
      {thread.icon && (
        // The title says it all to a screen reader, as in the chat list.
        <span aria-hidden="true" className="emoji mr-1">
          {thread.icon}
        </span>
      )}
      <CodeWords text={thread.title} still />
    </span>
  );
}

/** That a worker is at what is owed, and the way to its card. It lies on the end of the row. */
function Workers({
  item: { card, thread },
  line: { worker, state, words },
  what,
}: {
  item: NeedsItem;
  line: NonNullable<ReturnType<typeof workersLine>>;
  what: string;
}) {
  return (
    <Link
      to={`/chat/${thread.id}?m=${worker.message}&c=${worker.card}`}
      state={RETURNS}
      aria-label={`${leadsToWorker(worker, what)}: ${words}`}
      title={worker.label}
      data-row={`${card.id}-worker`}
      data-state={state}
      className={cn(
        "border-line text-label hover:border-ink relative col-span-2 col-start-3 row-start-2 mr-3 mb-1 ml-3 inline-flex max-w-44 items-center gap-1 justify-self-end rounded-full border px-2",
        // As high as the row, for the finger, and no higher, so that it takes nothing of the next one.
        "before:h-tap before:absolute before:-inset-x-2 before:-bottom-1.5",
        worker.ended_at && "text-muted",
      )}
    >
      <StateIcon state={state} />
      <span className="truncate">{words}</span>
    </Link>
  );
}

/** One thing, which leads to its card. Nothing is answered here, as in the drawer of a chat. */
export function Row({
  item,
  now,
  isWhole = false,
}: {
  item: NeedsItem;
  now: number;
  /** In the view of its own, where there is room for a second line. */
  isWhole?: boolean;
}) {
  const { thread, message, card, since } = item;
  const { staleMs } = useContext(OwedContext);
  const inWords = useInWords();
  const row = rowWords(item, now, staleMs);
  const [text, words] = [inWords(row.text), inWords(row.words)];
  const wakes = wakesAt(card);
  const isStale = card.kind === "owed" && !wakes && isStaleSince(since, now, staleMs);
  const ends = endsAt(card);
  const said = `${words}. In ${thread.title}${ends ? `. Ends ${until(ends, now)}` : ""}`;
  const workers = isWhole && card.kind === "owed" ? workersLine(card.owed.workers) : null;
  const weight = isStale && "font-semibold";
  return (
    <li className="border-line border-b">
      {/* The link is the whole row. What else a row can hold has its place in the same grid. */}
      <div className="min-h-tap -mx-3 grid grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        <Link
          to={`/chat/${thread.id}?m=${message}&c=${card.id}`}
          state={RETURNS}
          aria-label={said}
          title={said}
          data-row={card.id}
          className="hover:bg-soft min-h-tap col-span-full row-span-2 row-start-1 grid grid-cols-subgrid grid-rows-subgrid content-center items-center px-3 py-1 -outline-offset-3"
        >
          <span className="row-span-2 w-[1.9rem]">
            <Drawing card={card} now={now} />
          </span>
          {isWhole ? (
            <span
              className={cn("text-hint col-span-2 line-clamp-2 [overflow-wrap:anywhere]", weight)}
            >
              <WrittenStill text={row.text} />
            </span>
          ) : (
            <span
              className={cn("text-hint col-span-2 row-span-2 flex items-baseline gap-2", weight)}
            >
              <span className="min-w-0 truncate">
                <WrittenStill text={row.text} />
              </span>
              <Chat thread={thread} className="min-w-[30%] flex-1 basis-0" />
            </span>
          )}
          {/* How old it is makes no difference before its time. */}
          {!wakes && (
            <span
              className={cn(
                "text-label min-w-11 pl-3 text-right",
                // Above the workers, or else in the middle.
                !workers && "row-span-2",
                isStale ? "font-bold" : "text-muted",
              )}
            >
              {ends ? `ends in ${left(ends, now)}` : age(since, now)}
            </span>
          )}
          {isWhole && (
            <span
              className={cn(
                "col-start-2 row-start-2 flex min-w-0 gap-2",
                wakes && "max-md:flex-col max-md:gap-0",
              )}
            >
              {wakes && (
                <time dateTime={wakes} className="text-label shrink-0 font-semibold">
                  {until(wakes, now)}
                </time>
              )}
              <Chat thread={thread} className="min-w-0" />
            </span>
          )}
        </Link>
        {workers && <Workers item={item} line={workers} what={text} />}
      </div>
    </li>
  );
}

/** All of it, beside the list or over it. */
export function NeedsPanel({
  view = NEEDS,
  items,
  scheduled = NO_ITEMS,
  sheets = NO_RECORDS,
  now,
}: {
  view?: ItemsView;
  items: NeedsItem[] | null;
  /** What waits for its time, the next first. It is below all else, and in no count. */
  scheduled?: NeedsItem[];
  sheets?: RecordSheet[];
  now: number;
}) {
  const { onBack } = useWayBack();
  const id = useId();
  const isKnown = items !== null;
  const rows = rowsOf(items, sheets);
  const count = (items?.length ?? 0) + recordsCount(sheets);

  const { scroller, heading, onScroll, onClick } = useKeptPlace(isKnown, rows + scheduled.length);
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
          {view.name} {count > 0 && <Count view={view} n={count} className="text-hint" />}
        </h2>
      </header>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(1rem,env(safe-area-inset-left))] pb-[calc(1rem+env(safe-area-inset-bottom))] lg:px-8"
        onScroll={onScroll}
        onClick={onClick}
      >
        <div className="max-w-2xl">
          {!items && (
            <p role="status" className="text-hint text-muted pt-2">
              Loading
            </p>
          )}
          {items && rows === 0 && (
            <p className="text-muted pt-2">{scheduled.length ? view.emptyNow : view.empty}</p>
          )}
          {view.groups(items ?? [], now).map((group) => (
            <Group key={group.name} {...group} now={now} />
          ))}
          {firstRecords(sheets, Infinity).map((sheet) => (
            <RecordGroup key={sheet.sheet} sheet={sheet} now={now} />
          ))}
          <Untold names={untold(sheets)} />
          {scheduled.length > 0 && <Group name="Scheduled" items={scheduled} now={now} />}
        </div>
      </div>
    </section>
  );
}

function Group({ name, items, now }: { name: string; items: NeedsItem[]; now: number }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="pt-3">
      <h3 id={id} className="section-label pb-1">
        {name}
      </h3>
      <ol>
        {items.map((item) => (
          <Row key={item.card.id} item={item} now={now} isWhole />
        ))}
      </ol>
    </section>
  );
}
