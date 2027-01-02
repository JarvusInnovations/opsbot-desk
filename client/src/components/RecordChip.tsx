import type { RecordName } from "@opsbot-desk/server/api";
import { recordsIn } from "@opsbot-desk/server/records";
import { useContext } from "react";
import { Link } from "react-router";
import { RecordsContext, STANDS, placeOf, recordKey, recordKind } from "@/lib/records.ts";
import { cn } from "@/lib/utils.ts";
import { CodeWords } from "./Code.tsx";
import { Icon } from "./Icon.tsx";

/**
 * A record of the bot's among words: what it is called and how it stands now. Where it belongs to
 * another thread it leads there.
 */
export function RecordChip({
  record,
  title: was,
  className,
}: {
  record: RecordName;
  /** What it was called, for when nothing newer is known. */
  title?: string;
  className?: string;
}) {
  const { thread, records } = useContext(RecordsContext);
  const known = records.get(recordKey(record));
  const title = known?.title ?? was ?? recordKey(record);
  const stands = known && STANDS[known.stands];
  const inside = (
    <>
      <Icon name={known && known.stands !== "open" ? "sent" : "task"} size={14} />
      <span className="sr-only">{recordKind(record.sheet)}: </span>
      <span className="min-w-0 truncate font-semibold">
        <CodeWords text={title} still />
      </span>
      {stands && <span className="text-muted shrink-0">· {stands}</span>}
    </>
  );
  const look = cn(
    "border-control bg-card text-label inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 align-middle",
    className,
  );
  return known?.link && known.link.thread !== thread ? (
    <Link
      to={placeOf(known.link)}
      title={title}
      className={cn(look, "hover:border-ink relative after:absolute after:-inset-2")}
    >
      {inside}
    </Link>
  ) : (
    <span title={title} className={look}>
      {inside}
    </span>
  );
}

/** Words in which each record that the chat knows is shown as what it is. */
export function Named({ text }: { text: string }) {
  const { records } = useContext(RecordsContext);
  const found = records.size ? recordsIn(text, (record) => records.has(recordKey(record))) : [];
  const ends = found.map(({ index, length }) => index + length);
  return [
    ...found.map(({ index, sheet, id }, i) => (
      <span key={index}>
        {text.slice(ends[i - 1] ?? 0, index)}
        <RecordChip record={{ sheet, id }} />
      </span>
    )),
    text.slice(ends.at(-1) ?? 0),
  ];
}
