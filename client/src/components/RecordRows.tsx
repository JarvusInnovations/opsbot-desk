import type { RecordSheet, ToldRecord } from "@opsbot-desk/server/api";
import { useId, useLayoutEffect, useRef } from "react";
import { webAddress } from "@/lib/address.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { asOf, recordKey, sheetName } from "@/lib/records.ts";
import { dueWords } from "@/lib/step.ts";
import { cn } from "@/lib/utils.ts";
import { LookClosely } from "./ApprovalCard.tsx";
import { Icon } from "./Icon.tsx";

/* The bot's records that need the person and have no card: one plain row each, with its own Done. */

function Row({ record, now, isWhole }: { record: ToldRecord; now: number; isWhole: boolean }) {
  const desk = useDesk();
  const { dones, me } = useDeskState();
  const pending = dones[recordKey(record)];
  const row = useRef<HTMLLIElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  /** Whether the person pressed a button of it, which the next one takes the place of. */
  const isPressed = useRef(false);
  const state = record.sent ? "sent" : (pending?.state ?? "open");
  const last = useRef(state);
  useLayoutEffect(() => {
    if (state !== last.current) {
      last.current = state;
      if (isPressed.current && document.activeElement === document.body) {
        (control.current ?? row.current)?.focus({ preventScroll: true });
      }
      isPressed.current &&= state === "held" || state === "sending";
    }
  }, [state]);

  const { title, due } = record;
  const link = record.url ? webAddress(record.url) : null;
  const said = {
    sent: record.sent_read
      ? `${me?.bot ?? "The bot"} has read this`
      : `Sent to ${me?.bot ?? "the bot"}`,
    sending: "Sending",
    held: "Saying that it is done. Not sent yet.",
  };
  const press = (act: () => void) => () => {
    isPressed.current = true;
    act();
  };
  return (
    <li
      ref={row}
      tabIndex={-1}
      data-record={recordKey(record)}
      className="border-line min-h-tap grid grid-cols-[1.15rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b"
    >
      <Icon
        name={state === "sent" ? "sent" : "task"}
        size={16}
        className={cn(state === "sent" && "text-muted")}
      />
      <span className="text-hint min-w-0 py-1">
        <span
          title={title}
          className={cn(
            isWhole ? "line-clamp-3 [overflow-wrap:anywhere]" : "block truncate",
            state === "sent" && "text-muted",
          )}
        >
          {title}
        </span>
        <LookClosely text={title} />
        {(state === "open" || state === "failed") && due && (
          <span className="text-label text-muted block">{dueWords(due, now)}</span>
        )}
        <span role="status" className="text-label text-muted block empty:hidden">
          {state !== "open" && state !== "failed" && said[state]}
        </span>
        {state === "failed" && (
          <span role="alert" className="block [overflow-wrap:anywhere]">
            <b>This was not sent.</b> {pending?.problem}
          </span>
        )}
      </span>
      <span className="-mr-3 flex items-center">
        {link && (
          <a
            href={link.href}
            target="_blank"
            rel="noreferrer"
            title={link.href}
            aria-label={`Open ${link.hostname} in a new tab: ${title}`}
            className="icon-button"
          >
            <Icon name="out" size={18} />
          </a>
        )}
        {(state === "open" || state === "failed") && (
          <button
            key="done"
            ref={control}
            type="button"
            aria-label={`Done: ${title}`}
            className="quiet"
            onClick={press(() => desk.markDone(record))}
          >
            Done
          </button>
        )}
        {state === "held" && (
          <button
            key="undo"
            ref={control}
            type="button"
            aria-label={`Undo: ${title}`}
            className="quiet text-ink"
            onClick={press(() => desk.undoDone(record))}
          >
            Undo
          </button>
        )}
      </span>
    </li>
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
