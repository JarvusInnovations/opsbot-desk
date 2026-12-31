import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const TOKEN_FILE = "bot-token";

/** The bot's local credential: made once, in a file only its user can read. */
export function botToken(dataDir: string): string {
  const file = join(dataDir, TOKEN_FILE);
  if (!existsSync(file)) {
    writeFileSync(file, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600, flag: "wx" });
  }
  chmodSync(file, 0o600);
  const token = readFileSync(file, "utf8").trim();
  if (token.length < 32) throw new Error(`${file} is damaged. Delete it and start again.`);
  return token;
}

/** The credential as it is now, so removing or changing the file takes effect at once. */
export function currentBotToken(dataDir: string): string {
  try {
    return readFileSync(join(dataDir, TOKEN_FILE), "utf8").trim();
  } catch {
    return "";
  }
}
