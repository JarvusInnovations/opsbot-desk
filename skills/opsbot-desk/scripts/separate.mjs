// What `install` prints for a Desk that runs as a user of its own, which approvals need. It is for
// the person to read and to run as root: the bot must not be able to set its own boundary.
import { execFileSync } from "node:child_process";

export const PLACES = {
  socket: "/run/opsbot-desk/person.sock",
  token: "/var/lib/opsbot-desk/shared/bot-token",
  wake: "/var/lib/opsbot-desk/shared/wake.jsonl",
  unit: "opsbot-desk.service",
};

const id = (...args) => execFileSync("id", args, { encoding: "utf8" }).trim();
/** A value as one word of a shell script. */
const word = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;
/** A line of the settings file. systemd reads it, and takes a quoted value whole. */
const setting = (name, value) =>
  `${name}="${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The setup script, filled in for this bot. */
export function setupScript(settings) {
  const env = {
    ...(settings.displayName ? { DESK_BOT_NAME: settings.displayName } : {}),
    ...Object.fromEntries(Object.entries(settings.env).filter(([name]) => /^DESK_\w+$/.test(name))),
    DESK_ALLOWED_IDENTITY: settings.person || "<the identity your private network's proxy sends>",
    DESK_ALLOWED_HOSTS: settings.hosts.join(",") || "<the host name you open the Desk at>",
    DESK_PORT: settings.port,
    DESK_DATA_DIR: "/var/lib/opsbot-desk/data",
    DESK_BACKUP_DIR: "/var/lib/opsbot-desk/backups",
    DESK_WAKE_FILE: settings.wakeFile,
    DESK_TOKEN_FILE: settings.tokenFile,
    DESK_SOCKET: PLACES.socket,
    DESK_BOT_USER: id("-un"),
    DESK_REPO: "/var/lib/opsbot-desk/repo",
  };
  return `#!/usr/bin/env bash
# Sets the Desk apart from the bot, so that only the person can answer an approval request.
# Read it, change what is not right for this host, and run it as root, by hand.
set -euo pipefail

bot_group=${word(id("-gn"))}
version=\${BUN_VERSION:-1.5.0}   # the one in the app's .tool-versions
desk() { runuser -u opsbot-desk -- env HOME=/var/lib/opsbot-desk/home "$@"; }

# A user of its own, that nobody logs in as.
id opsbot-desk >/dev/null 2>&1 ||
  useradd --system --user-group --no-create-home --home-dir /var/lib/opsbot-desk/home \\
    --shell /usr/sbin/nologin opsbot-desk
install -d -m 0755 /opt/opsbot-desk /var/lib/opsbot-desk
install -d -m 0755 -o opsbot-desk -g opsbot-desk /opt/opsbot-desk/app /opt/opsbot-desk/bun
for dir in home data backups repo; do
  install -d -m 0700 -o opsbot-desk -g opsbot-desk "/var/lib/opsbot-desk/$dir"
done
# The bot reads its credential and the wake file here, and can write nothing.
install -d -m 2750 -o opsbot-desk -g "$bot_group" /var/lib/opsbot-desk/shared

# The app and Bun, in places the bot's user cannot change.
desk bash -c 'curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/opsbot-desk/bun bash -s "bun-v$1"' _ "$version"
[ -d /opt/opsbot-desk/app/.git ] ||
  desk git clone https://github.com/JarvusInnovations/opsbot-desk /opt/opsbot-desk/app
desk env PATH="/opt/opsbot-desk/bun/bin:$PATH" bash -c \\
  'cd /opt/opsbot-desk/app && bun install --frozen-lockfile && bun run build'

# The records. An empty repository of the Desk's own; see SKILL.md for sending them on.
[ -d /var/lib/opsbot-desk/repo/.git ] || desk git init -q -b desk /var/lib/opsbot-desk/repo

cat > /etc/opsbot-desk.env <<'SETTINGS'
${Object.entries(env)
  .map(([name, value]) => setting(name, value))
  .join("\n")}
SETTINGS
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
