import type { ChangedDecision, DecisionItem, Decisions } from "@opsbot-desk/server/api";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import {
  type Flipped,
  confirming,
  flippedFrom,
  numbersWords,
  sendWords,
  split,
  states,
  unsaid,
} from "@/lib/decisions.ts";
import type { PendingDecisions } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { moment } from "@/lib/format.ts";
import type { Line } from "@/lib/stage.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { Held, LookClosely } from "./ApprovalCard.tsx";
import { CodeWords, Written, WrittenStill } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { StageLine } from "./StageLine.tsx";

/** Longer than this, a detail is one line on a phone until it is tapped. */
const LONG = 90;
/** With a longer word for Keep, the control is under the statement on a phone. */
const LONG_WORD = 8;

/** What is behind a statement. */
function Detail({ text }: { text: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const look = "text-hint text-muted [overflow-wrap:anywhere] whitespace-pre-wrap";
  if (text.length <= LONG && !text.includes("\n")) {
    return (
      <p className={look}>
        <Written text={text} />
      </p>
    );
  }
  return (
    <>
      <p className={cn(look, "max-md:hidden")}>
        <Written text={text} />
      </p>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="min-h-tap -mt-1.5 -mb-2.5 grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 text-left md:hidden"
      >
        <span className={cn(look, !isOpen && "line-clamp-1")}>
          <WrittenStill text={text} />
        </span>
        <Icon
          name="down"
          size={16}
          className={cn("text-muted self-start mt-3.5", isOpen && "rotate-180")}
        />
      </button>
    </>
  );
}

/** Keep and Change as one control, so a line has one stop for the keyboard and one place to tap. */
function Toggle({
  label,
  keep,
  isChanged,
  onToggle,
  ref,
}: {
  label: string;
  /** What this card calls Keep. */
  keep: string;
  isChanged: boolean;
  onToggle: () => void;
  ref: (button: HTMLButtonElement | null) => void;
}) {
  const half = "rounded-full px-2.5 py-1 whitespace-nowrap";
  return (
    <button
      type="button"
      ref={ref}
      aria-label={`${label}: ${isChanged ? "change" : keep.toLowerCase()}`}
      onClick={onToggle}
      className={cn(
        "group min-h-tap -my-1.5 flex shrink-0 items-center rounded-full",
        keep.length > LONG_WORD && "max-md:col-start-2 max-md:my-0 max-md:justify-self-start",
      )}
    >
      <span className="border-control text-label group-hover:border-ink flex rounded-full border p-0.5">
        <span className={cn(half, isChanged ? "text-muted" : "bg-soft font-semibold")}>{keep}</span>
        <span className={cn(half, isChanged ? "bg-ink text-page font-semibold" : "text-muted")}>
          Change
        </span>
      </span>
    </button>
  );
}

/** One decision before it is answered, with room for words once it is flipped. */
function Row({
  item,
  keep,
  n,
  words,
  isMissing,
  onChange,
}: {
  item: DecisionItem;
  /** What this card calls Keep. */
  keep: string;
  n: number;
  /** What was typed. Undefined: it is kept. */
  words: string | undefined;
  /** Whether it was tried to send it without words that it needs. */
  isMissing: boolean;
  /** Undefined flips it back. */
  onChange: (words: string | undefined) => void;
}) {
  const { statement, detail, alternative } = item;
  const isChanged = words !== undefined;
  const inWords = useInWords();
  const toggle = useRef<HTMLButtonElement | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const id = useId();
  // What was typed comes back when a line is flipped back and forth.
  const typed = useRef(words ?? "");
  const isFlippedHere = useRef(false);
  useEffect(() => {
    // Only where words are needed. Otherwise a phone would bring up its keyboard for nothing.
    if (isChanged && isFlippedHere.current && !alternative) {
      box.current?.focus({ preventScroll: true });
    }
  }, [isChanged, alternative]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      // Or it would close the drawer beside the chat as well.
      event.stopPropagation();
      onChange(undefined);
      toggle.current?.focus({ preventScroll: true });
    }
  };
  return (
    <li className="border-line grid grid-cols-[1.35rem_minmax(0,1fr)_auto] items-start gap-x-1.5 border-t py-2.5">
      <span aria-hidden="true" className="text-muted">
        {n}
      </span>
      <span className="text-hint min-w-0 pt-px [overflow-wrap:anywhere]">
        <Written text={statement} />
      </span>
      <Toggle
        label={inWords(`${n}. ${statement}`)}
        keep={keep}
        isChanged={isChanged}
        onToggle={() => {
          isFlippedHere.current = true;
          onChange(isChanged ? undefined : typed.current);
        }}
        ref={(button) => void (toggle.current = button)}
      />
      <div className="col-span-2 col-start-2 min-w-0">
        <LookClosely text={statement} />
        {detail && (
          <>
            <Detail text={detail} />
            <LookClosely text={detail} />
          </>
        )}
        {isChanged && (
          <div className="mt-1.5">
            {alternative && (
              <>
                <p id={`${id}-instead`} className="text-hint [overflow-wrap:anywhere]">
                  <span className="text-muted">Instead:</span> <Written text={alternative} />
                </p>
                <LookClosely text={alternative} />
              </>
            )}
            <input
              ref={box}
              type="text"
              maxLength={1000}
              enterKeyHint="done"
              autoComplete="off"
              value={words}
              required={!alternative}
              aria-label={`What instead of ${n}?`}
              aria-describedby={alternative ? `${id}-instead` : undefined}
              aria-invalid={isMissing || undefined}
              data-instead={n}
              placeholder={alternative ? "Or something else?" : "What instead?"}
              onChange={({ target }) => {
                typed.current = target.value;
                onChange(target.value);
              }}
              onKeyDown={onKeyDown}
              className={cn(
                "border-control bg-card text-body rounded-input placeholder:text-muted min-h-tap mt-1 w-full min-w-0 border px-3 py-1.5 placeholder:opacity-100",
                isMissing && "border-ink ring-ink ring-1 ring-inset",
              )}
            />
          </div>
        )}
      </div>
    </li>
  );
}

/** The card before it is answered. An answer taken back, or that failed, is there to go on from. */
function Form({
  decisions,
  before,
}: {
  decisions: Decisions;
  before: PendingDecisions | undefined;
}) {
  const desk = useDesk();
  const { items, if_silent: silent, keep_label: keep } = decisions;
  const [flipped, setFlipped] = useState<Flipped>(before ? flippedFrom(before) : {});
  const [isTried, setIsTried] = useState(false);
  const [said, setSaid] = useState("");
  const form = useRef<HTMLDivElement>(null);
  const id = useId();
  const missing = unsaid(items, flipped);
  const changed = Object.keys(flipped).length;
  const change = (n: number, words: string | undefined) => {
    const { [n]: _, ...others } = flipped;
    setFlipped(words === undefined ? others : { ...others, [n]: words });
  };
  const send = () => {
    if (missing.length > 0) {
      setIsTried(true);
      form.current?.querySelector<HTMLElement>(`[data-instead="${missing[0]}"]`)?.focus();
      return;
    }
    desk.answerDecisions(decisions, confirming(flipped));
  };
  return (
    <div ref={form}>
      <ol className="border-line mt-3 border-b">
        {items.map((item, i) => (
          <Row
            // They never change.
            // oxlint-disable-next-line react/no-array-index-key
            key={i}
            item={item}
            keep={keep}
            n={i + 1}
            words={flipped[i + 1]}
            isMissing={isTried && missing.includes(i + 1)}
            onChange={(words) => {
              change(i + 1, words);
              setSaid(`${i + 1}: ${words === undefined ? keep.toLowerCase() : "change"}`);
            }}
          />
        ))}
      </ol>
      <LookClosely text={keep} />
      {/* A name that changes under the focus is not read by every screen reader. */}
      <p role="status" className="sr-only">
        {said}
      </p>
      {before?.problem && (
        <p role="alert" className="text-hint mt-2">
          <b>This was not answered.</b> {before.problem}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          className={cn("pill bg-ink text-page border-ink", missing.length > 0 && "opacity-50")}
          // It stays within reach, and a tap leads to what is missing.
          aria-disabled={missing.length > 0}
          aria-describedby={missing.length > 0 ? `${id}-missing` : undefined}
          onClick={send}
        >
          {sendWords(items.length, changed, states(decisions))}
        </button>
        {missing.length > 0 && (
          <p id={`${id}-missing`} className="text-hint text-muted">
            Say what you want instead of {numbersWords(missing)}.
          </p>
        )}
      </div>
      <p className="text-hint text-muted mt-3 [overflow-wrap:anywhere] whitespace-pre-wrap">
        {silent ? (
          <Written text={`If you say nothing: ${silent}`} />
        ) : (
          "If you say nothing, this waits."
        )}{" "}
        <span className="inline-block">Confirming approves nothing outside the Desk.</span>
      </p>
      <LookClosely text={silent ?? ""} />
    </div>
  );
}

/** What became of each, in short. */
function Outcome({
  items,
  changed,
  kept,
}: {
  items: DecisionItem[];
  changed: ChangedDecision[];
  /** What a screen reader says of one that is kept. */
  kept: string;
}) {
  return (
    <ol className="text-hint mt-2 grid gap-1.5">
      {items.map(({ statement, alternative }, i) => {
        const change = changed.find(({ n }) => n === i + 1);
        return (
          // They never change.
          // oxlint-disable-next-line react/no-array-index-key
          <li key={i} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2">
            <Icon
              name={change ? "pencil" : "check"}
              size={16}
              className={cn("mt-0.5", !change && "text-done")}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="sr-only">{change ? "Changed" : kept}: </span>
              <span className={cn(change && "text-muted")}>
                {i + 1}. <Written text={statement} />
              </span>
              {change && (
                <span className="block">
                  <span className="text-muted">{change.words ? "You said:" : "Instead:"}</span>{" "}
                  {change.words ? (
                    <CodeWords text={change.words} />
                  ) : (
                    <Written text={alternative ?? ""} />
                  )}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Choices the bot made, to be confirmed at once. Each is kept unless the person flips it, so one tap
 * confirms them all. The answer is given once, and is never an approval.
 */
export function DecisionsCard({
  decisions,
  now,
  line,
}: {
  decisions: Decisions;
  now: number;
  /** How far the answer has come. Nothing once the bot has begun to act on it. */
  line?: Line | null | undefined;
}) {
  const desk = useDesk();
  const pending = useDeskState().decisions[decisions.id];
  const { title, why, blocks, items, answer, withdrawn } = decisions;
  const open = !answer && !withdrawn;
  const inWords = useInWords();
  const all = items.length;
  const named = states(decisions);
  const isOwn = named[0] !== "keep";
  const kept = isOwn ? decisions.keep_label : "Kept";

  const body = () => {
    if (answer) {
      const changed = answer.changed.length;
      return (
        <>
          <Outcome items={items} changed={answer.changed} kept={kept} />
          <p className="text-hint text-muted mt-2">
            You{" "}
            {changed === 0
              ? `confirmed all ${all}${isOwn ? `: ${named[0]}` : ""}`
              : isOwn
                ? `chose: ${split(all, changed, named)}`
                : split(all, changed, ["kept", "changed"]).replace(",", " and")}
            , {moment(answer.at, now)}.
          </p>
          {line && <StageLine line={line} iconFirst className="mt-1" />}
        </>
      );
    }
    if (withdrawn) {
      return (
        <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
          Withdrawn, {moment(withdrawn.at, now)}
          {withdrawn.reason && <CodeWords text={`: ${withdrawn.reason}`} />}
        </p>
      );
    }
    if (pending?.state === "held" || pending?.state === "sending") {
      const changed = pending.changed.map(({ n, words }) => ({ n, words: words ?? null }));
      return (
        <>
          <Outcome items={items} changed={changed} kept={kept} />
          <Held
            words={
              changed.length === 0
                ? `Confirming all ${all}`
                : `Sending: ${split(all, changed.length, named)}`
            }
            meanwhile="Not sent yet."
            sending={pending.state === "sending"}
            onUndo={() => desk.undoDecisions(decisions.id)}
          />
        </>
      );
    }
    return <Form decisions={decisions} before={pending} />;
  };

  return (
    <section
      aria-label={`To confirm: ${inWords(title)}`}
      className={cn(
        "border-line bg-page rounded-input mt-2 border px-4 py-3",
        open && "border-ink",
      )}
    >
      <p className="section-label">{open ? "For you to confirm" : "Decisions"}</p>
      <p className={cn("mt-1 font-semibold [overflow-wrap:anywhere]", withdrawn && "text-muted")}>
        <Written text={title} />
      </p>
      <LookClosely text={title} />
      {open && (
        <>
          <p className="text-hint mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
            <Written text={why} />
          </p>
          <LookClosely text={why} />
          {blocks && (
            <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
              Waiting on this: <Written text={blocks} />
            </p>
          )}
          <LookClosely text={blocks ?? ""} />
        </>
      )}
      {body()}
    </section>
  );
}
