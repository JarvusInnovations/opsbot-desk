import {
  APPROVAL_MODES,
  type ActionAnswer,
  type ApprovalAction,
  type ApprovalRequest,
  type ApprovalsMode,
  type Attachment,
} from "@opsbot-desk/server/api";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  answerOf,
  hidesSomething,
  outcomeWords,
  reportOf,
  tiedTo,
  unusualIn,
  withdrawalOf,
} from "@/lib/approval.ts";
import { type PendingAnswer, UNDO_MS, withdrawalKey } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { moment, until } from "@/lib/format.ts";
import { titleLook } from "@/lib/front.ts";
import type { Line } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { CodeWords } from "./Code.tsx";
import { FileLink } from "./Files.tsx";
import { Icon } from "./Icon.tsx";
import { StageLine } from "./StageLine.tsx";
import { WhyOff } from "./WhyOff.tsx";

/** Approved, and neither taken nor withdrawn yet. */
const isUnused = ({ decision, used, withdrawn }: ActionAnswer) =>
  decision === "approved" && !used && !withdrawn;

/** Said after words that have characters which can pass for others. */
export function LookClosely({ text }: { text: string }) {
  const unusual = unusualIn(text);
  return unusual ? (
    <span className="text-hint block font-semibold [overflow-wrap:anywhere]">
      Look closely: “{unusual.word}” has characters that are not plain English letters:{" "}
      {unusual.characters}
    </span>
  ) : null;
}

/** What will be run or sent, word for word. */
function Shown({ action, files }: { action: ApprovalAction; files: Attachment[] }) {
  const { show } = action;
  if (!show) {
    return null;
  }
  if ("text" in show) {
    return (
      <>
        {hidesSomething(show.text) ? (
          <p className="text-hint mt-1 font-semibold">
            Look closely: what will be run or sent has characters that cannot be seen or that change
            its order.
          </p>
        ) : (
          <LookClosely text={show.text} />
        )}
        <details className="text-hint mt-1">
          <summary className="min-h-tap text-muted hover:text-ink decoration-control flex w-fit cursor-pointer list-none items-center gap-1 font-semibold underline underline-offset-[0.2em] [&::-webkit-details-marker]:hidden">
            <Icon name="down" size={16} />
            See exactly what
          </summary>
          <pre className="border-line bg-card rounded-input mt-1 max-h-[50vh] overflow-auto border px-3 py-2 font-mono [overflow-wrap:anywhere] whitespace-pre-wrap">
            {show.text}
          </pre>
        </details>
      </>
    );
  }
  const file = files.find((one) => one.id === show.file);
  return file ? (
    <FileLink
      file={file}
      isExact
      className="min-h-tap text-hint flex w-fit items-center gap-2 underline"
    >
      <Icon name="file" size={18} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
    </FileLink>
  ) : (
    <p className="text-hint">The file this is about is missing.</p>
  );
}

/** How far an answer can be relied on: a word, and the sentence behind it. */
function ModeMark({ mode }: { mode: ApprovalsMode }) {
  const { mark, means } = APPROVAL_MODES[mode];
  return (
    <details className="text-hint text-muted">
      <summary className="min-h-tap hover:text-ink decoration-control flex w-fit cursor-pointer list-none items-center gap-1 underline underline-offset-[0.2em] [&::-webkit-details-marker]:hidden">
        <Icon name="down" size={16} />
        {mark}
      </summary>
      <p className="pb-1">{means}</p>
    </details>
  );
}

/** What an action is, in the order a person judges it. */
function ActionWords({
  action,
  isTitled = false,
  still = false,
}: {
  action: ApprovalAction;
  /** Its line is the title of what is around it. */
  isTitled?: boolean;
  /** It is the name of a box to tick, so its code is not copied from here. */
  still?: boolean;
}) {
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      {!isTitled && (
        <>
          <b className="block font-semibold">
            <CodeWords text={action.line} still={still} />
          </b>
          <LookClosely text={action.line} />
        </>
      )}
      {action.changes && (
        <>
          <span className="text-hint block">
            <CodeWords text={action.changes} still={still} />
          </span>
          <LookClosely text={action.changes} />
        </>
      )}
      <span
        className={cn(
          "text-hint block",
          action.fingerprint && !action.fingerprint_of ? "text-muted" : "font-semibold",
        )}
        title={action.fingerprint}
      >
        <CodeWords text={tiedTo(action)} still={still} />
      </span>
    </span>
  );
}

/** The time left to undo, in the last row of a grid of two columns. */
export function RunOut() {
  return (
    <span
      aria-hidden="true"
      className="bg-line col-span-2 mt-2 h-1 w-full overflow-hidden rounded-full"
    >
      <span
        className="bg-ink animate-run-out block h-full origin-left"
        style={{ animationDuration: `${UNDO_MS}ms` }}
      />
    </span>
  );
}

/**
 * What was just tapped, for as long as it can be taken back. Nothing has left the page yet, and
 * `meanwhile` says what that means.
 */
export function Held({
  words,
  meanwhile,
  sending,
  onUndo,
}: {
  words: string;
  meanwhile: string;
  sending: boolean;
  onUndo: () => void;
}) {
  const undo = useRef<HTMLButtonElement>(null);
  // The button just pressed is gone, and this is what may be wanted next.
  useEffect(() => undo.current?.focus({ preventScroll: true }), []);
  return (
    <div className="border-line mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t pt-2">
      <p role="status" className="font-semibold">
        <CodeWords text={words} still />.{" "}
        <span className="text-muted font-normal">{sending ? "Sending." : meanwhile}</span>
      </p>
      {!sending && (
        <button type="button" ref={undo} className="pill" onClick={onUndo}>
          Undo
        </button>
      )}
      {!sending && <RunOut />}
    </div>
  );
}

/** Takes back a yes that the bot has not used yet. */
function Withdraw({ request, action }: { request: ApprovalRequest; action: ApprovalAction }) {
  const desk = useDesk();
  const pending = useDeskState().withdrawals[withdrawalKey(request.id, action.id)];
  if (pending?.state === "held" || pending?.state === "sending") {
    return (
      <Held
        words="Withdrawing"
        meanwhile="Not sent yet, so your yes still counts."
        sending={pending.state === "sending"}
        onUndo={() => desk.undoWithdrawal(request.id, action.id)}
      />
    );
  }
  return (
    <>
      {pending?.problem && (
        <p role="alert" className="text-hint mt-1">
          <b>This was not withdrawn.</b> {pending.problem}
        </p>
      )}
      <button
        type="button"
        className="pill mt-2"
        aria-label={`Withdraw the approval: ${action.line}`}
        onClick={() => desk.withdraw(request, action.id)}
      >
        Withdraw
      </button>
    </>
  );
}

/** Each action with what was decided, and what came of it once the bot has said. */
function Decided({
  request,
  files,
  answers,
  now,
  open = false,
}: {
  request: ApprovalRequest;
  files: Attachment[];
  answers: Record<string, ActionAnswer>;
  now: number;
  /** An approval on it that was not used yet still counts, and so can be withdrawn. */
  open?: boolean;
}) {
  return (
    <ol className="mt-3 grid gap-3">
      {request.actions.map((action) => {
        const answer = answers[action.id];
        const yes = answer?.decision === "approved";
        return (
          <li key={action.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
            <Icon
              name={yes && !answer.withdrawn ? "check" : "close"}
              className={cn("mt-0.5", yes && !answer.withdrawn && "text-done")}
            />
            <div className="min-w-0">
              <ActionWords action={action} />
              <p className="text-hint">
                <b>{yes ? "Approved" : "Declined"}</b>
                {answer?.used && (
                  <span className="[overflow-wrap:anywhere]">
                    {". "}
                    {reportOf(answer.used, now)}
                  </span>
                )}
                {answer?.withdrawn && <span>. {withdrawalOf(answer.withdrawn, now)}</span>}
              </p>
              <Shown action={action} files={files} />
              {open && answer && isUnused(answer) && <Withdraw request={request} action={action} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Each action before anything is decided, where it is not chosen. */
function Actions({
  request,
  files,
  isTitled = false,
}: {
  request: ApprovalRequest;
  files: Attachment[];
  isTitled?: boolean;
}) {
  return (
    <ol className="mt-3 grid gap-3">
      {request.actions.map((action) => (
        <li key={action.id}>
          <ActionWords action={action} isTitled={isTitled} />
          <Shown action={action} files={files} />
        </li>
      ))}
    </ol>
  );
}

/** The time in which an answer can be taken back. Nothing has been sent yet. */
function Confirmation({
  request,
  pending,
  files,
  now,
  isTitled,
}: {
  request: ApprovalRequest;
  pending: PendingAnswer;
  files: Attachment[];
  now: number;
  isTitled: boolean;
}) {
  const desk = useDesk();
  const answers = Object.fromEntries(
    pending.decisions.map(({ action, decision }) => [action, { decision }]),
  );
  return (
    <>
      {isTitled ? (
        <Actions request={request} files={files} isTitled />
      ) : (
        <Decided request={request} files={files} answers={answers} now={now} />
      )}
      <Held
        words={outcomeWords(pending.decisions)}
        meanwhile="Not sent yet."
        sending={pending.state !== "held"}
        onUndo={() => desk.undoAnswer(request.id)}
      />
    </>
  );
}

const NotApproved = ({ problem }: { problem: string }) => (
  <p role="alert" className="text-hint mt-2">
    <b>Nothing was approved.</b> {problem}
  </p>
);

/** The card before it is answered. An answer taken back, or that failed, is there to go on from. */
function Form({
  request,
  files,
  before,
}: {
  request: ApprovalRequest;
  files: Attachment[];
  before: PendingAnswer | undefined;
}) {
  const desk = useDesk();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        before?.decisions.flatMap(({ action, decision }) =>
          decision === "approved" ? [action] : [],
        ),
      ),
  );
  const [words, setWords] = useState(before?.words ?? "");
  const [noting, setNoting] = useState(Boolean(before?.words));
  const { actions } = request;
  const several = actions.length > 1;
  const send = (yes: ReadonlySet<string>) => desk.answer(request, answerOf(request, yes, words));

  return (
    <>
      <ol className="mt-3 grid gap-3">
        {actions.map((action) => (
          <li
            key={action.id}
            className={cn("border-line border-t pt-3", !several && "border-0 pt-0")}
          >
            {several ? (
              <label className="min-h-tap grid cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
                <input
                  type="checkbox"
                  className="accent-ink mt-0.5 size-5"
                  checked={chosen.has(action.id)}
                  onChange={({ target }) => {
                    const next = new Set(chosen);
                    if (target.checked) {
                      next.add(action.id);
                    } else {
                      next.delete(action.id);
                    }
                    setChosen(next);
                  }}
                />
                <ActionWords action={action} still />
              </label>
            ) : (
              <ActionWords action={action} />
            )}
            <div className={cn(several && "pl-8")}>
              <Shown action={action} files={files} />
            </div>
          </li>
        ))}
      </ol>
      {noting ? (
        <label className="text-hint mt-3 grid gap-1">
          Your own words. They approve nothing more.
          <textarea
            rows={2}
            maxLength={2000}
            value={words}
            onChange={({ target }) => setWords(target.value)}
            className="border-control bg-card text-body rounded-input w-full border px-3 py-2"
          />
        </label>
      ) : (
        <button type="button" className="quiet -ml-3" onClick={() => setNoting(true)}>
          Add a few words
        </button>
      )}
      {before?.problem && <NotApproved problem={before.problem} />}
      <div className="mt-2 flex flex-wrap gap-2">
        {chosen.size > 0 && chosen.size < actions.length ? (
          <button
            type="button"
            className="pill bg-ink text-page border-ink"
            onClick={() => send(chosen)}
          >
            Approve {chosen.size} of {actions.length}
          </button>
        ) : (
          <button
            type="button"
            className="pill bg-ink text-page border-ink"
            onClick={() => send(new Set(actions.map((action) => action.id)))}
          >
            {several ? `Approve all ${actions.length}` : "Approve"}
          </button>
        )}
        <button type="button" className="pill" onClick={() => send(new Set())}>
          {several ? "No to all" : "No"}
        </button>
      </div>
      <p className="text-hint text-muted mt-3">
        {several && "Tick some to approve only those. "}
        If you do not answer, nothing happens.
      </p>
    </>
  );
}

/** What the bot may not do until the person says yes, here and nowhere else. */
export function ApprovalCard({
  request,
  files,
  now,
  line,
  front,
}: {
  request: ApprovalRequest;
  files: Attachment[];
  now: number;
  /** How far the answer has come. Nothing once the bot has begun to act on it. */
  line?: Line | null | undefined;
  /** As the current item of the front page: the one action there, in the place of the form. */
  front?: ReactNode;
}) {
  const { answers, me } = useDeskState();
  const pending = answers[request.id];
  const { answer, ends } = request;
  const over = Date.parse(ends) <= now;
  const off = me?.approvals.on === false;
  const given = Object.values(answer?.actions ?? {});
  /** As it was when it was answered, or else as it would be now. */
  const mode = answer?.mode ?? (me?.approvals.on ? me.approvals.mode : "off");
  /** What the end time is still about. */
  const open = given.some(isUnused);
  const [first, ...more] = request.actions;
  /** On the front page one action is the title, and is not said again below it. */
  const isTitled = Boolean(front) && more.length === 0;

  const body = () => {
    if (answer) {
      return (
        <>
          <Decided
            request={request}
            files={files}
            answers={answer.actions}
            now={now}
            open={!over && !off}
          />
          {answer.words && (
            <p className="text-hint mt-3 [overflow-wrap:anywhere]">
              You added: <CodeWords text={answer.words} />
            </p>
          )}
          <p className="text-hint text-muted mt-3">
            {outcomeWords(Object.values(answer.actions))}, {moment(answer.at, now)}.
          </p>
          {line && <StageLine line={line} iconFirst className="mt-1" />}
        </>
      );
    }
    if (pending?.state === "held" || pending?.state === "sending") {
      return (
        <Confirmation
          request={request}
          pending={pending}
          files={files}
          now={now}
          isTitled={isTitled}
        />
      );
    }
    if (over || off) {
      return (
        <>
          <Actions request={request} files={files} isTitled={isTitled} />
          <p role="status" className={cn("text-hint mt-3", !over && "font-semibold")}>
            {over
              ? "The time to answer has passed. Nothing was approved."
              : "Approvals are off on this Desk, so this cannot be answered here."}
          </p>
          {!over && (
            <div className="text-hint">
              <WhyOff />
            </div>
          )}
          {front && <div className="mt-3">{front}</div>}
        </>
      );
    }
    return front ? (
      <>
        <Actions request={request} files={files} isTitled={isTitled} />
        {pending?.problem && <NotApproved problem={pending.problem} />}
        <div className="mt-4">{front}</div>
        <p className="text-hint text-muted mt-3">If you do not answer, nothing happens.</p>
      </>
    ) : (
      <Form request={request} files={files} before={pending} />
    );
  };

  return (
    <section
      aria-label="Approval request"
      className={cn(
        !front && "border-line bg-page rounded-input mt-2 border px-4 py-3",
        !front && !answer && !over && !off && "border-ink",
      )}
    >
      {front ? (
        <>
          <h2 className={titleLook(isTitled ? (first?.line ?? "") : "")}>
            {isTitled ? (
              <CodeWords text={first?.line ?? ""} />
            ) : (
              `${request.actions.length} actions to decide on`
            )}
          </h2>
          {isTitled && <LookClosely text={first?.line ?? ""} />}
        </>
      ) : (
        <p className="section-label">{answer ? "Approval" : "Needs your approval"}</p>
      )}
      <p className="mt-1 [overflow-wrap:anywhere]">
        <CodeWords text={request.why} />
      </p>
      <LookClosely text={request.why} />
      {!answer && request.waits && (
        <>
          <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
            Waiting on this: <CodeWords text={request.waits} />
          </p>
          <LookClosely text={request.waits} />
        </>
      )}
      {!over && (!answer || open) && (
        <p className="text-hint text-muted mt-1">
          {answer
            ? `Good until ${until(ends, now)}.`
            : `You can answer until ${until(ends, now)}. A yes ends then too.`}
        </p>
      )}
      {body()}
      {mode !== "off" && <ModeMark mode={mode} />}
    </section>
  );
}
