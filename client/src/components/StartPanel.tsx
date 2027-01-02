import type { RecordSheet } from "@opsbot-desk/server/api";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { useDesk } from "@/lib/desk-context.ts";
import { CHATS, useWayBack } from "@/lib/needs.ts";
import { placeOf, recordKey, recordKind, startBox } from "@/lib/records.ts";
import { dueWords } from "@/lib/step.ts";
import { LookClosely } from "./ApprovalCard.tsx";
import { CodeWords } from "./Code.tsx";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { DropTarget } from "./DropTarget.tsx";
import { Icon } from "./Icon.tsx";
import { RecordChip } from "./RecordChip.tsx";

/** A thread about a record before it is there: its title, and the first message to change and send. */
export function StartPanel({
  sheets,
  now,
}: {
  /** Null while it is not known. */
  sheets: RecordSheet[] | null;
  now: number;
}) {
  const desk = useDesk();
  const navigate = useNavigate();
  const { state } = useLocation() as { state: object | null };
  const { onBack } = useWayBack();
  const [params] = useSearchParams();
  const key = params.get("record");
  const found = sheets
    ?.flatMap(({ records }) => records)
    .find((record) => recordKey(record) === key);
  // What was typed stays in sight when the record leaves the list meanwhile.
  const [last, setLast] = useState(found);
  if (found && found !== last) {
    setLast(found);
  }
  const record = found ?? last;
  const composer = useRef<ComposerHandle>(null);
  const isKnown = record !== undefined;
  useEffect(() => {
    if (record && !record.thread) {
      desk.begin(record);
    }
  }, [desk, record]);
  useEffect(() => {
    if (isKnown) {
      composer.current?.focus();
    }
  }, [isKnown]);

  const thread = found?.thread;
  return (
    <section
      aria-label={record ? `Start a thread about ${record.title}` : "Start a thread"}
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
        <p className="section-label">New thread</p>
        <h2 className="text-lead line-clamp-3 font-extrabold [overflow-wrap:anywhere]">
          <CodeWords text={record?.title ?? "Start a thread"} still />
        </h2>
        {record && <LookClosely text={record.title} />}
        {record?.due && <p className="text-hint text-muted">{dueWords(record.due, now)}</p>}
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-[max(1rem,env(safe-area-inset-left))] py-2 lg:px-8">
        {!sheets && (
          <p role="status" className="text-hint text-muted">
            Loading
          </p>
        )}
        {sheets && !found && <p role="alert">This is not in the list any more.</p>}
        {record && !thread && (
          <p className="text-hint text-muted max-w-2xl">
            Nothing is sent yet. Change the message below as you like. The{" "}
            {recordKind(record.sheet).toLowerCase()} goes with it.
          </p>
        )}
        {record && thread && (
          <>
            <p role="status">This has a thread by now.</p>
            <Link
              to={placeOf({ thread: thread.id, message: thread.message })}
              replace
              className="pill mt-2"
            >
              Open the thread
            </Link>
          </>
        )}
      </div>
      {record && !thread && (
        <div className="px-[max(1rem,env(safe-area-inset-left))] pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:px-8">
          <p className="max-w-2xl pb-2">
            <RecordChip record={record} title={record.title} />
          </p>
          <Composer
            ref={composer}
            box={startBox(record)}
            label="First message"
            raised={false}
            onSent={(message) =>
              // In the place of this view, so that Back does not lead to it again.
              void navigate(`/chat/${message.thread}`, {
                replace: true,
                state: { ...state, write: true },
              })
            }
          />
        </div>
      )}
      {record && !thread && <DropTarget box={startBox(record)} composer={composer} />}
    </section>
  );
}
