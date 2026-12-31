import type { Message } from "@opsbot-desk/server/api";
import { memo } from "react";
import { when } from "@/lib/format.ts";
import { cn } from "@/lib/utils.ts";
import { Cards } from "./Cards.tsx";
import { FileCards, SentFiles } from "./Files.tsx";
import { RichText } from "./RichText.tsx";
import { RunView } from "./RunView.tsx";

interface Props {
  message: Message;
  /** The person's message this one answers, when it is on the page. */
  asked: Message | null;
  bot: string;
  now: number;
  /** Marks the message a search led to. */
  found: boolean;
  onChoose: (label: string) => void;
}

export const MessageView = memo(function MessageView({
  message,
  asked,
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
    return (
      <li
        id={`m-${message.id}`}
        className={cn(
          "bg-soft rounded-card max-w-[86%] justify-self-end rounded-br-tight px-4 py-3",
          message.replaced_by && "opacity-70",
          mark,
        )}
      >
        <span className="sr-only">You: </span>
        <SentFiles files={message.files} />
        {message.text && <RichText text={message.text} />}
        <span className="text-hint text-muted mt-1 block text-right">
          {message.replaced_by ? "Resent below" : time}
        </span>
      </li>
    );
  }

  const resent = asked?.replaced_by != null;
  return (
    <li id={`m-${message.id}`} className={cn("rounded-card min-w-0", resent && "opacity-70", mark)}>
      <span className="text-hint text-muted block">
        <b className="text-ink">{bot}</b> · {time}
      </span>
      <RunView message={message} bot={bot} fixable={asked && !resent ? asked : null} />
      {message.text && (
        <div className="mt-1">
          <RichText text={message.text} />
        </div>
      )}
      <FileCards files={message.files} />
      <Cards cards={message.cards} onChoose={onChoose} />
    </li>
  );
});
