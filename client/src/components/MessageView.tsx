import type { Message, Presence } from "@opsbot-desk/server/api";
import { memo } from "react";
import { when } from "@/lib/format.ts";
import { stageLine } from "@/lib/stage.ts";
import { cn } from "@/lib/utils.ts";
import { Cards } from "./Cards.tsx";
import { FileCards, PageCard, SentFiles } from "./Files.tsx";
import { MessageText } from "./Markdown.tsx";
import { RunView } from "./RunView.tsx";
import { StateIcon } from "./StateIcon.tsx";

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
  onChoose: (label: string) => void;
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
  onChoose,
}: Props) {
  const time = (
    <time dateTime={message.created_at} title={new Date(message.created_at).toLocaleString()}>
      {when(message.created_at, now)}
    </time>
  );
  const mark = found && "outline-control outline-2 outline-offset-4";

  if (message.author === "person") {
    const stage = answered || message.replaced_by ? null : stageLine(message, presence, bot, now);
    return (
      <>
        <li id={`m-${message.id}`} className="grid max-w-[86%] justify-items-end justify-self-end">
          <div
            className={cn(
              "bg-soft rounded-card [--surface:var(--color-soft)] max-w-full min-w-0 rounded-br-tight px-4 py-3",
              message.replaced_by && "opacity-70",
              mark,
            )}
          >
            <span className="sr-only">You: </span>
            <SentFiles files={message.files} />
            {message.text && <MessageText text={message.text} />}
            <span className="text-hint text-muted mt-1 block text-right">
              {message.replaced_by ? "Resent below" : time}
            </span>
          </div>
          {stage && (
            <p
              role="status"
              aria-live="polite"
              className="text-label text-muted mt-1 flex items-end gap-1.5 px-1 text-right"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{stage.words}</span>
              {/* At the edge, so it stays in one place while the words change. */}
              <StateIcon state={stage.state} />
            </p>
          )}
        </li>
        {/* Across the column and not under the bubble: a card on it is the bot's. */}
        {message.cards.length > 0 && (
          <li className="-mt-2 min-w-0">
            <Cards cards={message.cards} files={message.files} now={now} onChoose={onChoose} />
          </li>
        )}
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
    <li id={`m-${message.id}`} className={cn("rounded-card min-w-0", resent && "opacity-70", mark)}>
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
      <Cards cards={message.cards} files={message.files} now={now} onChoose={onChoose} />
    </li>
  );
});
