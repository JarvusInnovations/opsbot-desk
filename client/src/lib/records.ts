import type {
  RecordName,
  RecordSheet,
  RecordStands,
  ThreadRecord,
  ToldRecord,
} from "@opsbot-desk/server/api";
import { recordKey } from "@opsbot-desk/server/records";
import { isPlainLine } from "@opsbot-desk/server/plain";
import { createContext } from "react";
import type { DoneNote } from "./desk.ts";

export { recordKey };

/* The bot's own records, such as its tasks, as it last told the Desk of them. */

const HOUR = 60 * 60_000;

/** The record that a key names. Null: it is no key. */
export function recordOf(key: string): RecordName | null {
  const at = key.indexOf(":");
  return at > 0 && at < key.length - 1 ? { sheet: key.slice(0, at), id: key.slice(at + 1) } : null;
}

/** What a sheet is called on the page: Tasks. */
export function sheetName(sheet: string): string {
  const words = sheet.replaceAll(/[-_]+/gu, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What one record of a sheet is called: Task. */
export function recordKind(sheet: string): string {
  return sheetName(sheet)
    .replace(/ies$/u, "y")
    .replace(/(?<=ch|sh|ss|x)es$/u, "")
    .replace(/(?<![sui])s$/u, "");
}

/** What a record that was not marked by anyone leads to, and how it stands, in words. */
export const STANDS: Record<RecordStands, string> = {
  open: "Needs you",
  sent: "Marked done",
  card: "On a card",
  gone: "Not in the list",
};

/** Where a thread of a record is, at the message when there is one. */
export const placeOf = ({ thread, message }: NonNullable<ThreadRecord["link"]>): string =>
  `/chat/${thread}${message ? `?at=${message}` : ""}`;

/** Where a thread is started from a record. No id of a chat looks like this. */
export const START = "/chat/start";
export const startPath = (record: RecordName): string =>
  `${START}?record=${encodeURIComponent(recordKey(record))}`;

/** The box its first message is written in, and the record that a box is about. */
const BOX = "start ";
export const startBox = (record: RecordName): string => BOX + recordKey(record);
export const recordOfBox = (box: string): RecordName | null =>
  box.startsWith(BOX) ? recordOf(box.slice(BOX.length)) : null;

/** What the page proposes to say first. */
export const firstWords = ({ title }: Pick<ToldRecord, "title">): string => `About: ${title}`;

/** The records that the open chat knows, by key, and which chat that is. */
export const RecordsContext = createContext<{
  thread: string | null;
  records: ReadonlyMap<string, ThreadRecord>;
}>({ thread: null, records: new Map() });

/** How old what the bot told is, once that is more than an hour. */
export function asOf(told: string, now: number): string | null {
  const hours = (now - Date.parse(told)) / HOUR;
  if (hours <= 1) {
    return null;
  }
  return `as of ${hours < 48 ? `${Math.floor(hours)} h` : `${Math.floor(hours / 24)} d`} ago`;
}

/** A note as one line, as it is sent. */
export const noteFrom = (words: string): string => words.replaceAll(/\s+/gu, " ").trim();

/** What is wrong with such a note. Null: nothing. */
export const noteProblem = (note: string): string | null =>
  note === "" || isPlainLine(note)
    ? null
    : "Something in this cannot be seen, or is a joined emoji. Take it out and save again.";

/**
 * What the bot told, and the rows a note is being written on. The bot can close a record meanwhile, and
 * its row stays until the note is sent or given up.
 */
export function withNotes(
  told: RecordSheet[],
  before: RecordSheet[],
  notes: Record<string, DoneNote>,
): RecordSheet[] {
  const sheets = [...told];
  for (const sheet of before) {
    const at = sheets.findIndex((other) => other.sheet === sheet.sheet);
    const now = sheets[at]?.records ?? [];
    const kept = sheet.records.filter(
      (record) => notes[recordKey(record)]?.done && !now.some(({ id }) => id === record.id),
    );
    if (kept.length > 0) {
      const next = { ...(sheets[at] ?? sheet), records: [...now, ...kept] };
      sheets.splice(at < 0 ? sheets.length : at, 1, next);
    }
  }
  return sheets;
}

/** How many of them need the person. One that was marked as done is with the bot. */
export const recordsCount = (sheets: RecordSheet[]): number =>
  sheets.flatMap(({ records }) => records).filter(({ sent }) => !sent).length;

/**
 * The first so many of them, as they stand in their sheets. A sheet with none of those is left out,
 * unless it has something to say.
 */
export function firstRecords(sheets: RecordSheet[], most: number): RecordSheet[] {
  let room = most;
  return sheets.flatMap((sheet) => {
    const records = sheet.records.slice(0, Math.max(0, room));
    room -= records.length;
    return records.length || sheet.says ? [{ ...sheet, records }] : [];
  });
}

/** What the person did that is not saved with the bot yet, or cannot be. */
export const notSaved = (sheets: RecordSheet[]): string[] =>
  sheets.flatMap(({ told_at, says }) => (told_at !== null && says ? [says] : []));

/** The sheets that a card belongs to and that the bot never told of. */
export const untold = (sheets: RecordSheet[]): string[] =>
  sheets.flatMap(({ sheet, told_at, says }) =>
    told_at === null && !says ? [sheetName(sheet)] : [],
  );
