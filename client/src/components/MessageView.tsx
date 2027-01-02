import type { Message, Presence } from "@opsbot-desk/server/api";
import { memo } from "react";
import { when } from "@/lib/format.ts";
import { stageLine } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { Cards } from "./Cards.tsx";
import { FileCards, PageCard, SentFiles } from "./Files.tsx";
import { MessageText } from "./Markdown.tsx";
import { FromPad } from "./FromPad.tsx";
import { RecordChip } from "./RecordChip.tsx";
import { RunView } from "./RunView.tsx";
import { StageLine } from "./StageLine.tsx";
import { WithChats } from "./ThreadChip.tsx";

interface Props {
  message: Message;
  /** On a stopped answer: the first message it was for that the person has not sent again. */
  fixable: Message | null;
  /** On an answer: whether the person sent all it was for again. */
  resent: boolean;
  /** On the person's message: whether the bot has begun to answer it. */
  answered: boolean;
  /** What the bot is doing. Null as well where it makes no difference. */
  presence: Presence | null;
  bot: string;
  now: number;
  /** Marks the message a search led to. */
  found: boolean;
  /** Marks for a moment the one that a record led to. */
  lit: boolean;
}

/** What the Desk itself said after a message: quiet, in the middle, and nobody's. */
function DeskLines({ lines, now }: { lines: Message["lines"]; now: number }) {
  return lines?.map(({ at, text }) => (
    <li
      key={at}
      className="text-hint text-muted max-w-full justify-self-center px-4 text-center [overflow-wrap:anywhere]"
    >
      <WithChats text={text} /> · <time dateTime={at}>{when(at, now)}</time>
    </li>
  ));
}

export const MessageView = memo(function MessageView({
  message,
  fixable,
  resent,
  answered,
  presence,
  bot,
  now,
  found,
  lit,
}: Props) {
  const time = (
    <time dateTime={message.created_at} title={new Date(message.created_at).toLocaleString()}>
      {when(message.created_at, now)}
    </time>
  );
  const mark = lit
    ? "outline-ink motion-safe:animate-lit outline-3 outline-offset-4"
    : found && "outline-control outline-2 outline-offset-4";

  if (message.author === "person") {
    const stage = answered || message.replaced_by ? null : stageLine(message, presence, bot, now);
    return (
      <>
        <li
          id={`m-${message.id}`}
          tabIndex={-1}
          data-lit={lit || undefined}
          className="rounded-card grid max-w-[86%] justify-items-end justify-self-end"
        >
          <div
            className={cn(
              "bg-soft rounded-card [--surface:var(--color-soft)] max-w-full min-w-0 rounded-br-tight px-4 py-3",
              message.replaced_by && "opacity-70",
              mark,
            )}
          >
            <span className="sr-only">You: </span>
            <SentFiles files={message.files} />
            {message.pad && <FromPad pad={message.pad} />}
            {message.text && <MessageText text={message.text} />}
            {message.record && (
              <p className="mt-1">
                <RecordChip record={message.record} title={message.record.title} />
              </p>
            )}
            <span className="text-hint text-muted mt-1 block text-right">
              {message.replaced_by ? "Resent below" : time}
            </span>
          </div>
          {stage && <StageLine line={stage} className="mt-1 px-1 text-right" />}
        </li>
        {/* Across the column and not under the bubble: a card on it is the bot's. */}
        {message.cards.length > 0 && (
          <li className="-mt-2 min-w-0">
            <Cards cards={message.cards} files={message.files} now={now} />
          </li>
        )}
        <DeskLines lines={message.lines} now={now} />
      </>
    );
  }

  /** What an approval card shows itself. */
  const shownOnCard = new Set(
    message.cards.flatMap((card) =>
      card.kind === "approval"
        ? card.request.actions.flatMap(({ show }) => (show && "file" in show ? [show.file] : []))
        : [],
    ),
  );
  return (
    <>
      <li
        id={`m-${message.id}`}
        tabIndex={-1}
        data-lit={lit || undefined}
        className={cn("rounded-card min-w-0", resent && "opacity-70", mark)}
      >
        <span className="text-hint text-muted block">
          <b className="text-ink">{bot}</b> · {time}
        </span>
        <RunView message={message} bot={bot} fixable={fixable} />
        {message.text && (
          <div className="mt-1">
            <MessageText text={message.text} />
          </div>
        )}
        <FileCards files={message.files.filter((file) => !shownOnCard.has(file.id))} />
        {message.page && <PageCard page={message.page} />}
        <Cards
          cards={message.cards}
          files={message.files}
          now={now}
          lineOf={({ at, stage }) => stageLine({ stage, created_at: at }, presence, bot, now)}
        />
      </li>
      <DeskLines lines={message.lines} now={now} />
    </>
  );
});
