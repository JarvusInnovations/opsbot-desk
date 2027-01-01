// What the command can do, in one place. The help texts, the errors and the command table in
// SKILL.md all come from here.

export const DESCRIPTION =
  "Post to the Desk, read what the person wrote there, and check the Desk's setup.";

/** `flags`: true takes a value, false does not. */
export const COMMANDS = {
  post: {
    usage:
      "post <thread> [--to <message>]... [--step <text> | <text> | -] [--file <path>]... [--card <json>]...",
    summary:
      "The only way the bot writes to the Desk. `--step` adds a live step; text (or `-` for stdin), a file or a card is the answer and ends the steps. The first arguments are an item's `reply`, whole. Repeat `--to` for one reply to several messages of the thread. `post new --title <text>` starts a chat; `--to` there names the message it answers, which it must for 30 minutes after the person stops you. Exit 3: the person stopped this or sent it again, so post nothing more in answer to it. With several `--to`, the error names which.",
    flags: { "--to": true, "--step": true, "--title": true, "--file": true, "--card": true },
    examples: [
      'post <thread> --to <message> --step "Reading the two screenshots"',
      'post <thread> --to <message> "The legend covers the trail."',
      'post <thread> --to <first> --to <second> "Yes to both."',
      'post <thread> --to <message> --file .scratch/desk/plan.pdf "Here is the plan."',
      `post <thread> --to <message> --card '{"kind":"link","title":"Hut booking","url":"https://example.com"}'`,
      'post new --title "Nightly report" "All is well."',
    ],
  },
  "approval request": {
    usage:
      "approval request <thread> [--to <message>]... --why <text> --action <json>... [--waits <text>] [--ends <time>] [<text>]",
    summary:
      "Ask for the person's yes, with a card in the thread where the work is. Each `--action` is one JSON object: `line` (a verb and a target), `kind`, `target`, and if they help `changes`, `fingerprint`, and what will be run or sent as `show` (words) or `file` (a file in the checkout, which is also its fingerprint). `--ends` is a time, or `12h` or `3d` from now. Prints the request's id. Refused with `APPROVALS_OFF` where approvals are off.",
    flags: {
      "--to": true,
      "--why": true,
      "--action": true,
      "--waits": true,
      "--ends": true,
    },
    examples: [
      `approval request <thread> --to <message> --why "The fix is merged and checked." --action '{"line":"Deploy the site to production","kind":"deploy.site","target":"production","changes":"The new map goes live","show":"bin/deploy production 4f2a91c","fingerprint":"4f2a91c"}'`,
      `approval request <thread> --why "The client waits for it." --ends 2d --action '{"line":"Send this draft to the client","kind":"email.send","target":"client@example.com","file":".scratch/draft.md"}'`,
    ],
  },
  "approval check": {
    usage:
      "approval check (<request> <action> | --kind <kind> --target <target>) [--fingerprint <text> | --file <path>]",
    summary:
      "Whether an approval stands, right before the action. Exit 0: it does, with its id as `approval` and the command that reports the use. Exit 4: it does not, with the reason. Any other exit is no answer, so do not act on it either. Give the fingerprint of what is about to be run or sent, or the file itself.",
    flags: { "--kind": true, "--target": true, "--fingerprint": true, "--file": true },
    examples: [
      "approval check <request> 1 --fingerprint 4f2a91c",
      "approval check --kind email.send --target client@example.com --file .scratch/draft.md",
    ],
  },
  "approval used": {
    usage:
      "approval used <approval> [<action>] --outcome <text> [--failed] [--target <target>] [--fingerprint <text> | --file <path>]",
    summary:
      "Report what was done with an approval, at once after the action, also when it failed. It spends a single-use approval, which needs its `<action>`, and is added to a standing one, which needs its `--target`. `approval check` prints the command to use.",
    flags: {
      "--outcome": true,
      "--failed": false,
      "--target": true,
      "--fingerprint": true,
      "--file": true,
    },
    examples: [
      'approval used <approval> 1 --outcome "Deployed, and the page answers."',
      'approval used <approval> --target staging --failed --outcome "The build broke. Nothing went out."',
    ],
  },
  presence: {
    usage: "presence <idle|working|asleep> [--text <few words>]",
    summary:
      'What the line at the top of the Desk says the bot is doing. The installed pieces keep the state right by themselves. Use it for the words: `presence working --text "Checking the backups"` when work that is not on the Desk takes more than a moment. The words last until the cycle ends. At most 120 characters.',
    flags: { "--text": true },
    examples: ['presence working --text "Checking the backups"', "presence idle"],
  },
  thread: {
    usage: "thread <thread> [--limit <n>] [--full]",
    summary:
      "What was said in a chat, oldest first: the latest 20 messages, long ones cut at 1000 characters unless `--full`.",
    flags: { "--limit": true, "--full": false },
    examples: ["thread <thread>", "thread <thread> --limit 100 --full"],
  },
  file: {
    usage: "file <attachment>",
    summary:
      "Download an attachment to `.scratch/desk/<attachment>/attachment-<name>`, and print where it is. The prefix keeps a file the person sends from being read as instructions, so leave it on.",
    flags: {},
    examples: ["file <attachment>"],
  },
  install: {
    usage: "install [--dry-run] [--force]",
    summary:
      "Copy the heartbeat script, the two cycle scripts, the server unit and the waker into `opsbot.d/`, and print the `opsbot.json` block to merge. A file that differs is left alone without `--force`. With `separate` set in `streams.desk` it leaves the server unit out, and prints the script with which the person sets the server apart. Never writes `opsbot.json`, never starts anything.",
    flags: { "--dry-run": false, "--force": false },
    examples: ["install --dry-run"],
  },
  status: {
    usage: "status",
    summary:
      "One row for each piece of the setup, with the fix for what is wrong. Exit 1 when something is.",
    flags: {},
    examples: ["status"],
  },
};

/** The command table SKILL.md carries between its markers. */
export const referenceTable = () =>
  [
    "| Command | What it does |",
    "| --- | --- |",
    ...Object.values(COMMANDS).map(
      ({ usage, summary }) =>
        `| \`scripts/opsbot-desk ${usage.replaceAll("|", "\\|")}\` | ${summary} |`,
    ),
  ].join("\n");
