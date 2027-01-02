import {
  LIMITS,
  type RecordSheet,
  type ThreadRecord,
  type ToldRecord,
} from "@opsbot-desk/server/api";
import { type ReactNode, type Ref, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { webAddress } from "@/lib/address.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import type { DoneNote } from "@/lib/desk.ts";
import { MAIN_ACTION, titleLook } from "@/lib/front.ts";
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
import { LookClosely, RunOut } from "./ApprovalCard.tsx";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { MENU_ITEM, RowMenu } from "./RowMenu.tsx";

/*
 * The bot's records that need the person and have no card: one plain row each, with its own Done and
 * the way to its thread. And the records of one thread, in its drawer.
 */

type Marked = Pick<ToldRecord, "sheet" | "id" | "title" | "sent" | "sent_read" | "note">;

/** The field for a note, under the row. Saved without a Done before it, it is one. */
function NoteField({
  record,
  note: { words, done, isSending, problem },
  isDone,
  hasFocus,
}: {
  record: Marked;
  note: DoneNote;
  /** Whether the record was marked as done, so that only the note is to be saved. */
  isDone: boolean;
  /** Whether the person opened it here, and not in the view they came from. */
  hasFocus: boolean;
}) {
  const desk = useDesk();
  const box = useRef<HTMLInputElement>(null);
  const isWrong = useId();
  useLayoutEffect(() => {
    if (hasFocus) {
      box.current?.focus({ preventScroll: true });
      box.current?.scrollIntoView({ block: "nearest" });
    }
  }, [hasFocus]);
  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1 pt-2 pb-2"
      onSubmit={(event) => {
        event.preventDefault();
        desk.saveNote(record);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // The page would leave the view.
          event.preventDefault();
          event.nativeEvent.stopImmediatePropagation();
          event.stopPropagation();
          desk.closeNote(record);
        }
      }}
    >
      <input
        ref={box}
        type="text"
        value={words}
        maxLength={LIMITS.note}
        readOnly={isSending}
        enterKeyHint="done"
        autoComplete="off"
        placeholder="A note for the record"
        aria-label={`Note on ${record.title}`}
        aria-invalid={problem !== null}
        aria-describedby={problem ? isWrong : undefined}
        className="border-control bg-card text-body rounded-input min-h-tap w-full min-w-0 border px-3"
        onChange={({ target }) => desk.writeNote(record, target.value)}
      />
      <button
        type="submit"
        aria-disabled={isSending}
        aria-label={
          isDone ? `Save the note on ${record.title}` : `Done with this note: ${record.title}`
        }
        className="quiet text-ink"
      >
        {isDone ? "Save" : "Done"}
      </button>
      <button
        type="button"
        aria-label={`Leave the note out: ${record.title}`}
        title="Leave it out"
        className="icon-button -mr-3"
        onClick={() => desk.closeNote(record)}
      >
        <Icon name="close" size={18} />
      </button>
      {problem && (
        <p id={isWrong} role="alert" className="text-hint col-span-full pt-1">
          {done && <b>The note was not sent. </b>}
          {problem}
        </p>
      )}
    </form>
  );
}

/** What can be done with a record in its menu besides Done. */
function NoteItem({ record, onOpen }: { record: Marked; onOpen: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      aria-label={`Done with a note: ${record.title}`}
      className={MENU_ITEM}
      onClick={onOpen}
    >
      <Icon name="pencil" />
      Done with a note…
    </button>
  );
}

/**
 * The Done of a record, wherever it is: how far it is, its one control, and what is said of it. `look`
 * is that of Done itself.
 */
function useDone(record: Marked, look = "quiet") {
  const desk = useDesk();
  const { dones, notes, me } = useDeskState();
  const pending = dones[recordKey(record)];
  const writing = notes[recordKey(record)];
  const row = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Whether the person pressed a button of it, which the next one takes the place of. */
  const isPressed = useRef(false);
  const state = record.sent || writing?.done ? "sent" : (pending?.state ?? "open");
  const last = useRef(state);
  /** Whether the field was opened here. Then the focus goes into it, and after it back to the row. */
  const [isHere, setIsHere] = useState(false);
  const isWriting = writing !== undefined;
  const wasWriting = useRef(isWriting);
  useLayoutEffect(() => {
    if (wasWriting.current && !isWriting && isHere && document.activeElement === document.body) {
      (button.current ?? row.current)?.focus({ preventScroll: true });
    }
    wasWriting.current = isWriting;
  }, [isWriting, isHere]);
  const openNote = () => {
    setIsHere(true);
    desk.openNote(record);
  };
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
  const note = record.note ?? pending?.note;
  let control: ReactNode = null;
  if (isOpen && isWriting) {
    // The field has the Done.
  } else if (isOpen) {
    control = (
      <button
        key="done"
        ref={button}
        type="button"
        aria-label={`Done: ${title}`}
        className={look}
        onClick={press(() => desk.markDone(record))}
      >
        Done
      </button>
    );
  } else if (state === "held") {
    control = (
      <>
        {!note && !isWriting && (
          <button
            key="note"
            type="button"
            aria-label={`Add a note: ${title}`}
            className="quiet"
            onClick={openNote}
          >
            Add a note
          </button>
        )}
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
      </>
    );
  }
  return {
    row,
    state,
    isOpen,
    /** Whether it can be marked with a note from its menu. */
    canNote: isOpen && !isWriting,
    openNote,
    control,
    field: writing && (
      <NoteField record={record} note={writing} isDone={!isOpen} hasFocus={isHere} />
    ),
    said: (
      <>
        {note && (
          <span className="text-hint text-muted block [overflow-wrap:anywhere]">
            <span className="sr-only">Your note: </span>“<CodeWords text={note} />”
          </span>
        )}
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

function Row({ record, now }: { record: ToldRecord; now: number }) {
  const { row, state, isOpen, canNote, openNote, control, field, said } = useDone(record);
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
          className={cn("line-clamp-3 [overflow-wrap:anywhere]", state === "sent" && "text-muted")}
        >
          <CodeWords text={title} still />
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
                <CodeWords text={thread.title} still />
              </span>
            )}
          </span>
        )}
      </span>
    </>
  );
  const start = { to: startPath(record), state: RETURNS };
  const page = link && {
    href: link.href,
    target: "_blank",
    rel: "noreferrer",
    title: link.href,
    "aria-label": `Open ${link.hostname} in a new tab: ${title}`,
  };
  const canStart = !thread && canNote;
  // A narrow row has room for one control beside Done: the menu, which then has all the others. While a
  // Done is held, what can be done about that has the room.
  const wide = cn("icon-button", (canNote || state === "held") && "hidden @md:grid");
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
              state={RETURNS}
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
          {canNote && (
            <RowMenu label={`More for ${title}`}>
              <NoteItem record={record} onOpen={openNote} />
              {canStart && (
                <Link
                  {...start}
                  role="menuitem"
                  tabIndex={-1}
                  aria-label={`Start a thread about ${title}`}
                  className={cn(MENU_ITEM, "@md:hidden")}
                >
                  <Icon name="start" />
                  Start a thread
                </Link>
              )}
              {page && (
                <a {...page} role="menuitem" tabIndex={-1} className={cn(MENU_ITEM, "@md:hidden")}>
                  <Icon name="out" />
                  <span className="truncate">Open {link?.hostname}</span>
                </a>
              )}
            </RowMenu>
          )}
          {control}
        </span>
      </div>
      {field}
    </li>
  );
}

/**
 * The record that is the current item of the front page: all that its row says, with its Done as the one
 * main action, held and with a note as there.
 */
export function CurrentRecord({
  record,
  toldAt,
  now,
}: {
  record: ToldRecord;
  toldAt: string | null;
  now: number;
}) {
  const { row, state, control, field, said } = useDone(record, MAIN_ACTION);
  const { title, due } = record;
  const link = record.url ? webAddress(record.url) : null;
  const old = toldAt && asOf(toldAt, now);
  return (
    <div
      ref={row as Ref<HTMLDivElement>}
      tabIndex={-1}
      data-record={recordKey(record)}
      className="outline-none"
    >
      <h2 className={titleLook(title)}>
        <CodeWords text={title} />
      </h2>
      <LookClosely text={title} />
      {due && <p className="text-hint mt-2 font-semibold">{dueWords(due, now)}</p>}
      {old && (
        <p className="text-label text-muted mt-1">
          {sheetName(record.sheet)} {old}
        </p>
      )}
      {link && (
        <a
          href={link.href}
          target="_blank"
          rel="noreferrer"
          title={link.href}
          aria-label={`Open ${link.hostname} in a new tab: ${title}`}
          className="pill mt-3 w-fit"
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">Open {link.hostname}</span>
          <Icon name="out" size={16} />
        </a>
      )}
      <div className="text-hint mt-3 empty:hidden">{said}</div>
      {field}
      <div className={cn("mt-3 flex flex-wrap items-center gap-2", state === "held" && "-ml-3")}>
        {control}
      </div>
      {state === "held" && (
        <div className="grid">
          <RunOut />
        </div>
      )}
      {(state === "open" || state === "failed") && (
        <p className="text-hint text-muted mt-2">Done says that you did it. It approves nothing.</p>
      )}
    </div>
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
  const { row, isOpen, canNote, openNote, control, field, said } = useDone(record);
  const { title, due, stands, link, card } = record;
  const message = card ?? link?.message;
  const words = (
    <>
      <span className="line-clamp-2 [overflow-wrap:anywhere]">
        <span className="text-muted">{recordKind(record.sheet)}:</span>{" "}
        <CodeWords text={title} still />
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
      {stands !== "card" && (
        <span className="-mr-3 flex items-center">
          {canNote && (
            <RowMenu label={`More for ${title}`}>
              <NoteItem record={record} onOpen={openNote} />
            </RowMenu>
          )}
          {control}
        </span>
      )}
      {stands !== "card" && field && <div className="col-span-full">{field}</div>}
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
      <ul aria-label="Belongs to this thread" className="border-line border-b pb-1">
        {records.map((record) => (
          <LinkedRecord key={recordKey(record)} record={record} {...row} />
        ))}
      </ul>
    )
  );
}

/** The rows of one sheet under its name, with how old they are once that is worth a word. */
export function RecordGroup({ sheet, now }: { sheet: RecordSheet; now: number }) {
  const id = useId();
  const old = sheet.told_at && asOf(sheet.told_at, now);
  return (
    <section aria-labelledby={id} className="pt-3">
      <h3 id={id} className="flex flex-wrap items-baseline gap-x-2 pb-1">
        <span className="section-label">{sheetName(sheet.sheet)}</span>{" "}
        {old && <span className="text-label text-muted">{old}</span>}
      </h3>
      {sheet.says && <p className="text-hint pb-1 [overflow-wrap:anywhere]">{sheet.says}</p>}
      <ol>
        {sheet.records.map((record) => (
          <Row key={record.id} record={record} now={now} />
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
