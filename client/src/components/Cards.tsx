import type { AnswerStage, Attachment, Card } from "@opsbot-desk/server/api";
import { webAddress } from "@/lib/address.ts";
import type { Line } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { AskCard } from "./AskCard.tsx";
import { Icon } from "./Icon.tsx";
import { ReferenceCard } from "./Reference.tsx";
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
        <b className="block font-semibold">{card.title}</b>
        <span className="text-hint text-muted block">
          {card.line ?? address?.hostname ?? "Its address cannot be opened."}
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

export function Cards({
  cards,
  files,
  now,
  lineOf,
}: {
  cards: Card[];
  /** The files of the same message, which a card may name. */
  files: Attachment[];
  now: number;
  /** How far an answer on a card has come. Nothing once the bot has begun to act on it. */
  lineOf?: (answer: { at: string; stage: AnswerStage }) => Line | null;
}) {
  return cards.map((card) => {
    switch (card.kind) {
      case "ask":
        return (
          <AskCard
            key={card.id}
            ask={card.ask}
            now={now}
            line={card.ask.answer && lineOf?.(card.ask.answer)}
          />
        );
      case "reference":
        return <ReferenceCard key={card.id} reference={card.reference} said={card.said} />;
      case "approval":
        return (
          <ApprovalCard
            key={card.id}
            request={card.request}
            files={files}
            now={now}
            line={card.request.answer && lineOf?.(card.request.answer)}
          />
        );
      case "work":
        return <WorkCard key={card.id} work={card.work} />;
      default:
        return <LinkCard key={card.id} card={card} />;
    }
  });
}
