import { appendFile, chmod, mkdir, stat, truncate } from "node:fs/promises";
import { dirname } from "node:path";
import type { RecordName } from "./api.ts";

const LONGEST_WAKE_FILE = 64 * 1024;
const SETTLED_MS = 60 * 60 * 1000;

export interface MessageWakeLine {
  at: string;
  thread: string;
  message: string;
  /** Set when the person answered an approval request. `message` is the one with its card. */
  approval?: string;
  /** The same for an ask. */
  ask?: string;
  /** The same for decisions to confirm. */
  decisions?: string;
  /** The same for a step: the step, and which of the answers to it this is. */
  step?: { id: string; answer: string; number: number };
  /**
   * The same for a nudge: what the bot owes, and which of the nudges of it this is. With `wake` the
   * time came that it waited for, for the so many-th time, and the person did nothing.
   */
  owed?: { id: string; nudge: string; number: number } | { id: string; wake: number };
  /** The same for a Not yet on a card that says all is done. */
  done?: string;
}

/** The person marked a record as done, for the so many-th time. It belongs to no message. */
export interface RecordWakeLine {
  at: string;
  /** `note`: what came is a note on that Done, which the bot had already. */
  record: RecordName & { number: number; note?: true };
}

export type WakeLine = MessageWakeLine | RecordWakeLine;

/**
 * Tells the bot's loop that the person wrote or answered, with one line in its wake file. The line names the
 * message and never quotes it: the loop's check reads the message through the server.
 */
export async function appendWakeLine(
  file: string,
  line: WakeLine,
  /** The bot runs as another user, which reads the file through its group. */
  shared = false,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
  if (shared) await chmod(file, 0o640);
}

/**
 * Empties a wake file that has grown long, once nothing has been added for an hour. Its lines have
 * done their work by then. It is emptied and not shortened, because the loop follows the file by
 * its number of lines and would take the ones left for new.
 */
export async function trimWakeFile(file: string, now = Date.now()): Promise<boolean> {
  const found = await stat(file).catch(() => null);
  if (!found || found.size < LONGEST_WAKE_FILE || now - found.mtimeMs < SETTLED_MS) return false;
  await truncate(file);
  return true;
}
