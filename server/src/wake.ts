import { appendFile, mkdir, stat, truncate } from "node:fs/promises";
import { dirname } from "node:path";

const LONGEST_WAKE_FILE = 64 * 1024;
const SETTLED_MS = 60 * 60 * 1000;

export interface WakeLine {
  at: string;
  thread: string;
  message: string;
}

/**
 * Tells the bot's loop that the person wrote, with one line in its wake file. The line names the
 * message and never quotes it: the loop's check reads the message through the server.
 */
export async function appendWakeLine(file: string, line: WakeLine): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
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
