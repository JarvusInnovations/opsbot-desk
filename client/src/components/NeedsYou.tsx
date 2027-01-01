import type { NeedsItem, RecordSheet } from "@opsbot-desk/server/api";
import { endsAt } from "@opsbot-desk/server/cards";
import { type Ref, useContext, useId, useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "react-router";
import { age, left, until } from "@/lib/format.ts";
import { type ItemsView, MOST_SHOWN, NEEDS, RETURNS, useWayBack } from "@/lib/needs.ts";
import { rowWords } from "@/lib/open-items.ts";
import { OwedContext, isStaleSince } from "@/lib/owed.ts";
import { firstRecords, recordsCount, untold } from "@/lib/records.ts";
import { cn } from "@/lib/utils.ts";
import { Icon } from "./Icon.tsx";
import { NeedsMark } from "./NeedsMark.tsx";
import { Drawing } from "./OpenItems.tsx";
import { RecordGroup, Untold } from "./RecordRows.tsx";

const NO_RECORDS: RecordSheet[] = [];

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

/** One thing, which leads to its card. Nothing is answered here, as in the drawer of a chat. */
function Row({
  item,
  now,
  isWhole = false,
}: {
  item: NeedsItem;
  now: number;
  /** In the view of its own, which Back returns to, and where there is room for a second line. */
  isWhole?: boolean;
}) {
  const { thread, message, card, since } = item;
  const { staleMs } = useContext(OwedContext);
  const { text, words } = rowWords(item, now, staleMs);
  const isStale = card.kind === "owed" && isStaleSince(since, now, staleMs);
  const ends = endsAt(card);
  const said = `${words}. In ${thread.title}${ends ? `. Ends ${until(ends, now)}` : ""}`;
  return (
    <li className="border-line border-b">
      <Link
        to={`/chat/${thread.id}?m=${message}&c=${card.id}`}
        state={isWhole ? RETURNS : undefined}
        aria-label={said}
        title={said}
        data-card={card.id}
        className="hover:bg-soft min-h-tap -mx-3 grid grid-cols-[1.15rem_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-1 -outline-offset-3"
      >
        <Drawing card={card} now={now} />
        <span
          className={cn(
            "text-hint",
            !isWhole && "flex items-baseline gap-2",
            isStale && "font-semibold",
          )}
        >
          <span className={isWhole ? "line-clamp-2 [overflow-wrap:anywhere]" : "min-w-0 truncate"}>
            {text}
          </span>
          <span
            className={cn(
              "text-label text-muted truncate font-normal",
              isWhole ? "block" : "min-w-[30%] flex-1 basis-0",
            )}
          >
            {thread.icon && (
              // The title says it all to a screen reader, as in the chat list.
              <span aria-hidden="true" className="emoji mr-1">
                {thread.icon}
              </span>
            )}
            {thread.title}
          </span>
        </span>
        <span className={cn("text-label min-w-8 text-right", isStale ? "font-bold" : "text-muted")}>
          {ends ? `ends in ${left(ends, now)}` : age(since, now)}
        </span>
      </Link>
    </li>
  );
}

/** On top of the chat list, while there is something: what needs the person, or what the bot owes. */
export function NeedsSection({
  ref,
  view = NEEDS,
  items,
  sheets = NO_RECORDS,
  now,
  isWholeShown,
}: {
  /** The way to the rest. */
  ref?: Ref<HTMLAnchorElement>;
  view?: ItemsView;
  /** Null while it is not known. */
  items: NeedsItem[] | null;
  /** The bot's records without a card, which come after the cards. What it owes has none. */
  sheets?: RecordSheet[];
  now: number;
  /** Whether the view of all of it is open. Where that is beside the list, it is not there twice. */
  isWholeShown: boolean;
}) {
  const id = useId();
  const rows = rowsOf(items, sheets);
  if (!items || !rows) {
    return null;
  }
  const count = items.length + recordsCount(sheets);
  return (
    <section aria-labelledby={id} className={cn("mt-6", isWholeShown && "lg:hidden")}>
      <h2 id={id} className="section-label flex items-center gap-2 pb-1">
        {view.name} {count > 0 && <Count view={view} n={count} />}
      </h2>
      {items.length > 0 && (
        <ol>
          {items.slice(0, MOST_SHOWN).map((item) => (
            <Row key={item.card.id} item={item} now={now} />
          ))}
        </ol>
      )}
      {firstRecords(sheets, MOST_SHOWN - items.length).map((sheet) => (
        <RecordGroup key={sheet.sheet} sheet={sheet} now={now} />
      ))}
      <Untold names={untold(sheets)} />
      {rows > MOST_SHOWN && (
        <Link ref={ref} to={view.path} state={RETURNS} className="quiet -ml-3">
          Show all ({rows})
        </Link>
      )}
    </section>
  );
}

/** How the view was left, by its place in the history: how far down, and at which card. */
const places = new Map<string, { top: number; card: string | null }>();

/** All of it, beside the list or over it. */
export function NeedsPanel({
  view = NEEDS,
  items,
  sheets = NO_RECORDS,
  now,
}: {
  view?: ItemsView;
  items: NeedsItem[] | null;
  sheets?: RecordSheet[];
  now: number;
}) {
  const { key } = useLocation();
  const { onBack } = useWayBack();
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const isKnown = items !== null;
  const rows = rowsOf(items, sheets);
  const count = (items?.length ?? 0) + recordsCount(sheets);

  // Coming back to it, the person is where they were.
  const isPut = useRef(false);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!isKnown || !box || isPut.current) {
      return;
    }
    isPut.current = true;
    const place = places.get(key);
    box.scrollTop = place?.top ?? 0;
    const row = place?.card && box.querySelector<HTMLElement>(`[data-card="${place.card}"]`);
    (row || heading.current)?.focus({ preventScroll: true });
  }, [key, isKnown]);

  // A row that had the focus can be answered elsewhere, and the focus is gone with it.
  const last = useRef(rows);
  useLayoutEffect(() => {
    if (rows < last.current && document.activeElement === document.body) {
      heading.current?.focus({ preventScroll: true });
    }
    last.current = rows;
  }, [rows]);

  const keep = (top: number, card: string | null = null) => places.set(key, { top, card });
  return (
    <section
      aria-labelledby={id}
      className="bg-card lg:border-control motion-safe:animate-panel absolute inset-0 z-10 flex flex-col lg:relative lg:z-auto lg:border-l"
    >
      <header className="px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-2 lg:px-8">
        <Link
          to="/chat"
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
        onScroll={({ currentTarget }) => keep(currentTarget.scrollTop)}
        onClick={({ target, currentTarget }) => {
          const row = target instanceof Element && target.closest<HTMLElement>("[data-card]");
          if (row) {
            keep(currentTarget.scrollTop, row.dataset.card);
          }
        }}
      >
        <div className="max-w-2xl">
          {!items && (
            <p role="status" className="text-hint text-muted pt-2">
              Loading
            </p>
          )}
          {items && rows === 0 && <p className="text-muted pt-2">{view.empty}</p>}
          {view.groups(items ?? [], now).map((group) => (
            <Group key={group.name} {...group} now={now} />
          ))}
          {firstRecords(sheets, Infinity).map((sheet) => (
            <RecordGroup key={sheet.sheet} sheet={sheet} now={now} isWhole />
          ))}
          <Untold names={untold(sheets)} />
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
