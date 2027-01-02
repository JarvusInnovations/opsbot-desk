import type { RecordSheet, ThreadRecord, ToldRecord } from "@opsbot-desk/server/api";
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { Link } from "react-router";
import { webAddress } from "@/lib/address.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import type { Place } from "@/lib/lit.ts";
import { RETURNS } from "@/lib/needs.ts";
import {
  STANDS,
  asOf,
  placeOf,
  recordKey,
  recordKind,
  sheetName,
  startPath,
} from "@/lib/records.ts";
import { dueWords } from "@/lib/step.ts";
import { cn } from "@/lib/utils.ts";
import { LookClosely } from "./ApprovalCard.tsx";
import { Icon } from "./Icon.tsx";
import { MENU_ITEM, RowMenu } from "./RowMenu.tsx";

/*
 * The bot's records that need the person and have no card: one plain row each, with its own Done and
 * the way to its thread. And the records of one thread, in its drawer.
 */

/** The Done of a record, wherever it is: how far it is, its one control, and what is said of it. */
function useDone(record: Pick<ToldRecord, "sheet" | "id" | "title" | "sent" | "sent_read">) {
  const desk = useDesk();
  const { dones, me } = useDeskState();
  const pending = dones[recordKey(record)];
  const row = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Whether the person pressed a button of it, which the next one takes the place of. */
  const isPressed = useRef(false);
  const state = record.sent ? "sent" : (pending?.state ?? "open");
  const last = useRef(state);
  useLayoutEffect(() => {
    if (state !== last.current) {
      last.current = state;
      if (isPressed.current && document.activeElement === document.body) {
        (button.current ?? row.current)?.focus({ preventScroll: true });
      }
      isPressed.current &&= state === "held" || state === "sending";
    }
  }, [state]);

  const { title } = record;
  const words = {
    open: null,
    failed: null,
    sent: record.sent_read
      ? `${me?.bot ?? "The bot"} has read this`
      : `Sent to ${me?.bot ?? "the bot"}`,
    sending: "Sending",
    held: "Saying that it is done. Not sent yet.",
  }[state];
  const press = (act: () => void) => () => {
    isPressed.current = true;
    act();
  };
  const isOpen = state === "open" || state === "failed";
  let control: ReactNode = null;
  if (isOpen) {
    control = (
      <button
        key="done"
        ref={button}
        type="button"
        aria-label={`Done: ${title}`}
        className="quiet"
        onClick={press(() => desk.markDone(record))}
      >
        Done
      </button>
    );
  } else if (state === "held") {
    control = (
      <button
        key="undo"
        ref={button}
        type="button"
        aria-label={`Undo: ${title}`}
        className="quiet text-ink"
        onClick={press(() => desk.undoDone(record))}
      >
        Undo
      </button>
    );
  }
  return {
    row,
    state,
    isOpen,
    control,
    said: (
      <>
        <span role="status" className="text-label text-muted block empty:hidden">
          {words}
        </span>
        {state === "failed" && (
          <span role="alert" className="block [overflow-wrap:anywhere]">
            <b>This was not sent.</b> {pending?.problem}
          </span>
        )}
      </>
    ),
  };
}

const MAIN = "grid grid-cols-[1.15rem_minmax(0,1fr)] items-center gap-x-3 py-1";

function Row({ record, now, isWhole }: { record: ToldRecord; now: number; isWhole: boolean }) {
  const { row, state, isOpen, control, said } = useDone(record);
  const id = useId();
  const { title, due, thread } = record;
  const link = record.url ? webAddress(record.url) : null;
  const dueLine = isOpen && due ? dueWords(due, now) : null;
  const main = (
    <>
      <Icon
        name={state === "sent" ? "sent" : "task"}
        size={16}
        className={cn(state === "sent" && "text-muted")}
      />
      <span className="text-hint min-w-0">
        <span
          title={title}
          className={cn(
            isWhole ? "line-clamp-3 [overflow-wrap:anywhere]" : "block truncate",
            state === "sent" && "text-muted",
          )}
        >
          {title}
        </span>
        {(dueLine || thread) && (
          <span id={id} className="text-label text-muted flex items-baseline gap-x-2">
            {dueLine && <span className="shrink-0">{dueLine}</span>}
            {thread && (
              <span title={thread.title} className="min-w-0 truncate">
                <span className="sr-only">In </span>
                {thread.icon ? (
                  // The title says it all to a screen reader, as in the chat list.
                  <span aria-hidden="true" className="emoji mr-1">
                    {thread.icon}
                  </span>
                ) : (
                  <Icon name="chat" size={12} className="mr-1 inline-block align-[-0.1em]" />
                )}
                {thread.title}
              </span>
            )}
          </span>
        )}
      </span>
    </>
  );
  const start = { to: startPath(record), state: isWhole ? RETURNS : undefined };
  const page = link && {
    href: link.href,
    target: "_blank",
    rel: "noreferrer",
    title: link.href,
    "aria-label": `Open ${link.hostname} in a new tab: ${title}`,
  };
  const canStart = !thread && isOpen;
  // A narrow row has room for one control beside Done.
  const isTight = canStart && page !== null;
  const wide = cn("icon-button", isTight && "hidden @md:grid");
  return (
    <li
      ref={row}
      tabIndex={-1}
      data-record={recordKey(record)}
      // Back from where a row leads, the focus is on what led there, or on a row whose menu did.
      data-row={thread ? undefined : recordKey(record)}
      className="border-line min-h-tap @container border-b"
    >
      <div className="min-h-tap grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
        <div className="min-w-0">
          {thread ? (
            <Link
              to={placeOf({ thread: thread.id, message: thread.message })}
              state={isWhole ? RETURNS : undefined}
              aria-label={`Open the thread for ${title}`}
              aria-describedby={id}
              data-row={recordKey(record)}
              className={cn(MAIN, "hover:bg-soft min-h-tap -ml-3 pl-3 -outline-offset-3")}
            >
              {main}
            </Link>
          ) : (
            <div className={MAIN}>{main}</div>
          )}
          <div className="text-hint pb-1 pl-[1.9rem] empty:hidden has-[>:only-child:empty]:hidden">
            <LookClosely text={title} />
            {said}
          </div>
        </div>
        <span className="-mr-3 flex items-center">
          {canStart && (
            <Link
              {...start}
              aria-label={`Start a thread about ${title}`}
              title="Start a thread"
              className={wide}
            >
              <Icon name="start" />
            </Link>
          )}
          {page && (
            <a {...page} className={wide}>
              <Icon name="out" size={18} />
            </a>
          )}
          {isTight && (
            <RowMenu label={`More for ${title}`} className="@md:hidden">
              <Link
                {...start}
                role="menuitem"
                tabIndex={-1}
                aria-label={`Start a thread about ${title}`}
                className={MENU_ITEM}
              >
                <Icon name="start" />
                Start a thread
              </Link>
              <a {...page} role="menuitem" tabIndex={-1} className={MENU_ITEM}>
                <Icon name="out" />
                <span className="truncate">Open {link?.hostname}</span>
              </a>
            </RowMenu>
          )}
          {control}
        </span>
      </div>
    </li>
  );
}

/** One record that belongs to the open chat, in a quiet line. */
function LinkedRecord({
  record,
  now,
  onLead,
}: {
  record: ThreadRecord;
  now: number;
  onLead: (place: Place) => void;
}) {
  const { row, isOpen, control, said } = useDone(record);
  const { title, due, stands, link, card } = record;
  const message = card ?? link?.message;
  const words = (
    <>
      <span className="line-clamp-2 [overflow-wrap:anywhere]">
        <span className="text-muted">{recordKind(record.sheet)}:</span> {title}
      </span>
      {isOpen && (due || stands === "card") && (
        <span className="text-label text-muted block">
          {[stands === "card" && STANDS.card, due && dueWords(due, now)]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
    </>
  );
  return (
    <li
      ref={row}
      tabIndex={-1}
      data-record={recordKey(record)}
      className="text-hint min-h-tap grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3"
    >
      <div className="min-w-0">
        {message ? (
          <button
            type="button"
            title={card ? "Go to its card" : "Go to where it came from"}
            className="hover:bg-soft min-h-tap -ml-3 w-[calc(100%+0.75rem)] py-1 pl-3 text-left -outline-offset-3"
            onClick={() => onLead({ message })}
          >
            {words}
          </button>
        ) : (
          <div className="py-1">{words}</div>
        )}
        <LookClosely text={title} />
        {said}
      </div>
      {/* One with a card is answered there. */}
      <span className="-mr-3">{stands !== "card" && control}</span>
    </li>
  );
}

/** On top of the drawer of a chat: the records that belong to it. */
export function LinkedRecords({
  records,
  ...row
}: {
  records: ThreadRecord[];
  now: number;
  onLead: (place: Place) => void;
}) {
  return (
    records.length > 0 && (
      <ul aria-label="Belongs to this chat" className="border-line border-b pb-1">
        {records.map((record) => (
          <LinkedRecord key={recordKey(record)} record={record} {...row} />
        ))}
      </ul>
    )
  );
}

/** The rows of one sheet under its name, with how old they are once that is worth a word. */
export function RecordGroup({
  sheet,
  now,
  isWhole = false,
}: {
  sheet: RecordSheet;
  now: number;
  /** In the view of its own, where a title has room for more than one line. */
  isWhole?: boolean;
}) {
  const id = useId();
  const old = sheet.told_at && asOf(sheet.told_at, now);
  return (
    <section aria-labelledby={id} className="pt-3">
      <h3 id={id} className="flex flex-wrap items-baseline gap-x-2 pb-1">
        <span className="section-label">{sheetName(sheet.sheet)}</span>{" "}
        {old && <span className="text-label text-muted">{old}</span>}
      </h3>
      <ol>
        {sheet.records.map((record) => (
          <Row key={record.id} record={record} now={now} isWhole={isWhole} />
        ))}
      </ol>
    </section>
  );
}

function UntoldLine({ name }: { name: string }) {
  const { me } = useDeskState();
  return (
    <p className="text-label text-muted pt-2">
      {name}: {me?.bot ?? "the bot"} has not sent this list yet, so only what has a card is here.
    </p>
  );
}

/** That a card belongs to a sheet of which the bot never told the rest. */
export const Untold = ({ names }: { names: string[] }) =>
  names.map((name) => <UntoldLine key={name} name={name} />);
