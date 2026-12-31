import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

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
