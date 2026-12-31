import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** How a request proves who it is from. Exactly one is chosen at boot. */
export type AuthMode =
  | { kind: "proxy"; identityHeader: string; nameHeader: string; allowed: string }
  | { kind: "dev" };

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  clientDir: string;
  /** What the person sees the app called. */
  name: string;
  /** What the person sees the bot called. */
  botName: string;
  auth: AuthMode;
  /** Where a line goes when the person writes. Null: the loop finds it at its next check. */
  wakeFile: string | null;
  maxAttachmentBytes: number;
  /** Local time of the nightly work, as minutes after midnight. */
  nightlyAt: number;
  backupDir: string | null;
  backupKeep: number;
  /** Who a push service may contact about this sender: a mailto: or https: address. */
  pushContact: string;
  logLevel: string;
}

type Env = Record<string, string | undefined>;

const TRUE = new Set(["1", "true", "yes"]);
const FALSE = new Set(["", "0", "false", "no"]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const LOG_LEVELS = new Set(["fatal", "error", "warn", "info", "debug", "trace", "silent"]);
const HEADER_NAME = /^[a-z0-9-]+$/;

function text(env: Env, name: string, fallback: string): string {
  const value = env[name]?.trim();
  return value ? value : fallback;
}

function bool(env: Env, name: string): boolean {
  const value = (env[name] ?? "").trim().toLowerCase();
  if (TRUE.has(value)) return true;
  if (FALSE.has(value)) return false;
  throw new Error(`${name} must be 1/true/yes or 0/false/no (got "${env[name]}")`);
}

function int(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = text(env, name, String(fallback));
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(value >= min && value <= max)) {
    throw new Error(`${name} must be a whole number from ${min} to ${max} (got "${raw}")`);
  }
  return value;
}

function path(value: string): string {
  return resolve(value.startsWith("~/") ? join(homedir(), value.slice(2)) : value);
}

function header(env: Env, name: string, fallback: string): string {
  const value = text(env, name, fallback).toLowerCase();
  if (!HEADER_NAME.test(value)) throw new Error(`${name} is not a header name (got "${value}")`);
  return value;
}

function resolveAuth(env: Env): AuthMode {
  const allowed = text(env, "DESK_ALLOWED_IDENTITY", "");
  if (bool(env, "DESK_DEV")) {
    if (allowed) {
      throw new Error(
        "DESK_DEV and DESK_ALLOWED_IDENTITY are both set. Choose one: DESK_DEV lets every local request in as the person, DESK_ALLOWED_IDENTITY names the one person the proxy may let in.",
      );
    }
    if (env.OPSBOT_HOOK) {
      throw new Error(
        "DESK_DEV is set inside a unit the kit runs (OPSBOT_HOOK is present). It turns sign-in off and is for a development machine only. Unset it and set DESK_ALLOWED_IDENTITY.",
      );
    }
    return { kind: "dev" };
  }
  if (!allowed) {
    throw new Error(
      "DESK_ALLOWED_IDENTITY is not set. Set it to the identity your private network proxy sends for the one person this Desk is for, or set DESK_DEV=1 on a development machine.",
    );
  }
  return {
    kind: "proxy",
    identityHeader: header(env, "DESK_IDENTITY_HEADER", "tailscale-user-login"),
    nameHeader: header(env, "DESK_IDENTITY_NAME_HEADER", "tailscale-user-name"),
    allowed: allowed.toLowerCase(),
  };
}

/** Reads and checks every setting once, at boot. A wrong value stops the server with the fix. */
export function resolveConfig(env: Env): Config {
  const host = text(env, "DESK_HOST", "127.0.0.1");
  if (!LOOPBACK.has(host)) {
    throw new Error(
      `DESK_HOST must be a loopback address (got "${host}"). The server trusts the proxy's identity headers, so nothing but the proxy on this host may reach it.`,
    );
  }
  const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text(env, "DESK_NIGHTLY_AT", "03:30"));
  if (!clock) throw new Error(`DESK_NIGHTLY_AT must be HH:MM (got "${env.DESK_NIGHTLY_AT}")`);
  const pushContact = text(
    env,
    "DESK_PUSH_CONTACT",
    "https://github.com/JarvusInnovations/opsbot-desk",
  );
  if (!/^(mailto:|https:\/\/)/.test(pushContact)) {
    throw new Error(`DESK_PUSH_CONTACT must start with mailto: or https:// (got "${pushContact}")`);
  }
  const logLevel = text(env, "DESK_LOG_LEVEL", "info");
  if (!LOG_LEVELS.has(logLevel)) {
    throw new Error(
      `DESK_LOG_LEVEL must be one of ${[...LOG_LEVELS].join(", ")} (got "${logLevel}")`,
    );
  }
  const wakeFile = text(env, "DESK_WAKE_FILE", "");
  const backupDir = text(env, "DESK_BACKUP_DIR", "");
  return {
    host,
    port: int(env, "DESK_PORT", 4380, 0, 65535),
    dataDir: path(text(env, "DESK_DATA_DIR", "~/.local/share/opsbot-desk")),
    clientDir: path(
      text(env, "DESK_CLIENT_DIR", join(import.meta.dir, "..", "..", "client", "dist")),
    ),
    name: text(env, "DESK_NAME", "Desk"),
    botName: text(env, "DESK_BOT_NAME", "Assistant"),
    auth: resolveAuth(env),
    wakeFile: wakeFile ? path(wakeFile) : null,
    maxAttachmentBytes: int(env, "DESK_MAX_ATTACHMENT_MB", 25, 1, 500) * 1024 * 1024,
    nightlyAt: Number(clock[1]) * 60 + Number(clock[2]),
    backupDir: backupDir ? path(backupDir) : null,
    backupKeep: int(env, "DESK_BACKUP_KEEP", 14, 1, 365),
    pushContact,
    logLevel,
  };
}
