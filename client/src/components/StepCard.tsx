import type { CardRecord, YourStep } from "@opsbot-desk/server/api";
import { canAnswerStep, stepStands } from "@opsbot-desk/server/cards";
import { looksSecret } from "@opsbot-desk/server/secrets";
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { webAddress } from "@/lib/address.ts";
import type { SteppedAnswer } from "@/lib/api.ts";
import { NOT_COPIED, useCopy } from "@/lib/copy.ts";
import type { PendingStep } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { moment } from "@/lib/format.ts";
import { titleLook } from "@/lib/front.ts";
import { sheetName } from "@/lib/records.ts";
import { ReferencesContext, mergedWords, pullAt } from "@/lib/references.ts";
import type { Line } from "@/lib/stage.ts";
import {
  type Past,
  addressesOf,
  beginningOf,
  dayAhead,
  dayWords,
  dueWords,
  historyOf,
  piecesOf,
} from "@/lib/step.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { Held, LookClosely } from "./ApprovalCard.tsx";
import { CodeWords, InlineCode, Written } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { MergePull, WhatMerged } from "./MergePull.tsx";
import { ReferenceCard, ReferenceLink } from "./Reference.tsx";
import { StageLine } from "./StageLine.tsx";
import { WithChats } from "./ThreadChip.tsx";

const FIELD = "border-control bg-card text-body rounded-input w-full min-w-0 border px-3 py-2";

const LINK = "decoration-control hover:decoration-ink underline underline-offset-[0.2em]";

/** A link in a line. That of a pull request shows how it stands, when that is known. */
function PieceLink({ href, text }: { href: string; text: string }) {
  const references = useContext(ReferencesContext);
  return pullAt(href, references) ? (
    <ReferenceLink href={href} className={LINK}>
      {text === href ? null : <CodeWords text={text} still />}
    </ReferenceLink>
  ) : (
    <a href={href} target="_blank" rel="noreferrer" title={href} className={LINK}>
      <CodeWords text={text} still />
    </a>
  );
}

/** One line of how to do it, with its links and its code. */
function Pieces({ line }: { line: string }) {
  let at = 0;
  return piecesOf(line).map(({ text, href, isCode }) => {
    at += text.length;
    return isCode ? (
      <InlineCode key={at} text={text} />
    ) : href ? (
      <PieceLink key={at} href={href} text={text} />
    ) : (
      <WithChats key={`words-${at}`} text={text} />
    );
  });
}

/** A text to copy, as it is. Where the browser does not let the page copy, it is selected. */
export function CopyBox({ label, text }: { label: string; text: string }) {
  const box = useRef<HTMLPreElement>(null);
  const [came, copy] = useCopy(text, box);
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-hint text-muted min-w-0 [overflow-wrap:anywhere]">
          <CodeWords text={label} />
        </span>
        <button
          type="button"
          className="quiet -mr-3 shrink-0"
          aria-label={`Copy: ${label}`}
          onClick={() => void copy()}
        >
          <Icon name={came === "copied" ? "check" : "copy"} size={16} />
          {came === "copied" ? "Copied" : "Copy"}
        </button>
      </div>
      <pre
        ref={box}
        // So that a keyboard can scroll it.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        aria-label={label}
        className="border-line bg-card rounded-input text-hint max-h-60 overflow-auto border px-3 py-2 font-mono [overflow-wrap:anywhere] whitespace-pre-wrap"
      >
        {text}
      </pre>
      <LookClosely text={`${label} ${text}`} />
      <span role="status" className={cn("text-hint", came !== "selected" && "sr-only")}>
        {came === "copied" && "Copied"}
        {came === "selected" && NOT_COPIED}
      </span>
    </div>
  );
}

/** What to do, and all that helps with it. `merge` goes right below the pull request. */
function Instructions({ step, now, merge }: { step: YourStep; now: number; merge: ReactNode }) {
  const { why, waits, due, how, copy } = step;
  const link = step.link ? webAddress(step.link) : null;
  const pull = pullAt(step.link ?? "", useContext(ReferencesContext));
  return (
    <>
      <p className="mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
        <Written text={why} />
      </p>
      <LookClosely text={why} />
      {waits && (
        <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
          Waiting on this: <Written text={waits} />
        </p>
      )}
      <LookClosely text={waits ?? ""} />
      {due && <p className="text-hint mt-1 font-semibold">{dueWords(due, now)}</p>}
      {how.length > 0 && (
        <ol className="mt-3 grid gap-2">
          {how.map((line, i) => (
            // They never change.
            // oxlint-disable-next-line react/no-array-index-key
            <li key={i} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2">
              <span aria-hidden="true" className="text-muted">
                {i + 1}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <Pieces line={line} />
                <LookClosely text={line} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {pull && <ReferenceCard reference={pull} said={undefined} />}
      {merge}
      {link && (
        <a
          href={link.href}
          target="_blank"
          rel="noreferrer"
          title={link.href}
          aria-label={`Open ${link.hostname} in a new tab`}
          className="pill mt-3 w-fit"
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">Open {link.hostname}</span>
          <Icon name="out" size={16} />
        </a>
      )}
      {copy.map(({ label, text }, i) => (
        // The same text can be there twice, and they never change.
        // oxlint-disable-next-line react/no-array-index-key
        <CopyBox key={i} label={label} text={text} />
      ))}
    </>
  );
}

const SECRET =
  "Never paste a secret here. It goes in a file on the bot’s host, and you give the file’s path.";

/** Asks for what an answer needs before it can be given. It takes the focus when it opens. */
function More({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      box.current?.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true }),
    [],
  );
  return (
    <div
      ref={box}
      className="mt-3"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // Or it would close the drawer beside the chat as well.
          event.stopPropagation();
          onBack();
        }
      }}
    >
      {children}
    </div>
  );
}

const DONE_MEANS = "Done says that you did it. It approves nothing.";

function NotAnswered({ problem }: { problem: string | null | undefined }) {
  return (
    problem && (
      <p role="alert" className="text-hint mb-2">
        <b>This was not answered.</b> {problem}
      </p>
    )
  );
}

/** GitHub's word. Only the person, or the bot's check, says that the step is done. */
function Merged({ step }: { step: YourStep }) {
  const merged = mergedWords(addressesOf(step), useContext(ReferencesContext));
  return (
    merged && (
      <p role="status" data-merged className="mt-3 font-semibold [overflow-wrap:anywhere]">
        {merged.words}
        {merged.isAll && (
          <span className="text-muted font-normal"> If that is the whole step, press Done.</span>
        )}
      </p>
    )
  );
}

/** In the place of the form on the front page: the one action there, and what it says. */
function FrontForm({
  step: { returns, returns_optional: isOptional },
  step,
  before,
  action,
}: {
  step: YourStep;
  before: PendingStep | undefined;
  action: ReactNode;
}) {
  const needsText = returns !== null && !isOptional;
  const canMerge = pullAt(step.link ?? "", useContext(ReferencesContext))?.merge;
  return (
    <div className="mt-4">
      <NotAnswered problem={before?.problem} />
      <Merged step={step} />
      <div className="mt-3">{action}</div>
      {returns && (
        <p className="text-hint text-muted mt-2 [overflow-wrap:anywhere]">
          {needsText ? "Its card asks for: " : "On its card you can also give: "}
          <CodeWords text={returns} still />
        </p>
      )}
      {canMerge ? (
        <p className="text-hint text-muted mt-2">
          On its card you can merge it, or say that it is done.
        </p>
      ) : (
        !needsText && <p className="text-hint text-muted mt-2">{DONE_MEANS}</p>
      )}
    </div>
  );
}

/**
 * The step, and how the person answers it. An answer taken back, or that failed, is there to go on
 * from.
 */
function Form({
  step,
  before,
  now,
}: {
  step: YourStep;
  before: PendingStep | undefined;
  now: number;
}) {
  const desk = useDesk();
  const id = useId();
  const { returns, returns_optional: isOptional } = step;
  const first = dayAhead(1, now);
  const last = dayAhead(365, now);
  const [words, setWords] = useState(before?.words ?? "");
  const [value, setValue] = useState(before?.value ?? "");
  const [day, setDay] = useState(before?.day ?? first);
  const [asking, setAsking] = useState<"cant" | "later" | null>(
    before && before.answer !== "done" ? before.answer : null,
  );
  const [noting, setNoting] = useState(Boolean(before?.words));
  const buttons = useRef<Partial<Record<"cant" | "later", HTMLButtonElement | null>>>({});
  const [back, setBack] = useState<"cant" | "later" | null>(null);
  useEffect(() => {
    if (back) {
      buttons.current[back]?.focus({ preventScroll: true });
    }
  }, [back]);

  const pull = pullAt(step.link ?? "", useContext(ReferencesContext));
  const isMerging = useDeskState().merges[step.id]?.state === "sending";

  const said = words.trim();
  // A single line, as it is stored: what is pasted can bring spaces along.
  const given = value.replaceAll(/\s+/gu, " ").trim();
  const isMissing = returns !== null && !isOptional && !given;
  const field = useRef<HTMLInputElement>(null);
  const isSecret = looksSecret(words) || (asking === null && looksSecret(given));
  const isDay = day >= first && day <= last;
  const showMissing = () => {
    setAsking(null);
    field.current?.focus();
  };
  const isLate = step.due !== null && asking === "later" && day > step.due.slice(0, 10);
  const send = (answer: SteppedAnswer) =>
    desk.answerStep(step, { ...answer, ...(said ? { words: said } : {}) });
  const ask = (what: "cant" | "later") => {
    setBack(null);
    setNoting(noting && Boolean(said));
    setAsking(what);
  };
  const goBack = () => {
    setBack(asking);
    // What was typed is sent with any answer, so it stays in sight.
    setNoting(noting || Boolean(said));
    setAsking(null);
  };
  const box = (label: string) => (
    <label className="text-hint grid gap-1">
      {label}
      <textarea
        rows={2}
        maxLength={2000}
        value={words}
        aria-describedby={`${id}-secret`}
        onChange={({ target }) => setWords(target.value)}
        className={FIELD}
      />
    </label>
  );
  const backButton = (
    <button type="button" className="quiet" onClick={goBack}>
      Back
    </button>
  );

  const merge = pull && !isSecret && (
    <MergePull
      step={step}
      pull={pull}
      words={said}
      value={returns === null ? "" : given}
      missing={isMissing ? returns : null}
      onMissing={showMissing}
    />
  );
  const answers = (
    <div className="border-line mt-4 border-t pt-3">
      <NotAnswered problem={before?.problem} />
      {asking === null && (
        <>
          {returns && (
            <>
              <label className="text-hint grid gap-1 [overflow-wrap:anywhere]">
                <CodeWords text={isOptional ? `${returns} (optional)` : returns} still />
                <input
                  ref={field}
                  type="text"
                  required={!isOptional}
                  maxLength={300}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={value}
                  aria-describedby={`${id}-secret`}
                  onChange={({ target }) => setValue(target.value)}
                  className={cn(FIELD, "min-h-tap")}
                />
              </label>
              <LookClosely text={returns} />
            </>
          )}
          {noting && <div className={cn(returns && "mt-3")}>{box("A few words, if you like")}</div>}
        </>
      )}
      {asking === "cant" && (
        <More key="cant" onBack={goBack}>
          {box("What is in the way")}
        </More>
      )}
      {asking === "later" && (
        <More key="later" onBack={goBack}>
          <label className="text-hint grid w-fit gap-1">
            Not before this day
            <input
              type="date"
              required
              min={first}
              max={last}
              value={day}
              onChange={({ target }) => setDay(target.value)}
              className={cn(FIELD, "min-h-tap")}
            />
          </label>
          {isLate && step.due && (
            <p role="status" className="text-hint mt-1 font-semibold">
              That is after the day it is due: {dueWords(step.due, now)}
            </p>
          )}
          {noting && <div className="mt-3">{box("A few words, if you like")}</div>}
        </More>
      )}
      <p id={`${id}-secret`} className="text-hint text-muted mt-2">
        {SECRET}
      </p>
      {isSecret && (
        <p role="alert" className="text-hint mt-2 font-semibold">
          This looks like a token or a key. Take it out, and give the path of the file it is in.
        </p>
      )}
      {asking === null && isMissing && (
        <p id={`${id}-missing`} className="text-hint text-muted mt-2 [overflow-wrap:anywhere]">
          Enter <CodeWords text={returns ?? ""} still /> first
        </p>
      )}
      <Merged step={step} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {asking === null && (
          <>
            <button
              type="button"
              className="pill bg-ink text-page border-ink aria-disabled:cursor-default aria-disabled:opacity-50"
              disabled={isSecret || isMerging}
              // Not `disabled`, so that it can have the focus and a screen reader says why.
              aria-disabled={isMissing}
              aria-describedby={isMissing ? `${id}-missing` : undefined}
              onClick={() => {
                if (isMissing) {
                  field.current?.focus();
                } else {
                  send({ answer: "done", ...(returns && given ? { value: given } : {}) });
                }
              }}
            >
              Done
            </button>
            <button
              type="button"
              className="pill disabled:opacity-50"
              disabled={isMerging}
              ref={(button) => void (buttons.current.cant = button)}
              onClick={() => ask("cant")}
            >
              Can’t
            </button>
            <button
              type="button"
              className="pill disabled:opacity-50"
              disabled={isMerging}
              ref={(button) => void (buttons.current.later = button)}
              onClick={() => ask("later")}
            >
              Later
            </button>
          </>
        )}
        {asking === "cant" && (
          <>
            <button
              type="button"
              className="pill bg-ink text-page border-ink"
              disabled={isSecret || !said}
              onClick={() => send({ answer: "cant" })}
            >
              I can’t do this
            </button>
            {backButton}
          </>
        )}
        {asking === "later" && (
          <>
            <button
              type="button"
              className="pill bg-ink text-page border-ink"
              disabled={isSecret || !isDay}
              onClick={() => send({ answer: "later", day, until: beginningOf(day).toISOString() })}
            >
              {isDay ? `Later, until ${dayWords(day, now)}` : "Choose a day after today"}
            </button>
            {backButton}
          </>
        )}
      </div>
      {asking === null && !noting && (
        <button type="button" className="quiet -ml-3" onClick={() => setNoting(true)}>
          Add words
        </button>
      )}
      <p className="text-hint text-muted mt-2">{DONE_MEANS}</p>
    </div>
  );
  return (
    <>
      <Instructions step={step} now={now} merge={merge} />
      {answers}
    </>
  );
}

const Said = ({ children }: { children: ReactNode }) => (
  <p className="mt-2 [overflow-wrap:anywhere] whitespace-pre-wrap">{children}</p>
);

/** What was said, in full: the text the bot asked for, and the words. */
function Given({
  step,
  value,
  words,
}: {
  step: YourStep;
  value?: string | null;
  words?: string | null;
}) {
  return (
    <>
      {value && (
        <Said>
          <span className="text-muted">
            <CodeWords text={step.returns ?? ""} still />:
          </span>{" "}
          <CodeWords text={value} />
        </Said>
      )}
      {words && (
        <Said>
          <span className="text-muted">You said:</span> <CodeWords text={words} />
        </Said>
      )}
    </>
  );
}

function History({ past }: { past: Past[] }) {
  const id = useId();
  return (
    past.length > 0 && (
      <div className="border-line text-hint text-muted mt-3 border-t pt-2">
        <p id={id} className="font-semibold">
          Before this
        </p>
        <ol aria-labelledby={id} className="grid gap-1">
          {past.map(({ key, words }) => (
            <li key={key} className="[overflow-wrap:anywhere]">
              <CodeWords text={words} />
            </li>
          ))}
        </ol>
      </div>
    )
  );
}

/** Which record the card is the face of, by the name it has now, and the way to its page. */
function Face({ record, title }: { record: CardRecord; title: string }) {
  const { sheet, url } = record;
  const name = record.title === title ? null : record.title;
  const words = `${sheetName(sheet)}${name ? `: ${name}` : ""}`;
  const link = url ? webAddress(url) : null;
  return (
    <>
      <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
        {link ? (
          <a
            href={link.href}
            target="_blank"
            rel="noreferrer"
            title={link.href}
            aria-label={`${words}. Open ${link.hostname} in a new tab`}
            className="decoration-control hover:decoration-ink min-h-tap inline-flex items-center gap-1 underline underline-offset-[0.2em]"
          >
            <CodeWords text={words} still />
            <Icon name="out" size={14} />
          </a>
        ) : (
          <CodeWords text={words} />
        )}
      </p>
      <LookClosely text={name ?? ""} />
    </>
  );
}

/**
 * A step only the person can take. They say that it is done, that they cannot, or not now. After a
 * done the bot looks, and when it is not done the card needs them again.
 */
export function StepCard({
  step,
  now,
  line,
  front,
}: {
  step: YourStep;
  now: number;
  /** How far the last answer has come. Nothing once the bot has begun to act on it. */
  line?: Line | null | undefined;
  /** As the current item of the front page: the one action there, in the place of the form. */
  front?: ReactNode;
}) {
  const desk = useDesk();
  const { steps, me } = useDeskState();
  const pending = steps[step.id];
  const [early, setEarly] = useState(false);
  const inWords = useInWords();
  const at = new Date(now).toISOString();
  const stands = stepStands(step, at);
  const last = step.answers.at(-1);
  const { withdrawn, title, record } = step;
  const isLater = stands === "later";
  const open = canAnswerStep(step, at) && !isLater;
  const held = pending?.state === "held" || pending?.state === "sending" ? pending : null;
  const stage = line && <StageLine line={line} iconFirst className="mt-1" />;
  const form = front ? (
    // A merge is asked for on the card, and not here.
    <>
      <Instructions step={step} now={now} merge={null} />
      <FrontForm step={step} before={pending} action={front} />
    </>
  ) : (
    // A new answer starts afresh.
    <Form key={step.answers.length} step={step} before={pending} now={now} />
  );

  const body = () => {
    if (held && canAnswerStep(step, at)) {
      const what = {
        done: "Saying that it is done",
        cant: "Saying that you can’t",
        later: `Later, until ${held.day ? dayWords(held.day, now) : ""}`,
      };
      return (
        <>
          <Given step={step} value={held.value ?? null} words={held.words ?? null} />
          <Held
            words={what[held.answer]}
            meanwhile="Not sent yet."
            sending={held.state === "sending"}
            onUndo={() => desk.undoStep(step.id)}
          />
        </>
      );
    }
    switch (stands) {
      case "withdrawn":
        return (
          <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
            Withdrawn, {moment(withdrawn?.at ?? at, now)}
            {withdrawn?.reason && <CodeWords text={`: ${withdrawn.reason}`} />}
          </p>
        );
      case "elsewhere":
        return (
          <>
            <div className="mt-2 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
              <Icon name="check" className="text-done mt-0.5" />
              <p className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">
                <b className="font-semibold">Done outside the Desk</b>
                {record?.closed?.outcome && <CodeWords text={`: ${record.closed.outcome}`} />}
              </p>
            </div>
            <LookClosely text={record?.closed?.outcome ?? ""} />
            <p className="text-hint text-muted mt-2">
              {me?.bot ?? "The bot"} said so, {moment(record?.closed?.at ?? at, now)}.
            </p>
          </>
        );
      case "cant":
        return (
          <>
            <Said>
              <b className="font-semibold">Can’t:</b> <CodeWords text={last?.words ?? ""} />
            </Said>
            <p className="text-hint text-muted mt-2">You said so, {moment(last?.at ?? at, now)}.</p>
            {stage}
          </>
        );
      case "later":
        return (
          <>
            <p className="mt-2 font-semibold">
              Later: until {last?.day ? dayWords(last.day, now) : ""}
            </p>
            <Given step={step} words={last?.words ?? null} />
            {stage}
            {early || pending ? (
              form
            ) : (
              <button type="button" className="quiet -ml-3" onClick={() => setEarly(true)}>
                Show the step
              </button>
            )}
          </>
        );
      case "unchecked":
      case "checked":
        return (
          <>
            {last?.check ? (
              <div className="mt-2 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
                <Icon name="check" className="text-done mt-0.5" />
                <p className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">
                  <b className="font-semibold">Done, and checked:</b>{" "}
                  <CodeWords text={last.check.text} />
                </p>
              </div>
            ) : (
              <p className="mt-2 font-semibold">Done, not yet checked</p>
            )}
            <LookClosely text={last?.check?.text ?? ""} />
            <Given step={step} value={last?.value ?? null} words={last?.words ?? null} />
            {last?.merge && <WhatMerged merge={last.merge} by={last.by} />}
            <p className="text-hint text-muted mt-2">
              You said so, {moment(last?.at ?? at, now)}.
              {last?.check && ` Checked, ${moment(last.check.at, now)}.`}
            </p>
            {stage}
          </>
        );
      default:
        return (
          <>
            {stands === "failed" && last?.check && (
              <div className="border-ink bg-card rounded-input mt-2 mb-3 grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 border px-3 py-2">
                <Icon name="alert" className={cn("mt-0.5", !front && "text-go")} />
                <div className="min-w-0">
                  <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                    <b className="font-semibold">Checked, and not done yet:</b>{" "}
                    <CodeWords text={last.check.text} />{" "}
                    <span className="text-hint text-muted">{moment(last.check.at, now)}</span>
                  </p>
                  <LookClosely text={last.check.text} />
                </div>
              </div>
            )}
            {form}
          </>
        );
    }
  };

  const Title = front ? "h2" : "p";
  return (
    <section
      aria-label={`Your step: ${inWords(title)}`}
      className={cn(
        !front && "border-line bg-page rounded-input mt-2 border px-4 py-3",
        !front && open && "border-ink",
      )}
    >
      {!front && <p className="section-label">{open ? "Your step" : "Step for you"}</p>}
      <Title
        className={
          front
            ? titleLook(title)
            : cn("mt-1 font-semibold [overflow-wrap:anywhere]", withdrawn && "text-muted")
        }
      >
        <Written text={title} />
      </Title>
      <LookClosely text={title} />
      {record && <Face record={record} title={title} />}
      {body()}
      <History past={historyOf(step, stands, now)} />
    </section>
  );
}
