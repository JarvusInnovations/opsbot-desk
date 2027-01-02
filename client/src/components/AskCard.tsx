import type { Ask } from "@opsbot-desk/server/api";
import { type ReactNode, useId, useState } from "react";
import { answerWords } from "@/lib/ask.ts";
import type { PendingAsk } from "@/lib/desk.ts";
import { useDesk, useDeskState } from "@/lib/desk-context.ts";
import { count, moment } from "@/lib/format.ts";
import { titleLook } from "@/lib/front.ts";
import type { Line } from "@/lib/stage.ts";
import { useInWords } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { Held } from "./ApprovalCard.tsx";
import { CodeWords, Written, WrittenStill } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { StageLine } from "./StageLine.tsx";

const OPTION =
  "min-h-tap border-control bg-card hover:border-ink rounded-input grid w-full cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 border px-3 py-2 text-left";

function OptionWords({
  ask,
  number,
  advised = false,
}: {
  ask: Ask;
  number: number;
  /** Whether to say that the bot recommends it. */
  advised?: boolean;
}) {
  const option = ask.options[number - 1];
  // They stand in a control, which can hold no link and no button.
  return (
    <span className="min-w-0 [overflow-wrap:anywhere]">
      <b className="font-semibold">
        <WrittenStill text={option?.label ?? ""} />
      </b>
      {advised && <span className="text-label text-muted ml-2 font-semibold">Recommended</span>}
      {option?.leads && (
        <span className="text-hint text-muted block">
          <WrittenStill text={option.leads} />
        </span>
      )}
    </span>
  );
}

/** The card before it is answered. An answer taken back, or that failed, is there to go on from. */
function Form({ ask, before }: { ask: Ask; before: PendingAsk | undefined }) {
  const desk = useDesk();
  const { options, multi, allow_none: allowNone, recommended } = ask;
  const id = useId();
  const [chosen, setChosen] = useState<number[]>(before?.chosen ?? []);
  const [words, setWords] = useState(before?.words ?? "");
  const [writing, setWriting] = useState(options.length === 0 || Boolean(before?.words));
  const said = words.trim();
  const send = (numbers: number[]) =>
    desk.answerAsk(ask, { chosen: numbers, ...(said ? { words: said } : {}) });
  const isNone = multi && allowNone && chosen.length === 0 && !said;
  /** Why it cannot be sent yet. */
  const missing =
    said || isNone || (multi && chosen.length > 0)
      ? null
      : multi
        ? `Tick at least one${writing ? ", or write something" : ", or use your own words"}.`
        : "Write something first.";
  const numbers = options.map((_, i) => i + 1);

  return (
    <>
      {options.length > 0 && (
        <ol className="mt-3 grid gap-2">
          {numbers.map((number) => {
            const look = cn(
              OPTION,
              number === recommended && "border-ink ring-ink ring-1 ring-inset",
            );
            return (
              <li key={number}>
                {multi ? (
                  <label className={look}>
                    <input
                      type="checkbox"
                      className="accent-ink mt-0.5 size-5"
                      checked={chosen.includes(number)}
                      onChange={({ target }) =>
                        setChosen(
                          target.checked
                            ? [...chosen, number].toSorted((a, b) => a - b)
                            : chosen.filter((other) => other !== number),
                        )
                      }
                    />
                    <OptionWords ask={ask} number={number} advised={number === recommended} />
                  </label>
                ) : (
                  <button type="button" className={look} onClick={() => send([number])}>
                    <span className="text-muted">{number}</span>
                    <OptionWords ask={ask} number={number} advised={number === recommended} />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {writing ? (
        <label className="text-hint mt-3 grid gap-1">
          {options.length > 0 ? "Your own words, alone or with what you choose" : "Your answer"}
          <textarea
            rows={2}
            maxLength={2000}
            value={words}
            onChange={({ target }) => setWords(target.value)}
            className="border-control bg-card text-body rounded-input w-full border px-3 py-2"
          />
        </label>
      ) : (
        <button type="button" className="quiet -ml-3" onClick={() => setWriting(true)}>
          Use your own words
        </button>
      )}
      <NotAnswered problem={before?.problem} />
      {(multi || writing) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            className="pill bg-ink text-page border-ink"
            disabled={missing !== null}
            aria-describedby={missing ? `${id}-missing` : undefined}
            onClick={() => send(multi ? chosen : [])}
          >
            {multi && chosen.length > 0
              ? `Answer with ${chosen.length}${said ? " and your words" : ""}`
              : isNone
                ? "Answer: none of these"
                : multi && !writing
                  ? "Answer"
                  : "Answer in your words"}
          </button>
          {missing && (
            <p id={`${id}-missing`} className="text-hint text-muted">
              {missing}
            </p>
          )}
        </div>
      )}
      <Silence ask={ask} />
    </>
  );
}

/** What is so if nothing is said, and that no answer is a yes to anything. */
function Silence({ ask }: { ask: Ask }) {
  return (
    <p className="text-hint text-muted mt-3 [overflow-wrap:anywhere]">
      {ask.if_silent ? (
        <Written text={`If you say nothing: ${ask.if_silent}`} />
      ) : (
        "If you say nothing, this waits."
      )}{" "}
      <span className="inline-block">An answer approves nothing.</span>
    </p>
  );
}

function NotAnswered({ problem }: { problem: string | null | undefined }) {
  return (
    problem && (
      <p role="alert" className="text-hint mt-2">
        <b>This was not answered.</b> {problem}
      </p>
    )
  );
}

/** In the place of the form on the front page: what the recommended option leads to, and the one action. */
function FrontForm({
  ask,
  before,
  action,
}: {
  ask: Ask;
  before: PendingAsk | undefined;
  action: ReactNode;
}) {
  const { options, recommended, multi } = ask;
  const advised = multi || recommended === null ? undefined : options[recommended - 1];
  const others = options.length - (advised ? 1 : 0);
  return (
    <>
      {advised && (
        <p className="mt-4 [overflow-wrap:anywhere]">
          <span className="section-label block">Recommended</span>
          <Written text={advised.label} />
          {advised.leads && (
            <span className="text-hint text-muted block">
              <Written text={advised.leads} />
            </span>
          )}
        </p>
      )}
      <NotAnswered problem={before?.problem} />
      <div className="mt-4">{action}</div>
      {others > 0 && (
        <p className="text-hint text-muted mt-3">
          {advised
            ? `Its card has ${count(others, "other option")}, and room for your own words.`
            : `Its card has ${count(others, "option")} to choose from.`}
        </p>
      )}
      <Silence ask={ask} />
    </>
  );
}

/** What was chosen and said. */
function Given({
  ask,
  chosen,
  words,
}: {
  ask: Ask;
  chosen: number[];
  words: string | null | undefined;
}) {
  return (
    <>
      {chosen.length > 0 && (
        <ol className="mt-2 grid gap-2">
          {chosen.map((number) => (
            <li key={number} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3">
              <Icon name="check" className="text-done mt-0.5" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="sr-only">Chosen: </span>
                {number}. <OptionWords ask={ask} number={number} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {chosen.length === 0 && !words && <p className="mt-2 font-semibold">None of these</p>}
      {words && (
        <p className="mt-2 [overflow-wrap:anywhere] whitespace-pre-wrap">
          <span className="text-muted">You said:</span> <CodeWords text={words} />
        </p>
      )}
    </>
  );
}

/** A question of the bot's. The answer is given here, once, and is never an approval. */
export function AskCard({
  ask,
  now,
  line,
  front,
}: {
  ask: Ask;
  now: number;
  /** How far the answer has come. Nothing once the bot has begun to act on it. */
  line?: Line | null | undefined;
  /** As the current item of the front page: the one action there, in the place of the form. */
  front?: ReactNode;
}) {
  const desk = useDesk();
  const inWords = useInWords();
  const pending = useDeskState().asks[ask.id];
  const { answer, withdrawn } = ask;
  const open = !answer && !withdrawn;

  const body = () => {
    if (answer) {
      return (
        <>
          {!answer.in_message && <Given ask={ask} chosen={answer.chosen} words={answer.words} />}
          <p className="text-hint text-muted mt-2">
            {answer.in_message ? "Answered in the thread" : "Answered"}, {moment(answer.at, now)}.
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
      return (
        <>
          {!front && <Given ask={ask} chosen={pending.chosen} words={pending.words} />}
          <Held
            words={inWords(`Answering with ${answerWords(ask, pending)}`)}
            meanwhile="Not sent yet."
            sending={pending.state === "sending"}
            onUndo={() => desk.undoAsk(ask.id)}
          />
        </>
      );
    }
    return front ? (
      <FrontForm ask={ask} before={pending} action={front} />
    ) : (
      <Form ask={ask} before={pending} />
    );
  };

  const Title = front ? "h2" : "p";
  return (
    <section
      aria-label={`Question: ${inWords(ask.text)}`}
      className={cn(
        !front && "border-line bg-page rounded-input mt-2 border px-4 py-3",
        !front && open && "border-ink",
      )}
    >
      {!front && <p className="section-label">{open ? "A question for you" : "Question"}</p>}
      <Title
        className={
          front
            ? cn(titleLook(ask.text), "whitespace-pre-wrap")
            : cn(
                "mt-1 font-semibold [overflow-wrap:anywhere] whitespace-pre-wrap",
                withdrawn && "text-muted",
              )
        }
      >
        <Written text={ask.text} />
      </Title>
      {open && ask.why && (
        <p className="mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
          <Written text={ask.why} />
        </p>
      )}
      {open && ask.blocks && (
        <p className="text-hint text-muted mt-1 [overflow-wrap:anywhere]">
          Waiting on this: <Written text={ask.blocks} />
        </p>
      )}
      {body()}
    </section>
  );
}
