import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";

export const TOKEN_FILE = "bot-token";

type Where = Pick<Config, "dataDir" | "tokenFile">;

const fileOf = ({ dataDir, tokenFile }: Where) => tokenFile ?? join(dataDir, TOKEN_FILE);

/**
 * The bot's local credential, made once. In the data directory only the server's user can read it.
 * A file of its own is for a bot that runs as another user, and its group may read it.
 */
export function botToken(where: Where): string {
  const file = fileOf(where);
  if (!existsSync(file)) {
    writeFileSync(file, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600, flag: "wx" });
  }
  chmodSync(file, where.tokenFile ? 0o640 : 0o600);
  const token = readFileSync(file, "utf8").trim();
  if (token.length < 32) throw new Error(`${file} is damaged. Delete it and start again.`);
  return token;
}

/** The credential as it is now, so removing or changing the file takes effect at once. */
export function currentBotToken(where: Where): string {
  try {
    return readFileSync(fileOf(where), "utf8").trim();
  } catch {
    return "";
  }
}
