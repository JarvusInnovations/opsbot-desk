// What `install` prints for a Desk that runs as a user of its own, for approvals in separate mode. It is for
// the person to read and to run as root: the bot must not be able to set its own boundary.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

/** Fixed, so that nothing the bot can change says where the Desk is. */
export const PLACES = {
  person: "/run/opsbot-desk/person.sock",
  bot: "/var/lib/opsbot-desk/shared/bot.sock",
  token: "/var/lib/opsbot-desk/shared/bot-token",
  wake: "/var/lib/opsbot-desk/shared/wake.jsonl",
  unit: "opsbot-desk.service",
};

/**
 * Asks the host about a user. By the command's full path: through PATH, whoever can change a
 * directory on it could answer. Throws when there is no answer in time.
 */
export const id = (...args) =>
  execFileSync(existsSync("/usr/bin/id") ? "/usr/bin/id" : "/bin/id", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
  }).trim();
/** A value as one word of a shell script. */
const word = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;
/** A line of the settings file. systemd reads it, and takes a quoted value whole. */
const setting = (name, value) =>
  `${name}="${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** What `streams.desk.env` may set. The rest would change the boundary, or is fixed here. */
const ALLOWED = new Set([
  "DESK_NAME",
  "DESK_BOT_NAME",
  "DESK_IDENTITY_HEADER",
  "DESK_IDENTITY_NAME_HEADER",
  "DESK_MAX_ATTACHMENT_MB",
  "DESK_MAX_STORAGE_MB",
  "DESK_NIGHTLY_AT",
  "DESK_BACKUP_KEEP",
  "DESK_PUSH_CONTACT",
  "DESK_LOG_LEVEL",
  "DESK_APPROVAL_HOURS",
  "DESK_OWED_STALE_MINUTES",
  "DESK_BOT_THREADS_PER_DAY",
  "DESK_REPO_TAGS",
  "DESK_TIME_ZONE",
  "DESK_RECORDS_REMOTE",
  "DESK_RECORDS_BRANCH",
  "DESK_PADS_BRANCH",
]);
/** Settings in `env` that the script leaves out. Only names that are safe to print. */
export const leftOut = (settings) =>
  Object.keys(settings.env).filter((name) => !ALLOWED.has(name) && /^\w{1,60}$/.test(name));

/** A new line would begin another command of a script that root runs. The rest hides what is there. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** The setup script, filled in for this bot. Throws on a value that has no place in one. */
export function setupScript(settings) {
  const env = {
    ...(settings.displayName ? { DESK_BOT_NAME: settings.displayName } : {}),
    ...Object.fromEntries(Object.entries(settings.env).filter(([name]) => ALLOWED.has(name))),
    DESK_ALLOWED_IDENTITY: settings.person || "<the identity your private network's proxy sends>",
    DESK_ALLOWED_HOSTS: settings.hosts.join(",") || "<the host name you open the Desk at>",
    DESK_DATA_DIR: "/var/lib/opsbot-desk/data",
    DESK_BACKUP_DIR: "/var/lib/opsbot-desk/backups",
    DESK_WAKE_FILE: PLACES.wake,
    DESK_TOKEN_FILE: PLACES.token,
    DESK_SOCKET: PLACES.person,
    DESK_BOT_SOCKET: PLACES.bot,
    DESK_APPROVALS: "separate",
    DESK_BOT_USER: id("-un"),
    DESK_REPO: "/var/lib/opsbot-desk/repo",
    ...(settings.env.DESK_RECORDS_REMOTE
      ? { DESK_RECORDS_TOKEN_FILE: "/var/lib/opsbot-desk/keys/records-token" }
      : {}),
  };
  const group = id("-gn");
  for (const [name, value] of [...Object.entries(env), ["the bot's group", group]]) {
    if (!["string", "number", "boolean"].includes(typeof value) || UNSAFE.test(String(value))) {
      throw new Error(
        `${name} has a line break, a hidden character or no plain value: put it right in opsbot.json`,
      );
    }
  }
  return `#!/usr/bin/env bash
# Sets the Desk apart from the bot, so that only the person can answer an approval request.
# Read it, change what is not right for this host, and run it as root, by hand.
set -euo pipefail

bot_group=${word(group)}
version=\${BUN_VERSION:-1.5.0}   # the one in the app's .tool-versions
desk() { runuser -u opsbot-desk -- env HOME=/var/lib/opsbot-desk/home "$@"; }

# A user of its own, that nobody logs in as.
id opsbot-desk >/dev/null 2>&1 ||
  useradd --system --user-group --no-create-home --home-dir /var/lib/opsbot-desk/home \\
    --shell /usr/sbin/nologin opsbot-desk
install -d -m 0755 /opt/opsbot-desk /var/lib/opsbot-desk
install -d -m 0755 -o opsbot-desk -g opsbot-desk /opt/opsbot-desk/app /opt/opsbot-desk/bun
for dir in home data backups repo keys; do
  install -d -m 0700 -o opsbot-desk -g opsbot-desk "/var/lib/opsbot-desk/$dir"
done
# The bot reads its credential and the wake file here, and finds its socket. It can write nothing.
install -d -m 2750 -o opsbot-desk -g "$bot_group" /var/lib/opsbot-desk/shared

# The app and Bun, in places the bot's user cannot change.
desk bash -c 'curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/opsbot-desk/bun bash -s "bun-v$1"' _ "$version"
[ -d /opt/opsbot-desk/app/.git ] ||
  desk git clone https://github.com/JarvusInnovations/opsbot-desk /opt/opsbot-desk/app
desk env PATH="/opt/opsbot-desk/bun/bin:$PATH" bash -c \\
  'cd /opt/opsbot-desk/app && bun install --frozen-lockfile && bun run build'

# The records. An empty repository of the Desk's own; see SKILL.md for sending them on.
[ -d /var/lib/opsbot-desk/repo/.git ] || desk git init -q -b desk /var/lib/opsbot-desk/repo

printf '%s\\n' \\
${Object.entries(env)
  .map(([name, value]) => `  ${word(setting(name, value))} \\\n`)
  .join("")}  > /etc/opsbot-desk.env
chmod 0644 /etc/opsbot-desk.env

cat > /etc/systemd/system/${PLACES.unit} <<'UNIT'
[Unit]
Description=The Desk
After=network-online.target
Wants=network-online.target

[Service]
User=opsbot-desk
Group=opsbot-desk
Environment=HOME=/var/lib/opsbot-desk/home
EnvironmentFile=/etc/opsbot-desk.env
WorkingDirectory=/opt/opsbot-desk/app/server
ExecStart=/opt/opsbot-desk/bun/bin/bun run src/index.ts
RuntimeDirectory=opsbot-desk
RuntimeDirectoryMode=0700
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/opsbot-desk
PrivateTmp=true
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now ${PLACES.unit}
`;
}
