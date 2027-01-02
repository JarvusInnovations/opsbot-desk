import type { OpenCard, ThreadRecord } from "@opsbot-desk/server/api";
import { type Ref, useContext, useEffect, useId, useRef } from "react";
import type { Drawer } from "@/lib/drawer.ts";
import { age } from "@/lib/format.ts";
import type { Place } from "@/lib/lit.ts";
import { type FlightItem, type OpenItems, controlWords, rowWords } from "@/lib/open-items.ts";
import { OwedContext, isStaleSince } from "@/lib/owed.ts";
import { REVIEWS } from "@/lib/references.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { ago, workLine } from "@/lib/work.ts";
import { CodeWords, WrittenStill } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { NeedsMark } from "./NeedsMark.tsx";
import { LinkedRecords } from "./RecordRows.tsx";
import { ReferenceIcon } from "./Reference.tsx";
import { StateIcon } from "./StateIcon.tsx";

/** In the header of a chat: how much is open in it, and the way to see what. */
export function OpenItemsControl({
  ref,
  items,
  drawer,
  onPress,
}: {
  ref: Ref<HTMLButtonElement>;
  /** Null while it is not known. */
  items: OpenItems | null;
  drawer: Drawer;
  onPress: () => void;
}) {
  const needs = items?.needs.length ?? 0;
  const all = needs + (items?.flight.length ?? 0);
  return (
    <button
      type="button"
      ref={ref}
      aria-label={controlWords(items)}
      aria-expanded={drawer.isOpen}
      aria-haspopup={drawer.as === "sheet" ? "dialog" : undefined}
      title="Open items"
      className={cn("pill min-w-tap gap-1.5 px-3", needs > 0 ? "border-ink" : "text-muted")}
      onClick={onPress}
    >
      <Icon name="tray" />
      {needs > 0 ? <NeedsMark>{all}</NeedsMark> : all > 0 && all}
    </button>
  );
}

/** The drawing of the card's kind, and of how it stands where the kind has one. */
export function Drawing({ card, now }: { card: OpenCard["card"]; now: number }) {
  switch (card.kind) {
    case "ask":
      return <Icon name="ask" size={16} />;
    case "decisions":
      return <Icon name="decisions" size={16} />;
    case "step":
      return <Icon name="step" size={16} />;
    case "approval":
      return <Icon name="approval" size={16} />;
    case "owed":
      return <Icon name="owed" size={16} />;
    case "work":
      return <StateIcon state={workLine(card.work, now).state} />;
    case "reference":
      return <ReferenceIcon {...card.reference} />;
    default:
      return <Icon name="link" size={16} />;
  }
}

function Row({
  item,
  now,
  onLead,
}: {
  item: FlightItem;
  now: number;
  onLead: (item: OpenCard) => void;
}) {
  const { card, since, workers = [] } = item;
  const { staleMs } = useContext(OwedContext);
  const inWords = useInWords();
  const row = rowWords(item, now, staleMs);
  const { name } = row;
  const words = inWords(row.words);
  const isStale = card.kind === "owed" && isStaleSince(since, now, staleMs);
  const review = card.kind === "reference" && card.reference.review;
  return (
    <li className="border-line border-b">
      <button
        type="button"
        aria-label={words}
        title={words}
        className={cn(
          "hover:bg-soft min-h-tap -mx-3 grid w-[calc(100%+1.5rem)] grid-cols-[2rem_minmax(0,1fr)_auto_auto] items-center px-3 text-left -outline-offset-3",
          workers.length > 0 && "gap-y-1 pt-2",
        )}
        onClick={() => onLead(item)}
      >
        <Drawing card={card} now={now} />
        {/* The name is never cut. Where it leaves the title no room, the title goes below it. */}
        <span className="text-hint flex flex-wrap items-baseline gap-x-2">
          {name && (
            <span className="text-label text-muted max-w-full shrink-0 [overflow-wrap:anywhere]">
              {name}
            </span>
          )}
          <span className={cn("min-w-0 flex-1 basis-20 truncate", isStale && "font-semibold")}>
            <WrittenStill text={row.text} />
          </span>
        </span>
        <span className="text-label text-muted pl-2">{review && REVIEWS[review]}</span>
        <span
          className={cn(
            "text-label min-w-8 pl-2 text-right",
            isStale ? "text-ink font-bold" : "text-muted",
          )}
        >
          {age(since, now)}
        </span>
        {workers.map((worker) => (
          <span
            key={worker.id}
            className="text-label text-muted col-span-3 col-start-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2 pb-2"
          >
            <StateIcon state={workLine(worker, now).state} />
            <span className="truncate">
              <CodeWords text={worker.label} still />
            </span>
            {worker.step && (
              // A line of its own, so that a long label never hides what is going on.
              <span className="col-start-2 flex">
                <span className="min-w-0 truncate">
                  last: <CodeWords text={worker.step} still />
                </span>
                <span className="shrink-0 whitespace-pre"> · {ago(worker.last_at, now)}</span>
              </span>
            )}
          </span>
        ))}
      </button>
    </li>
  );
}

function Group({
  name,
  items,
  ...row
}: {
  name: string;
  items: FlightItem[];
  now: number;
  onLead: (item: OpenCard) => void;
}) {
  const id = useId();
  return (
    items.length > 0 && (
      <section aria-labelledby={id} className="pt-3">
        <h3 id={id} className="section-label pb-1">
          {name}
        </h3>
        <ul>
          {items.map((item) => (
            <Row key={item.card.id} item={item} {...row} />
          ))}
        </ul>
      </section>
    )
  );
}

const NO_RECORDS: ThreadRecord[] = [];

/** What is in the drawer, whichever form it has. */
export function OpenItemsList({ items, records = NO_RECORDS, now, onLead, onClose }: FormProps) {
  return (
    <>
      <header className="flex items-center justify-between gap-2 pt-2 pr-2 pl-[max(1rem,env(safe-area-inset-left))]">
        <h2 className="font-extrabold">Open in this thread</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close open items"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(1rem,env(safe-area-inset-left))] pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {!items && (
          <p role="status" className="text-hint text-muted pt-2">
            Loading
          </p>
        )}
        <LinkedRecords records={records} now={now} onLead={onLead} />
        {items && !records.length && items.needs.length + items.flight.length === 0 && (
          <p className="text-hint text-muted pt-2">Nothing is open in this thread.</p>
        )}
        <Group name="Needs you" items={items?.needs ?? []} now={now} onLead={onLead} />
        <Group name="In flight" items={items?.flight ?? []} now={now} onLead={onLead} />
      </div>
    </>
  );
}

interface FormProps {
  items: OpenItems | null;
  /** The bot's records that belong to the chat. */
  records?: ThreadRecord[];
  now: number;
  onLead: (item: Place) => void;
  onClose: () => void;
}

/** Over the conversation: from the bottom on a phone, at the right where there is more room. */
export function OpenItemsSheet(props: FormProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Open items"
      onClose={props.onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
      className="border-line bg-card text-ink backdrop:bg-veil motion-safe:animate-sheet md:rounded-card fixed m-0 max-h-[min(80dvh,40rem)] w-full max-w-none flex-col overflow-hidden rounded-t-card border p-0 open:flex max-md:top-auto max-md:bottom-0 md:top-4 md:right-4 md:left-auto md:w-100"
    >
      <OpenItemsList {...props} onClose={() => dialog.current?.close()} />
    </dialog>
  );
}

/** Beside the conversation, where it can stay. It takes the focus when it is opened by hand. */
export function OpenItemsPanel({ ref, ...props }: FormProps & { ref: Ref<HTMLElement> }) {
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      aria-label="Open items"
      className="border-line bg-card absolute inset-y-0 right-0 flex w-92 flex-col border-l -outline-offset-3"
    >
      <OpenItemsList {...props} />
    </aside>
  );
}
