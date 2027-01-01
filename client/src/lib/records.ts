import type { RecordName, RecordSheet } from "@opsbot-desk/server/api";

/* The bot's own records, such as its tasks, as it last told the Desk of them. */

const HOUR = 60 * 60_000;

/** One record among all sheets. */
export const recordKey = ({ sheet, id }: RecordName): string => `${sheet}:${id}`;

/** What a sheet is called on the page: Tasks. */
export function sheetName(sheet: string): string {
  const words = sheet.replaceAll(/[-_]+/gu, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** How old what the bot told is, once that is more than an hour. */
export function asOf(told: string, now: number): string | null {
  const hours = (now - Date.parse(told)) / HOUR;
  if (hours <= 1) {
    return null;
  }
  return `as of ${hours < 48 ? `${Math.floor(hours)} h` : `${Math.floor(hours / 24)} d`} ago`;
}

/** How many of them need the person. One that was marked as done is with the bot. */
export const recordsCount = (sheets: RecordSheet[]): number =>
  sheets.flatMap(({ records }) => records).filter(({ sent }) => !sent).length;

/** The first so many of them, as they stand in their sheets. A sheet with none of those is left out. */
export function firstRecords(sheets: RecordSheet[], most: number): RecordSheet[] {
  let room = most;
  return sheets.flatMap((sheet) => {
    const records = sheet.records.slice(0, Math.max(0, room));
    room -= records.length;
    return records.length ? [{ ...sheet, records }] : [];
  });
}

/** The sheets that a card belongs to and that the bot never told of. */
export const untold = (sheets: RecordSheet[]): string[] =>
  sheets.flatMap(({ sheet, told_at }) => (told_at === null ? [sheetName(sheet)] : []));
