import type { AllDone } from "@opsbot-desk/server/api";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { openWords } from "@/lib/archive.ts";
import { type PendingNotYet, summaryOf } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { moment } from "@/lib/format.ts";
import { leavingOf } from "@/lib/leaving.ts";
import type { Line } from "@/lib/stage.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { Held, LookClosely } from "./ApprovalCard.tsx";
import { ArchiveAnyway, Leaving } from "./Archive.tsx";
import { CodeWords, Written } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { StageLine } from "./StageLine.tsx";

/** What was done, and what was left out on purpose. */
function Details({ did, left }: Pick<AllDone, "did" | "left">) {
  const id = useId();
  return (
    <>
      {did.length > 0 && (
        <ul className="mt-2 grid gap-1.5">
          {did.map((line, i) => (
            // They never change.
            // oxlint-disable-next-line react/no-array-index-key
            <li key={i} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2">
              <Icon name="check" size={16} className="text-done mt-1" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <Written text={line} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {left.length > 0 && (
        <div className="text-hint text-muted mt-3">
          <p id={id} className="font-semibold">
            Left out on purpose
          </p>
          <ul aria-labelledby={id} className="mt-0.5 grid gap-0.5">
            {left.map((line, i) => (
              // They never change.
              // oxlint-disable-next-line react/no-array-index-key
              <li key={i} className="[overflow-wrap:anywhere]">
                <Written text={line} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <LookClosely text={[...did, ...left].join(" ")} />
    </>
  );
}

const Said = ({ words }: { words: string }) => (
  <p className="mt-2 [overflow-wrap:anywhere] whitespace-pre-wrap">
    <span className="text-muted">You said:</span> <CodeWords text={words} />
  </p>
);

/** Asks what is missing. Words are optional. It takes the focus when it opens, also after Undo. */
function Missing({
  before,
  onSend,
  onBack,
}: {
  before: PendingNotYet | undefined;
  onSend: (words: string) => void;
  onBack: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [words, setWords] = useState(before?.words ?? "");
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  return (
    <div
      className="mt-3"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // Or it would close the chat as well.
          event.stopPropagation();
          onBack();
        }
      }}
    >
      {before?.problem && (
        <p role="alert" className="text-hint mb-2">
          <b>This was not sent.</b> {before.problem}
        </p>
      )}
      <label className="text-hint grid gap-1">
        What is missing? (optional)
        <textarea
          ref={box}
          rows={2}
          maxLength={2000}
          value={words}
          onChange={({ target }) => setWords(target.value)}
          className="border-control bg-card text-body rounded-input w-full min-w-0 border px-3 py-2"
        />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="pill" onClick={() => onSend(words.trim())}>
          Send: not yet
        </button>
        <button type="button" className="quiet" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}

/** The two controls, while the card stands. What was just pressed is in their place until it is sent. */
function Offer({ done, now }: { done: AllDone; now: number }) {
  const desk = useDesk();
  const state = useDeskState();
  const { id, thread } = done;
  const pending = state.notYets[id];
  const summary = summaryOf(state);
  const bot = state.me?.bot ?? "Assistant";
  const leaving = leavingOf(state.archiving[thread]);
  const archive = useRef<HTMLButtonElement>(null);
  const notYet = useRef<HTMLButtonElement>(null);
  const [isWriting, setIsWriting] = useState(Boolean(pending));
  const [asked, setAsked] = useState<string | null>(null);

  // What was pressed here was taken back, or did not work.
  const wasLeaving = useRef(false);
  const leaves = leaving?.from === "card";
  useLayoutEffect(() => {
    if (wasLeaving.current && !leaves && document.activeElement === document.body) {
      archive.current?.focus({ preventScroll: true });
    }
    wasLeaving.current = leaves;
  }, [leaves]);

  const wasWriting = useRef(isWriting);
  useLayoutEffect(() => {
    if (wasWriting.current && !isWriting && document.activeElement === document.body) {
      notYet.current?.focus({ preventScroll: true });
    }
    wasWriting.current = isWriting;
  }, [isWriting]);

  if (leaving) {
    return (
      <div className="border-line mt-3 border-t">
        <Leaving
          thread={{ id: thread, title: summary?.title ?? "this thread" }}
          pending={leaving}
          at="card"
        />
      </div>
    );
  }
  if (pending?.state === "held" || pending?.state === "sending") {
    return (
      <>
        {pending.words && <Said words={pending.words} />}
        <Held
          words="Saying not yet"
          meanwhile="Not sent yet."
          sending={pending.state === "sending"}
          onUndo={() => desk.undoNotYet(id)}
        />
      </>
    );
  }
  if (isWriting) {
    return (
      <Missing
        before={pending}
        onSend={(words) => desk.answerNotYet(done, words ? { words } : {})}
        onBack={() => setIsWriting(false)}
      />
    );
  }
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          ref={archive}
          className="pill"
          aria-label="Archive this thread"
          onClick={() => {
            const words = summary && openWords(summary, bot, now);
            if (words) {
              setAsked(words);
            } else {
              desk.archive(thread, "card");
            }
          }}
        >
          <Icon name="archive" size={18} />
          Archive
        </button>
        <button type="button" ref={notYet} className="quiet" onClick={() => setIsWriting(true)}>
          Not yet
        </button>
      </div>
      <p className="text-hint text-muted mt-2">
        Archiving deletes nothing. You can also leave it here.
      </p>
      {asked && (
        <ArchiveAnyway
          title={summary?.title ?? "this thread"}
          words={asked}
          onArchive={() => desk.archive(thread, "card")}
          onClose={() => setAsked(null)}
        />
      )}
    </>
  );
}

/** What came of it, in a line or two. */
function Outcome({
  done: { answer, withdrawn },
  now,
  line,
}: {
  done: AllDone;
  now: number;
  line: Line | null | undefined;
}) {
  const { me } = useDeskState();
  if (withdrawn) {
    return (
      <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
        Withdrawn, {moment(withdrawn.at, now)}
        {withdrawn.reason && <CodeWords text={`: ${withdrawn.reason}`} />}
      </p>
    );
  }
  if (answer?.answer === "archived") {
    return (
      <p className="text-hint text-muted mt-3 flex items-center gap-2">
        <Icon name="archive" size={16} className="motion-safe:animate-land" />
        <span>
          <b className="text-ink font-semibold">Archived</b>
          {answer.by === "bot" && ` by ${me?.bot ?? "the bot"}`}, {moment(answer.at, now)}
        </span>
      </p>
    );
  }
  return (
    answer && (
      <>
        <p className="mt-2 font-semibold">Not yet</p>
        {answer.words && <Said words={answer.words} />}
        <p className="text-hint text-muted mt-1">You said so, {moment(answer.at, now)}.</p>
        {line && <StageLine line={line} iconFirst className="mt-1" />}
      </>
    )
  );
}

/**
 * The bot says that all is done here. The person archives the chat with one tap, or says what is
 * missing. It is an offer, and looks like one: nothing on it says that it waits for them.
 */
export function DoneCard({
  done,
  now,
  line,
}: {
  done: AllDone;
  now: number;
  /** How far a Not yet has come. Nothing once the bot has begun to act on it. */
  line?: Line | null | undefined;
}) {
  const { summary, did, left, answer, withdrawn } = done;
  const open = !answer && !withdrawn;
  const stands = open || answer?.answer === "archived";
  const card = useRef<HTMLElement>(null);
  const inWords = useInWords();
  const failed = useDeskState().notYets[done.id];

  // Once it is archived the control that did it is gone, and the focus with it.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) {
      card.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-label={`${stands ? "All done" : "Said to be done"}: ${inWords(summary)}`}
      className="border-line bg-page rounded-input mt-2 border px-4 py-3"
    >
      <p className="flex items-center gap-2">
        {stands && (
          <Icon name="done" className={cn("text-done", open && "motion-safe:animate-draw")} />
        )}
        <span className="section-label">{stands ? "All done" : "Said to be done"}</span>
      </p>
      <p
        className={cn(
          "mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap",
          stands ? "font-semibold" : "text-muted",
        )}
      >
        <Written text={summary} />
      </p>
      <LookClosely text={summary} />
      {stands && <Details did={did} left={left} />}
      {open ? <Offer done={done} now={now} /> : <Outcome done={done} now={now} line={line} />}
      {withdrawn && failed?.state === "failed" && failed.words && (
        <p role="alert" className="text-hint mt-2 [overflow-wrap:anywhere] whitespace-pre-wrap">
          <b>This was not sent:</b> <CodeWords text={failed.words} />
        </p>
      )}
    </section>
  );
}
