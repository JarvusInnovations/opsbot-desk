import type { Attachment, Card } from "@opsbot-desk/server/api";
import { webAddress } from "@/lib/address.ts";
import { cn } from "@/lib/utils.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { Icon } from "./Icon.tsx";
import { WorkCard } from "./WorkCard.tsx";

type Question = Extract<Card, { kind: "question" }>;
type Linked = Extract<Card, { kind: "link" | "pr" }>;

const CARD =
  "border-line bg-page rounded-input mt-2 grid min-h-[3.25rem] grid-cols-[1.25rem_minmax(0,1fr)] items-center gap-x-3 border px-4 py-3";

/** A card that leads somewhere. One whose address cannot be read is shown and leads nowhere. */
function LinkCard({ card }: { card: Linked }) {
  const number = card.kind === "pr" && card.number ? ` #${card.number}` : "";
  const address = webAddress(card.url);
  const inside = (
    <>
      <Icon name={card.kind} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <b className="block font-semibold">
          {card.title}
          {number}
        </b>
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

/** A question with its options. Choosing one writes it in the box; the person sends it. */
function QuestionCard({ card, onChoose }: { card: Question; onChoose: (label: string) => void }) {
  return (
    <div className="border-line bg-page rounded-input mt-2 border px-4 py-3">
      <p className="font-semibold">{card.text}</p>
      <ol className="mt-3 grid gap-2">
        {card.options.map((option, i) => (
          <li key={option.label}>
            <button
              type="button"
              onClick={() => onChoose(option.label)}
              className={cn(
                "min-h-tap border-control bg-card hover:border-ink rounded-input grid w-full grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 border px-3 py-2 text-left",
                i === card.recommended && "border-ink ring-ink ring-1 ring-inset",
              )}
            >
              <span className="text-muted">{i + 1}</span>
              <span>
                <b className="font-semibold">{option.label}</b>
                {i === card.recommended && (
                  <span className="text-label text-muted ml-2 font-semibold">Recommended</span>
                )}
                {option.detail && (
                  <span className="text-hint text-muted block">{option.detail}</span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="text-hint text-muted mt-3">
        Choose one to put it in the box, or write your own.
      </p>
    </div>
  );
}

export function Cards({
  cards,
  files,
  now,
  onChoose,
}: {
  cards: Card[];
  /** The files of the same message, which a card may name. */
  files: Attachment[];
  now: number;
  onChoose: (label: string) => void;
}) {
  return cards.map((card) => {
    switch (card.kind) {
      case "question":
        return <QuestionCard key={card.id} card={card} onChoose={onChoose} />;
      case "approval":
        return <ApprovalCard key={card.id} request={card.request} files={files} now={now} />;
      case "work":
        return <WorkCard key={card.id} work={card.work} />;
      default:
        return <LinkCard key={card.id} card={card} />;
    }
  });
}
