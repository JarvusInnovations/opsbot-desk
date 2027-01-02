import type { AnswerStage, Attachment, Card } from "@opsbot-desk/server/api";
import { useContext } from "react";
import { webAddress } from "@/lib/address.ts";
import { LitContext } from "@/lib/lit.ts";
import type { Line } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { AskCard } from "./AskCard.tsx";
import { CodeWords } from "./Code.tsx";
import { DecisionsCard } from "./DecisionsCard.tsx";
import { DoneCard } from "./DoneCard.tsx";
import { Icon } from "./Icon.tsx";
import { OwedCard } from "./OwedCard.tsx";
import { ReferenceCard } from "./Reference.tsx";
import { StartedCard } from "./Started.tsx";
import { StepCard } from "./StepCard.tsx";
import { WorkCard } from "./WorkCard.tsx";

type Linked = Extract<Card, { kind: "link" }>;

const CARD =
  "border-line bg-page rounded-input mt-2 grid min-h-[3.25rem] grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 border px-4 py-3";

/** A card that leads somewhere. One whose address cannot be read is shown and leads nowhere. */
function LinkCard({ card }: { card: Linked }) {
  const address = webAddress(card.url);
  const inside = (
    <>
      <Icon name={card.kind} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <b className="block font-semibold">
          <CodeWords text={card.title} still />
        </b>
        <span className="text-hint text-muted block">
          <CodeWords
            text={card.line ?? address?.hostname ?? "Its address cannot be opened."}
            still
          />
        </span>
      </span>
    </>
  );
  return address ? (
    <a
      href={address.href}
      target="_blank"
      rel="noreferrer"
      className={cn(CARD, "hover:border-ink")}
    >
      {inside}
    </a>
  ) : (
    <div className={CARD}>{inside}</div>
  );
}

interface Around {
  /** The files of the same message, which a card may name. */
  files: Attachment[];
  now: number;
  /** How far an answer on a card has come. Nothing once the bot has begun to act on it. */
  lineOf?: (answer: { at: string; stage: AnswerStage }) => Line | null;
}

function CardByKind({ card, files, now, lineOf }: Around & { card: Card }) {
  switch (card.kind) {
    case "ask":
      return (
        <AskCard ask={card.ask} now={now} line={card.ask.answer && lineOf?.(card.ask.answer)} />
      );
    case "decisions": {
      const { answer } = card.decisions;
      return (
        <DecisionsCard decisions={card.decisions} now={now} line={answer && lineOf?.(answer)} />
      );
    }
    case "step": {
      const last = card.step.answers.at(-1);
      return <StepCard step={card.step} now={now} line={last && lineOf?.(last)} />;
    }
    case "owed":
      return (
        <OwedCard
          owed={card.owed}
          now={now}
          line={card.owed.nudged && lineOf?.(card.owed.nudged)}
        />
      );
    case "done": {
      const { answer } = card.done;
      return <DoneCard done={card.done} now={now} line={answer && lineOf?.(answer)} />;
    }
    case "reference":
      return <ReferenceCard reference={card.reference} said={card.said} />;
    case "approval":
      return (
        <ApprovalCard
          request={card.request}
          files={files}
          now={now}
          line={card.request.answer && lineOf?.(card.request.answer)}
        />
      );
    case "work":
      return <WorkCard work={card.work} />;
    case "started":
      return <StartedCard thread={card.thread} />;
    default:
      return <LinkCard card={card} />;
  }
}

/** Each card has a place of its own, which the drawer of open items leads to. */
export function Cards({ cards, ...around }: Around & { cards: Card[] }) {
  const lit = useContext(LitContext);
  return cards.map((card) => (
    <div
      key={card.id}
      id={`c-${card.id}`}
      tabIndex={-1}
      className={cn(
        "rounded-input",
        card.id === lit && "outline-ink motion-safe:animate-lit outline-3 outline-offset-2",
      )}
    >
      <CardByKind card={card} {...around} />
    </div>
  ));
}
